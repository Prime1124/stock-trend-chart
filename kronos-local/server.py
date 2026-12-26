"""Local-only inference and static site. No uploads, file paths or executable input."""

import datetime as dt
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import threading
from urllib.parse import urlsplit
import webbrowser

PORT = 17635
HOST = f"127.0.0.1:{PORT}"
LOCAL = "http://" + HOST
HOME = LOCAL + "/?view=stock&symbol=0.001696&kronos=1"
ORIGINS = {LOCAL, "https://prime1124.github.io", "http://127.0.0.1:17634"}
CLOSED = set(
    (
        "2025-10-01 2025-10-02 2025-10-03 2025-10-06 2025-10-07 2025-10-08 "
        "2026-01-01 2026-01-02 2026-02-16 2026-02-17 2026-02-18 2026-02-19 "
        "2026-02-20 2026-02-23 2026-04-06 2026-05-01 2026-05-04 2026-05-05 "
        "2026-06-19 2026-09-25 2026-10-01 2026-10-02 2026-10-05 2026-10-06 "
        "2026-10-07"
    ).split()
)


def sessions(last, count):
    day = dt.date.fromisoformat(last)
    days = []
    while len(days) < count:
        day += dt.timedelta(days=1)
        if (
            day.weekday() < 5
            and day.isoformat() not in CLOSED
            and (day.month, day.day) != (1, 1)
        ):
            days.append(day.isoformat())
    return days


def temperature(payload):
    t = payload.get("temperature", 1.0)
    if type(t) not in (float, int) or t not in (0.5, 0.8, 1.0, 1.2):
        raise ValueError
    return t


def validate(payload):
    if not isinstance(payload, dict):
        raise ValueError
    code, horizon, count, bars = [
        payload.get(k) for k in ("symbol", "days", "samples", "bars")
    ]
    if not isinstance(code, str) or not re.fullmatch(r"[01]\.[0-9]{6}", code):
        raise ValueError
    if (
        type(horizon) is not int
        or horizon not in (5, 10, 20)
        or type(count) is not int
        or count not in (1, 3, 5, 10, 20)
        or type(payload.get("repeatable", False)) is not bool
    ):
        raise ValueError
    if not isinstance(bars, list) or len(bars) not in (60, 120, 240, 400):
        raise ValueError
    validate_bars(bars)
    return (
        code,
        horizon,
        count,
        bars,
        temperature(payload),
        payload.get("repeatable", False),
    )


def validate_backtest(payload):
    if not isinstance(payload, dict):
        raise ValueError
    symbol, history, stride, bars = [
        payload.get(k) for k in ("symbol", "history", "stride", "bars")
    ]
    if not isinstance(symbol, str) or not re.fullmatch(r"[01]\.[0-9]{6}", symbol):
        raise ValueError
    if type(history) is not int or history not in (60, 120, 240, 400):
        raise ValueError
    if type(stride) is not int or not 1 <= stride <= 5 or not isinstance(bars, list):
        raise ValueError
    if not 0 <= len(bars) - history <= 5 * stride or (len(bars) - history) % stride:
        raise ValueError
    validate_bars(bars)
    return symbol, bars, history, stride, temperature(payload)


def validate_bars(bars):
    prev = ""
    for row in bars:
        if not isinstance(row, list) or len(row) != 6:
            raise ValueError
        date, o, h, l, c, v = row
        if (
            not isinstance(date, str)
            or not "1990-01-01" <= date <= "2099-12-31"
            or date <= prev
            or dt.date.fromisoformat(date).isoformat() != date
        ):
            raise ValueError
        if (
            not all(type(t) in (float, int) and 0 < t < 1e8 for t in (o, h, l, c))
            or not l <= min(o, c) <= max(o, c) <= h
        ):
            raise ValueError
        if type(v) not in (int, float) or not 0 <= v < 1e14:
            raise ValueError
        prev = date


