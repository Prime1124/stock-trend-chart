"""Portable Windows x64 launcher. Only use pinned, hash-checked downloads."""
from pathlib import Path
import ctypes
import hashlib
import http.client
import json
import os
import shutil
import sys
import urllib.request
import urllib.error
import time
import zipfile

ROOT = Path(__file__).resolve().parent
CACHE = Path(os.getenv('LOCALAPPDATA', str(Path.home()))) / 'PrimeKronos'
WEIGHTS = {
    'Kronos-base': ('2b554741eca47781b64468546e77fef3e85130e6', 409264008,
                    'abff193acab6db1a0368e9773e75799d11403b6d054ee6d5f0a11aeabc5f4b83'),
    'Kronos-Tokenizer-base': ('0e0117387f39004a9016484a186a908917e22426', 15842368,
                             '59d85f6af76a2c3b8240ea06cb21db4213b4eeca053f246b23e29cf832fc6bee')
}

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def obtain(out, urls, size, sha):
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists() and out.stat().st_size == size and digest(out) == sha:
        return
    partial = out.with_suffix(out.suffix + '.part')
    for url in urls * 2:
        try:
            offset = partial.stat().st_size if partial.exists() else 0
            if offset >= size:
                partial.unlink()
                offset = 0
            headers = {'User-Agent': 'PrimeKronos/1.0'}
            if offset:
                headers['Range'] = f'bytes={offset}-'
            print('  下载', urllib.parse.urlsplit(url).hostname, '·', out.name, flush=True)
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                if r.status != 206:
                    offset = 0
                elif not r.headers.get('Content-Range', '').startswith(f'bytes {offset}-'):
                    partial.unlink(missing_ok=True)
                    raise ValueError('续传位置错误')
                total = offset
                with partial.open('ab' if offset else 'wb') as f:
                    while chunk := r.read(1024 * 1024):
                        total += len(chunk)
                        if total > size:
                            raise ValueError('文件大小异常')
                        f.write(chunk)
                        if size > 9_000_000:
                            print(f'\r  {total / size:6.1%}   {total/1e6:.1f} / {size/1e6:.1f} MB', end='')
            if size > 9_000_000:
                print()
            if total < size:
                raise ValueError('文件尚未下载完成')
            if digest(partial) != sha:
                partial.unlink(missing_ok=True)
                raise ValueError('SHA-256 不匹配')
            partial.replace(out)
            return
        except (OSError, ValueError, EOFError, http.client.HTTPException) as exc:
            print('  下载未完成，尝试重连。', str(exc)[:110])
            time.sleep(1)
    raise RuntimeError(f'{out.name} 下载失败，请检查网络后重试。也可按说明手动放置到 {out}')

def install():
    lock = ROOT / 'wheels.json'
    target = CACHE / ('cpu-' + digest(lock)[:12])
    if not (target / '.ready').exists():
        if shutil.disk_usage(CACHE).free < 2500_000_000:
            raise RuntimeError('请在本机用户目录所在磁盘预留至少 3 GB 空间。')
        items = json.loads(lock.read_text('utf8'))
        for idx, item in enumerate(items, 1):
            print(f'[{idx}/{len(items)}] 准备 {item["file"]}')
            dest = CACHE / 'downloads' / item['file']
            mirror = item['url'].replace('files.pythonhosted.org', 'pypi.tuna.tsinghua.edu.cn')
            obtain(dest, [item['url'], mirror], item['size'], item['sha256'])
            # Locked Windows wheels are directly importable after extraction.
            # The sole .data member is a Unix manual page, not executable Python.
            with zipfile.ZipFile(dest) as wheel:
                wheel.extractall(target, [n for n in wheel.namelist() if '.data/' not in n])
        (target / '.ready').write_text('cp312-win-amd64')
        for item in items:
            (CACHE / 'downloads' / item['file']).unlink(missing_ok=True)
    sys.path.insert(0, str(target))
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
    for name, (rev, size, sha) in WEIGHTS.items():
        folder = CACHE / name
        folder.mkdir(exist_ok=True)
        shutil.copyfile(ROOT / 'weights' / name / 'config.json', folder / 'config.json')
        where = f'/NeoQuasar/{name}/resolve/{rev}/model.safetensors'
        obtain(folder / 'model.safetensors', ['https://huggingface.co'+where, 'https://hf-mirror.com'+where], size, sha)

def start():
    import msvcrt
    import webbrowser
    from server import serve, HOME
    CACHE.mkdir(parents=True, exist_ok=True)
    print('Kronos-base  |  本机 CPU 版  |  数据目录', CACHE)
    with (CACHE / 'running.lock').open('a+b') as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            print('已有启动窗口。若正在下载，请等原窗口提示就绪。')
            try:
                with urllib.request.urlopen('http://127.0.0.1:17635/health', timeout=2) as r:
                    if json.load(r).get('engine') == 'Kronos-base':
                        webbrowser.open(HOME)
            except (OSError, ValueError):
                pass
            return
        try:
            ctypes.WinDLL('msvcp140.dll')
        except OSError as exc:
            raise RuntimeError('缺少微软 VC++ x64 运行库。请安装 https://aka.ms/vs/17/release/vc_redist.x64.exe 后再启动。') from exc
        install()
        serve(CACHE, ROOT / 'www', launch=True)

if __name__ == '__main__':
    try:
        start()
    except KeyboardInterrupt:
        print('已停止。')
    except Exception as e:
        print('启动失败：', e)
        if isinstance(e, (ImportError, OSError)):
            print('若提示 DLL 加载失败，请检查微软 VC++ x64 运行库，详见说明文件。')
        sys.exit(1)
