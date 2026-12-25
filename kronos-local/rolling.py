"""Causal batched inference for rolling Kronos-base evaluation (CPU).

Shared history is evaluated once per origin and its transformer key/value
tensors are reused as the 20 samples diverge. No future prices are passed
to the tokenizer, normalization or decoder. Reset all caches between batches.
"""

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F
from model.kronos import calc_time_stamps, sample_from_logits

N = 20
H = 20
HORIZONS = (5, 10, 20)


def split(x, a):
    return x.view(*x.shape[:2], a.n_heads, a.head_dim).transpose(1, 2)


def attn(a, q, k, v, causal):
    z = F.scaled_dot_product_attention(q, k, v, is_causal=causal)
    return a.out_proj(z.transpose(1, 2).contiguous().view(q.size(0), q.size(2), -1))


def rep(x):
    return x.repeat_interleave(N, dim=0)


def alloc(z):
    B = z.shape[0]
    return z, z.new_empty(B * N, z.shape[1], H, z.shape[3])


def step(a, q, keys, vals, i):
    # Queries have one position per sample. Combine shared history with per-path KVs.
    B, _, hist, _ = keys[0].shape
    hq = q.view(B, N, a.n_heads, a.head_dim).transpose(1, 2)
    ks, kf = keys
    vs, vf = vals
    scores = hq @ ks.transpose(-2, -1)
    if i:
        kf = kf[:, :, :i]
        vf = vf[:, :, :i]
        tail = (q @ kf.transpose(-2, -1)).view(B, N, a.n_heads, i).transpose(1, 2)
        scores = torch.cat((scores, tail), -1)
    probs = torch.softmax(scores * a.head_dim ** (-0.5), -1)
    res = (probs[:, :, :, :hist] @ vs).transpose(1, 2).reshape(B * N, 1, -1)
    if i:
        coeff = probs[:, :, :, hist:].transpose(1, 2).reshape(B * N, a.n_heads, 1, i)
        res += (coeff @ vf).reshape(B * N, 1, -1)
    return a.out_proj(res)


def project(z, a):
    return [split(f(z), a) for f in [a.q_proj, a.k_proj, a.v_proj]]


def decode(tok, seq, T):
    B, hist = tok[0].shape
    # Decoder is causal, so share all historical states between samples.
    old = T.post_quant_embed(T.indices_to_bits(tok, half=True))
    cur = T.post_quant_embed(T.indices_to_bits(seq, half=True))
    for j, b in enumerate(T.decoder):
        a = b.self_attn
        qo, ko, vo = project(b.norm1(old), a)
        qc, kc, vc = project(b.norm1(cur), a)
        qo, ko = a.rotary(qo, ko)
        c, s = a.rotary._update_cos_sin_cache(qc, hist + H)
        qc, kc = [
            u * c[:, :, hist:] + a.rotary._rotate_half(u) * s[:, :, hist:]
            for u in (qc, kc)
        ]
        if j + 1 < len(T.decoder):
            old = old + attn(a, qo, ko, vo, True)
            old = old + b.ffn(b.norm2(old))
        # Chunked masked attention with causal right alignment.
        outputs = []
        mask = torch.ones(H, hist + H, dtype=torch.bool).tril(diagonal=hist)
        for g in range(0, B * N, 48):
            ix = torch.arange(g, min(g + 48, B * N)) // N
            z = F.scaled_dot_product_attention(
                qc[g : g + 48],
                torch.cat([ko[ix], kc[g : g + 48]], 2),
                torch.cat([vo[ix], vc[g : g + 48]], 2),
                attn_mask=mask,
            )
            outputs.append(z.transpose(1, 2).reshape(len(ix), H, -1))
        cur = cur + a.out_proj(torch.cat(outputs, 0))
        cur = cur + b.ffn(b.norm2(cur))
    return T.head(cur)


