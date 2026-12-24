"""Causal batched inference for rolling Kronos-base evaluation (CPU).

Shared history is evaluated once per origin and its transformer key/value
tensors are reused as the five samples diverge. No future prices are passed
to the tokenizer, normalization or decoder. Reset all caches between batches.
"""

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F
from model.kronos import calc_time_stamps, sample_from_logits

N = 5
H = 20
HORIZONS = (5, 10, 20)


def split(x, a):
    return x.view(*x.shape[:2], a.n_heads, a.head_dim).transpose(1, 2)


def attn(a, q, k, v, causal):
    z = F.scaled_dot_product_attention(q, k, v, is_causal=causal)
    return a.out_proj(z.transpose(1, 2).contiguous().view(q.size(0), q.size(2), -1))


def rep(x):
    return x.repeat_interleave(N, dim=0)


def buf(z, hist):
    y = z.new_empty(z.size(0) * N, z.size(1), hist + H, z.size(3))
    y[:, :, :hist] = rep(z)
    return y


def infer(x, t, T, M):
    hist = x.shape[1]
    tok = T.encode(x, half=True)
    seq = [s.new_empty(len(x) * N, hist + H) for s in tok]
    for y, s in zip(seq, tok):
        y[:, :hist] = rep(s)
    kv = []
    for i in range(H):
        n = hist + i
        z = (
            (M.embedding(tok) + M.time_emb(t[:, :hist]))
            if not i
            else M.embedding([s[:, n - 1 : n] for s in seq])
            + M.time_emb(rep(t[:, n - 1 : n]))
        )
        # Full causal attention on prefill, then only one new query per path.
        for j, b in enumerate(M.transformer):
            a = b.self_attn
            w = b.norm1(z)
            q, k, v = [split(f(w), a) for f in [a.q_proj, a.k_proj, a.v_proj]]
            if not i:
                q, k = a.rotary(q, k)
                kv.append((buf(k, hist), buf(v, hist)))
            else:
                c, s = a.rotary._update_cos_sin_cache(q, n)
                q, k = [
                    u * c[:, :, -1:] + a.rotary._rotate_half(u) * s[:, :, -1:]
                    for u in [q, k]
                ]
                K, V = kv[j]
                K[:, :, n - 1 : n] = k
                V[:, :, n - 1 : n] = v
                k, v = K[:, :, :n], V[:, :, :n]
            z = z + attn(a, q, k, v, i == 0)
            z = z + b.ffn(b.norm2(z))
        z = M.norm(z)
        last = rep(z[:, -1:]) if not i else z
        pre = sample_from_logits(M.head(last)[:, 0], 1.0, 0, 0.9)
        b = M.dep_layer
        a = b.cross_attn
        q = split(a.q_proj(M.embedding.emb_s1(pre)), a)
        k = split(a.k_proj(z), a)
        v = split(a.v_proj(z), a)
        # Cross attention has a single query and uses length-1 rotary factors (identity).
        if not i:
            K2, V2 = buf(k, hist), buf(v, hist)
        else:
            K2[:, :, n - 1 : n] = k
            V2[:, :, n - 1 : n] = v
        out = b.norm(last + attn(a, q, K2[:, :, :n], V2[:, :, :n], False))
        post = sample_from_logits(M.head.cond_forward(out)[:, 0], 1.0, 0, 0.9)
        seq[0][:, n : n + 1] = pre
        seq[1][:, n : n + 1] = post
    return T.decode(seq, half=True)[:, -H:].numpy().reshape(len(x), N, H, 6)


@torch.inference_mode()
def evaluate(tokenizer, model, calendar, symbol, bars, hist, stride):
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
        means.append(mean[3])
        stds.append(std[3])
        dates_for_model = dates.iloc[end - hist : end].tolist() + calendar(asof, H)
        stamps.append(
            calc_time_stamps(pd.to_datetime(pd.Series(dates_for_model))).values.astype(
                "float32"
            )
        )

    # Reproducible backtests must not change interactive prediction randomness.
    with torch.random.fork_rng(devices=[]):
        # Use common random numbers across histories for the same dates,
        # but a fresh stream for each batch of forecast origins.
        seed = 260123 + int(origins[0].replace("-", ""))
        torch.random.default_generator.manual_seed(seed)
        out = infer(
            torch.from_numpy(np.stack(xs)),
            torch.from_numpy(np.stack(stamps)),
            tokenizer,
            model,
        )
    closes = (
        out[:, :, :, 3] * np.array(stds)[:, None, None] + np.array(means)[:, None, None]
    )
    result = closes[:, :, [h - 1 for h in HORIZONS]]
    if not np.isfinite(result).all():
        raise ValueError("nonfinite backtest output")
    return dict(
        symbol=symbol,
        history=hist,
        dates=origins,
        closes=result.tolist(),
        engine="Kronos-base",
    )
