"""Build from the checked-in site and the official Windows embeddable CPython zip."""
from pathlib import Path
import hashlib
import re
import sys
import zipfile
from web_update import MANIFEST, release, static

src=Path(__file__).resolve().parent
site=src.parent
runtime=Path(sys.argv[1])
assert hashlib.sha256(runtime.read_bytes()).hexdigest()=='4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3'
target=site/'Kronos-Base-Windows-x64.zip'
files = {p.name:p.read_bytes() for p in site.iterdir() if p.is_file() and static(p.name)}
(site / MANIFEST).write_bytes(release(files))
def put(name,data):
    item=zipfile.ZipInfo(name,(2026,1,1,0,0,0))
    item.compress_type=zipfile.ZIP_DEFLATED
    out.writestr(item,data)
with zipfile.ZipFile(runtime) as py, zipfile.ZipFile(target,'w') as out:
    for name in py.namelist():
        put('runtime/'+name,b'python312.zip\r\n.\r\n..\r\n' if name=='python312._pth' else py.read(name))
    for f in sorted(src.rglob('*')):
        if not f.is_file() or f.suffix=='.pyc' or f.name=='build.py':
            continue
        data=f.read_bytes()
        if f.suffix in ('.cmd','.txt'):
            data=f.read_text('utf8').replace('\n','\r\n').encode('utf-8-sig' if f.suffix=='.txt' else 'ascii')
        put(f.relative_to(src).as_posix(),data)
    for name,data in sorted(files.items()):
        put('www/'+name, data)
    html = files['index.html'].decode('utf8')
with zipfile.ZipFile(target) as z:
    assert z.testzip() is None
    assert not any('safetensors' in name or 'pycache' in name for name in z.namelist())
    assert all('www/'+f in z.namelist() for f in re.findall(r'(?:src|href)="\./([^?"]+\.(?:js|css))',html))
sha=hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.zip.sha256').write_text(sha+'  '+target.name+'\n',encoding='ascii')
print(target.name,target.stat().st_size,sha)

# Existing v3 users only need the new launcher files once.
patch = site / 'Kronos-Web-Upgrade-v3.zip'
with zipfile.ZipFile(target) as full, zipfile.ZipFile(patch, 'w') as out:
    for name in ('Start-Kronos.cmd','web_update.py','server.py','README.txt'):
        put(name, full.read(name))
sha = hashlib.sha256(patch.read_bytes()).hexdigest()
patch.with_suffix('.zip.sha256').write_text(sha+'  '+patch.name+'\n', encoding='ascii')
print(patch.name, patch.stat().st_size, sha)