def infer(x, t, T, M, temperature):
    B, hist = x.shape[:2]
    tok = T.encode(x, half=True)
    seq = [s.new_empty(B * N, H) for s in tok]
    kv = []
    for i in range(H):
        n = hist + i
        z = (
            (M.embedding(tok) + M.time_emb(t[:, :hist]))
            if not i
            else M.embedding([s[:, i - 1 : i] for s in seq])
            + rep(M.time_emb(t[:, n - 1 : n]))
        )
        for j, b in enumerate(M.transformer):
            a = b.self_attn
            q, k, v = project(b.norm1(z), a)
            if not i:
                q, k = a.rotary(q, k)
                kv.append((alloc(k), alloc(v)))
                z = z + attn(a, q, k, v, True)
            else:
                c, s = a.rotary._update_cos_sin_cache(q, n)
                q, k = [
                    u * c[:, :, -1:] + a.rotary._rotate_half(u) * s[:, :, -1:]
                    for u in (q, k)
                ]
                keys, vals = kv[j]
                keys[1][:, :, i - 1 : i] = k
                vals[1][:, :, i - 1 : i] = v
                z = z + step(a, q, keys, vals, i)
            z = z + b.ffn(b.norm2(z))
        z = M.norm(z)
        last = rep(z[:, -1:]) if not i else z
        pre = sample_from_logits(M.head(last)[:, 0], temperature, 0, 0.9)
        b = M.dep_layer
        a = b.cross_attn
        q = split(a.q_proj(M.embedding.emb_s1(pre)), a)
        k = split(a.k_proj(z), a)
        v = split(a.v_proj(z), a)
        if not i:
            K2, V2 = alloc(k), alloc(v)
        else:
            K2[1][:, :, i - 1 : i] = k
            V2[1][:, :, i - 1 : i] = v
        out = b.norm(last + step(a, q, K2, V2, i))
        post = sample_from_logits(M.head.cond_forward(out)[:, 0], temperature, 0, 0.9)
        seq[0][:, i : i + 1] = pre
        seq[1][:, i : i + 1] = post
    return decode(tok, seq, T).numpy().reshape(B, N, H, 6)


@torch.inference_mode()
def evaluate(
    tokenizer,
    model,
    calendar,
    symbol,
    bars,
    hist,
    stride,
    temperature=1.0,
    *,
    preview=None
):
    raw = pd.DataFrame(bars, columns=["date", "open", "high", "low", "close", "volume"])
    dates = raw.pop("date")
    raw["amount"] = raw.volume * raw[["open", "high", "low", "close"]].mean(axis=1)
    data = raw.values.astype("float32")
    xs = []
    stamps = []
    means = []
    stds = []
    origins = []
    for end in range(hist, len(bars) + 1, stride):
        asof = dates[end - 1]
        origins.append(asof)
        window = np.asfortranarray(data[end - hist : end])
        mean = window.mean(0)
        std = window.std(0) + 1e-5
        xs.append(np.clip((window - mean) / std, -5, 5))
        means.append(mean)
        stds.append(std)
        dates_for_model = dates.iloc[end - hist : end].tolist() + calendar(asof, H)
        stamps.append(
            calc_time_stamps(pd.to_datetime(pd.Series(dates_for_model))).values.astype(
                "float32"
            )
        )

    # Reproducible backtests must not change interactive prediction randomness.
    with torch.random.fork_rng(devices=[], enabled=not preview or preview[2]):
        # Use common random numbers across histories for the same dates,
        # but a fresh stream for each batch of forecast origins.
        seed = 260123 + int(origins[0].replace("-", ""))
        if not preview or preview[2]:
            torch.random.default_generator.manual_seed(seed)
        out = infer(
            torch.from_numpy(np.stack(xs)),
            torch.from_numpy(np.stack(stamps)),
            tokenizer,
            model,
            temperature,
        )
    values = out * np.stack(stds)[:, None, None, :] + np.stack(means)[:, None, None, :]
    if preview:
        days, count, _ = preview
        paths = values[0, :count, :days, :4].copy()
        if not np.isfinite(paths).all() or paths.min() <= 0:
            raise ValueError("invalid model output")
        high, low = paths.max(axis=2), paths.min(axis=2)
        paths[:, :, 1], paths[:, :, 2] = high, low
        return dict(
            engine="Kronos-base",
            symbol=symbol,
            asof=origins[0],
            temperature=temperature,
            paths=paths.tolist(),
        )
    closes = values[:, :, :, 3]
    result = closes[:, :, [h - 1 for h in HORIZONS]]
    if not np.isfinite(result).all():
        raise ValueError("nonfinite backtest output")
    return dict(
        symbol=symbol,
        history=hist,
        temperature=temperature,
        dates=origins,
        closes=result.tolist(),
        engine="Kronos-base",
    )
