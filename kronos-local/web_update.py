"""Check only this site's static files. Never install Python or launcher code."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import json
import re
import shutil
import tempfile
import time
import urllib.request

REPO = "Prime1124/stock-trend-chart"
TREE = f"https://api.github.com/repos/{REPO}/git/trees/main"
RAW = f"https://raw.githubusercontent.com/{REPO}/main/"
PAGES = "https://prime1124.github.io/stock-trend-chart/"
MANIFEST = "kronos-web.sha256"
NAME = re.compile(r"(?:index\.html|[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,125}\.(?:js|css|json))")
RESERVED = re.compile(r"(?:con|prn|aux|nul|com\d|lpt\d)\.", re.I)
LINKS = re.compile(rb'(?:src|href)="\./([^?"]+\.(?:js|css))')
MAX_FILE = 8 * 1024**2
MAX_TOTAL = 32 * 1024**2


def static(name):
    return bool(NAME.fullmatch(name) and not RESERVED.match(name))


def check_site(files):
    html = files["index.html"]
    if not html.lstrip().lower().startswith(b"<!doctype html>") or b'id="knPanel"' not in html:
        raise ValueError("网站首页格式不匹配")
    required = {n.decode("utf8") for n in LINKS.findall(html)}
    if not required or not required.issubset(files):
        raise ValueError("网页引用的本地文件不完整")
    for name, data in files.items():
        if not static(name) or not data or len(data) > MAX_FILE:
            raise ValueError("网页文件名或大小异常")
        data.decode("utf8")
        if name.endswith(".json"):
            json.loads(data)


def release(files):
    check_site(files)
    hashes = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
    return (json.dumps(hashes, sort_keys=True, indent=2) + "\n").encode()


def matches(data, expected):
    if len(expected) == 64:
        return hashlib.sha256(data).hexdigest() == expected
    # GitHub's tree API identifies blobs by the Git object ID.
    header = f"blob {len(data)}\0".encode()
    return hashlib.sha1(header + data, usedforsecurity=False).hexdigest() == expected


def read(url, deadline, limit=MAX_FILE):
    left = deadline - time.monotonic()
    if left <= 0:
        raise TimeoutError("检查超时")
    request = urllib.request.Request(url, headers={
        "User-Agent": "PrimeKronos-Web/3.2", "Cache-Control": "no-cache"
    })
    with urllib.request.urlopen(request, timeout=min(4, left)) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError("下载地址或状态异常")
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("网页下载超过大小限制")
        return data


def catalog(fetch):
    try:
        tree = json.loads(fetch(TREE, 512 * 1024))
        if tree.get("truncated") or not tree.get("tree"):
            raise ValueError("GitHub 目录不完整")
        hashes = {f["path"]: f["sha"] for f in tree["tree"]
                  if f["type"] == "blob" and f["mode"] in ("100644", "100755") and static(f["path"])}
        length, source = 40, "GitHub main"
    except (OSError, ValueError, KeyError, TypeError):
        # Published with the Windows build. Do not mix files between releases.
        hashes = json.loads(fetch(PAGES + MANIFEST + "?t=" + str(time.time_ns()), 128 * 1024))
        length, source = 64, "GitHub Pages"
    if (not isinstance(hashes, dict) or "index.html" not in hashes or len(hashes) > 256
            or len({n.lower() for n in hashes}) != len(hashes)
            or any(not static(n) or not re.fullmatch("[0-9a-f]{%d}" % length, v)
                   for n, v in hashes.items())):
        raise ValueError("网页清单无效")
    return hashes, source


def recover(root):
    current, previous = root / "www", root / ".kronos-web-previous"
    for folder in (current, previous):
        if folder.is_symlink() or getattr(folder, "is_junction", lambda: False)():
            raise ValueError("网页目录为链接，跳过更新")
    if not current.exists() and (previous / "index.html").is_file():
        previous.rename(current)
        print("已恢复上次中断前的网页。", flush=True)


def activate(root, files):
    current, previous = root / "www", root / ".kronos-web-previous"
    # Both renames stay on the same volume. Retain the complete last installation.
    with tempfile.TemporaryDirectory(prefix=".kronos-stage-", dir=root) as tmp:
        stage = Path(tmp) / "www"
        stage.mkdir()
        for name, data in files.items():
            (stage / name).write_bytes(data)
        if previous.exists() and current.exists():
            if not (previous / ".kronos-backup").is_file():
                raise ValueError("备份目录已被占用")
            shutil.rmtree(previous)
        if current.exists():
            current.rename(previous)
        try:
            if previous.exists():
                (previous / ".kronos-backup").touch()
            stage.rename(current)
        except BaseException:
            if previous.exists() and not current.exists():
                previous.rename(current)
            raise


def sync(root, fetch=None):
    recover(root)
    deadline = time.monotonic() + 18
    if fetch is None:
        def fetch(url, limit):
            return read(url, deadline, limit)
    expected, source = catalog(fetch)
    current = root / "www"
    files, missing = {}, []
    for name, digest in expected.items():
        path = current / name
        if path.is_file() and not path.is_symlink() and path.stat().st_size <= MAX_FILE:
            content = path.read_bytes()
            if matches(content, digest):
                files[name] = content
                continue
        missing.append(name)
    extras = current.exists() and any(static(p.name) and p.name not in expected for p in current.iterdir())
    if not missing and not extras:
        print(f"网站已是最新版本 · {source} · {len(files)} 个文件", flush=True)
        return False

    print(f"正在同步网站 · {source} · 需下载 {len(missing)} 个文件", flush=True)

    def download(name):
        digest = expected[name]
        for base in (RAW, PAGES) if len(digest) == 40 else (PAGES,):
            try:
                content = fetch(base + name + "?v=" + digest, MAX_FILE)
                if matches(content, digest):
                    return content
            except (OSError, ValueError):
                pass
        raise ValueError(f"{name} 未下载成功或校验不一致")

    with ThreadPoolExecutor(max_workers=4) as workers:
        for start in range(0, len(missing), 4):
            chunk = missing[start:start+4]
            files.update(zip(chunk, workers.map(download, chunk)))
            if sum(map(len, files.values())) > MAX_TOTAL:
                raise ValueError("网页文件总量异常")
    check_site(files)
    activate(root, files)
    print(f"网站更新完成 · 已校验 {len(files)} 个文件", flush=True)
    return True


def start():
    import msvcrt
    root = Path(__file__).resolve().parent
    print("正在检查 GitHub 网站更新…", flush=True)
    with (root / ".kronos-web.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            print("另一个窗口正在更新网站，请等它完成。")
            return 2
        sync(root)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(start())
    except Exception as exc:
        print("网站检查未完成，继续使用本机网页。", str(exc)[:140], flush=True)
