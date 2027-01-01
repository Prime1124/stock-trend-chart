"""Refresh V4.1 from closed sessions. Keep all raw data outside the public tree.
Run python scripts/update-v41.py /workspace/recent (requires requests and Node 20+).
Only single-v41.json and kronos-web.sha256 are release outputs.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import csv
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from zoneinfo import ZoneInfo

import requests

ROOT = Path(__file__).resolve().parents[1]
FILE = ROOT / 'single-v41.json'
KLINE = 'https://web.ifzq.gtimg.cn/appstock/app/'


def write(path, value):
    temp = path.with_suffix('.writing')
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    temp.replace(path)


def get(url):
    r = None
    for i in range(3):
        try:
            r = requests.get(url, timeout=12)
            r.raise_for_status()
            return r.content
        except requests.RequestException:
            if i == 2 or (r is not None and r.status_code == 429):
                raise
            time.sleep(2 + 2*i)


def quotes(batch):
    data = get('https://qt.gtimg.cn/q=' + ','.join(batch)).decode('gb18030', 'replace')
    return {k: v.split('~') for k, v in re.findall(r'v_([a-z]+\d{6})="([^"]*)"', data) if v.count('~') >= 38}


def read_calendar():
    now = datetime.now(ZoneInfo('Asia/Shanghai'))
    idx = quotes(['sh000001'])['sh000001']
    day = datetime.strptime(idx[30], '%Y%m%d%H%M%S')
    cal = json.loads(get(KLINE + 'kline/kline?param=sh000001,day,,,90'))
    last = cal['data']['sh000001']['day'][-1]
    if (day.date() > now.date() or day.hour < 15 or day.date().isoformat() != last[0]
            or abs(float(idx[3])-float(last[2])) > .01 or float(last[5]) <= 0):
        raise ValueError('指数收盘快照与日线不一致')
    return cal


def ticker(c):
    return ('sh' if c.startswith('6') else 'sz') + c


def market(codes, date):
    quote = {}
    for n in [120, 40]:
        missing = sorted(ticker(c) for c in codes if ticker(c) not in quote)
        with ThreadPoolExecutor(4) as pool:
            for result in pool.map(quotes, [missing[i:i+n] for i in range(0,len(missing),n)]):
                quote.update(result)
    rows = {}
    for key, q in quote.items():
        if (key[2:] not in codes or key[2:] != q[2] or q[30][:8] != date.replace('-', '')
                or q[30][8:12] < '1500' or not q[38] or not q[37] or not q[1]):
            continue
        c, pre, o, vol, h, l, amount, turn = map(float, (q[3], q[4], q[5], q[6], q[33], q[34], q[37], q[38]))
        if min(pre, vol, amount, l) <= 0 or min(c,o) < l or max(c,o) > h or turn < 0:
            continue
        # A positive current amount implies a positive trailing mean for a stock with 84+ bars.
        rows[key[2:]] = dict(name=q[1], c=c, pre=pre, o=o, h=h, l=l, vol=vol,
                           turn=turn, adv=amount*10000, st=int(bool(re.search('ST|退', q[1], re.I))))
    if len(rows) < len(codes)*.97:
        raise ValueError(f'有效收盘行情不足 {len(rows)}/{len(codes)}')
    return rows


def bootstrap(cache, rows, date):
    # Cold start (or a missed close). Prior published signals are retained by v41-close.
    def one(code):
        t = ticker(code)
        n = 90 if code.startswith(('30','68')) else 320
        q = rows[code]
        try:
            stock = json.loads(get(KLINE + f'fqkline/get?param={t},day,,,{n},qfq'))['data'][t]
            hist = [r for r in stock['qfqday'] if r[0] < date and float(r[5]) > 0]
            if not hist or abs(float(hist[-1][2])-q['pre']) > .015:
                return []
            out = [[code, d, o, c, h, l, q['turn']*float(v)/q['vol'], float(c)*float(v)*100, q['st'], 1]
                   for d,o,c,h,l,v,*_ in hist]
            out.append([code,date,q['o'],q['c'],q['h'],q['l'],q['turn'],q['adv'],q['st'],0])
            return out
        except (KeyError, ValueError, TypeError, requests.RequestException):
            return []
    count = 0
    tmp = cache / 'history.partial'
    with tmp.open('w', newline='') as f, ThreadPoolExecutor(5) as pool:
        writer = csv.writer(f)
        for i, bars in enumerate(pool.map(one, sorted(rows)), 1):
            if bars:
                writer.writerows(bars)
                count += 1
            if i == 100 and count < 70:
                raise ValueError('历史日线服务不可用')
    if count < len(rows)*.97:
        raise ValueError(f'日线覆盖不足 {count}/{len(rows)}')
    tmp.replace(cache/'bars.csv')
    write(cache/'names.json', {k:v['name'] for k,v in rows.items()})
    (cache/'base-date').write_text(date)


def main(cache):
    if cache == ROOT or ROOT in cache.parents:
        raise ValueError('请将行情缓存放在仓库外')
    cache.mkdir(parents=True, exist_ok=True)
    cal = read_calendar()
    dates = [d[0] for d in cal['data']['sh000001']['day'] if float(d[5]) > 0]
    date = dates[-1]
    prior = json.loads(FILE.read_text())['date']
    if date < prior:
        raise ValueError('行情日期早于已发布版本')
    if date == prior:
        print(date, '最新收盘已发布，无需更新')
        return
    groups = json.loads((ROOT/'single-data.json').read_text())['groups']
    codes = set(re.findall(r'\d{6}', ''.join(groups.values())))
    rows = market(codes, date)
    print('已核对收盘报价', date, len(rows), flush=True)
    base = (cache/'base-date').read_text().strip() if (cache/'base-date').exists() else '2026-12-31'
    if (not (cache/'bars.csv').is_file() or not (cache/'names.json').is_file() or
            any(d > base and not (cache/f'close-{d}.json').is_file() for d in dates[:-1])):
        bootstrap(cache, rows, date)
    write(cache/'cal.tmp', cal)
    write(cache/f'close-{date}.json', rows)
    subprocess.run(['node', 'scripts/v41-close.js', str(cache)], cwd=ROOT, check=True)
    if json.loads(FILE.read_text())['date'] != date:
        raise ValueError('收盘日不一致')
    sys.path.insert(0, str(ROOT/'kronos-local'))
    import web_update
    files = {p.name:p.read_bytes() for p in ROOT.iterdir() if web_update.static(p.name)}
    (ROOT/web_update.MANIFEST).write_bytes(web_update.release(files))


if __name__ == '__main__':
    sys.dont_write_bytecode = True
    main(Path(sys.argv[1]).resolve())