def load_engine(cache):
    import torch
    from model import KronosTokenizer, Kronos
    from rolling import evaluate

    torch.set_num_threads(min(4, max(1, ((os.cpu_count() or 2) + 1) // 2)))
    tokenizer = KronosTokenizer.from_pretrained(
        str(cache / "Kronos-Tokenizer-base")
    ).eval()
    model = Kronos.from_pretrained(str(cache / "Kronos-base")).eval()

    def predict(args):
        symbol, days, count, bars, temp, repeatable = args
        return evaluate(
            tokenizer,
            model,
            sessions,
            symbol,
            bars,
            len(bars),
            1,
            temp,
            preview=(days, count, repeatable),
        )

    def backtest(args):
        return evaluate(tokenizer, model, sessions, *args)

    return predict, backtest


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *args):
        pass

    def allowed(self):
        origin = self.headers.get("Origin")
        return self.headers.get("Host") == HOST and (
            origin is None or origin in ORIGINS
        )

    def reply(self, status, data=None, mime="application/json; charset=utf-8"):
        body = (
            data
            if isinstance(data, bytes)
            else json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
        )
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        origin = self.headers.get("Origin")
        if origin in ORIGINS and self.allowed():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            if self.command == "OPTIONS":
                self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
                self.send_header(
                    "Access-Control-Allow-Headers", "Content-Type, X-Kronos"
                )
                self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_OPTIONS(self):
        if (
            not self.allowed()
            or self.path not in ("/health", "/predict", "/backtest")
            or self.headers.get("Origin") not in ORIGINS
        ):
            return self.reply(403)
        self.reply(204, b"")

    def do_GET(self):
        if not self.allowed():
            return self.reply(403)
        if self.path == "/health":
            return self.reply(
                200,
                dict(
                    engine="Kronos-base",
                    version=3,
                    backtest=2,
                    busy=self.server.busy.locked(),
                ),
            )
        name = urlsplit(self.path).path[1:] or "index.html"
        # A second Start-Kronos invocation can refresh www while the engine runs.
        # Replace the in-memory snapshot only when opening the homepage.
        if name == "index.html" and hasattr(self.server, "www"):
            with self.server.site_lock:
                try:
                    self.server.assets = load_site(self.server.www)
                except (OSError, KeyError):
                    pass  # Keep the prior snapshot if the directory is being swapped.
        if name not in self.server.assets:
            return self.reply(404)
        mime = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}.get(
            Path(name).suffix, "application/json"
        )
        self.reply(200, self.server.assets[name], mime + "; charset=utf-8")

    def do_POST(self):
        if (
            not self.allowed()
            or self.headers.get("Origin") not in ORIGINS
            or self.path not in ("/predict", "/backtest")
            or self.headers.get("X-Kronos") != "1"
            or self.headers.get_content_type() != "application/json"
        ):
            return self.reply(403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536:
                return self.reply(413)
            is_test = self.path == "/backtest"
            args = (validate_backtest if is_test else validate)(
                json.loads(self.rfile.read(size))
            )
        except (ValueError, OverflowError, RecursionError):
            return self.reply(400, dict(error="日线或参数无效，请检查价格和日期。"))
        if not self.server.busy.acquire(blocking=False):
            return self.reply(409, dict(error="本机仍在推演上一组数据，完成后请重试。"))
        try:
            if is_test:
                print("参数回测", args[0], args[2], "根历史 · 截至", args[1][-1][0])
                out = self.server.backtest(args)
            else:
                print(
                    "正在推演",
                    args[0],
                    len(args[3]),
                    "根历史 →",
                    args[1],
                    "根未来 ×",
                    args[2],
                    "条路径",
                )
                out = self.server.engine(args)
                print("推演完成。")
            self.reply(200, out)
        except Exception as exc:
            print("推演失败", exc)
            self.reply(
                500, dict(error="模型未生成有效结果，请减少采样数或查看启动窗口。")
            )
        finally:
            self.server.busy.release()


def load_site(www):
    assets = {
        p.name: p.read_bytes()
        for p in www.iterdir()
        if p.is_file() and not p.is_symlink() and p.suffix in (".html", ".js", ".css", ".json")
    }
    # Keep the local files byte-for-byte comparable with GitHub. Downloads
    # and the separate replay site still belong on the public website.
    assets["index.html"] = re.sub(
        rb'href="\./([^"]+\.zip|replay/)"',
        rb'href="https://prime1124.github.io/stock-trend-chart/\1"',
        assets["index.html"],
    )
    return assets


def serve(cache, www, launch=False):
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.www = www
        server.site_lock = threading.Lock()
        server.assets = load_site(www)
        server.busy = threading.Lock()
        print("正在载入 Kronos-base …")
        server.engine, server.backtest = load_engine(cache)
        print("已就绪。请保持窗口打开，按 Ctrl+C 退出。", HOME, flush=True)
        if launch:
            webbrowser.open(HOME)
        server.serve_forever()
