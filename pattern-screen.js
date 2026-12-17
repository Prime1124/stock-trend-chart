'use strict';

function createPatternData({ readSinaFunds, publicTencentQuotes, publicTencentHistory,
  publicSinaHistory, stockClock, stockMarketOpen }, progress, depth = 90) {
  let directory;
  const histories = new Map();
  const quoteBar = q => ({
    d: stockClock(q.at).slice(0, 10), o: q.open, c: q.price, h: q.high, l: q.low, v: q.volume
  });
  const time = q => stockClock(q.at).slice(11, 19);
  const ticker = code => (code[0] === '6' ? '1.' : '0.') + code;
  const chunks = (items, size) => Array.from({length: Math.ceil(items.length / size)},
    (_,i) => items.slice(i * size, (i + 1) * size));

  // Bound parallel requests and stop taking new work as soon as the view closes.
  async function parallel(items, concurrency, signal, process, label) {
    let next = 0, finished = 0;
    async function worker() {
      while (next < items.length) {
        signal.throwIfAborted();
        const i = next++;
        await process(items[i], i);
        signal.throwIfAborted();
        finished++;
        if (label) progress(label + ' ' + finished + ' / ' + items.length);
      }
    }
    await Promise.all(Array.from({length: Math.min(concurrency, items.length)}, worker));
  }

  async function universe(date, signal) {
    if (directory?.date === date) return directory.symbols;
    const get = (method, params) => readSinaFunds('https://vip.stock.finance.sina.com.cn/quotes_service/api/jsonp_v2.php/',
      'Market_Center.' + method, {node: 'hs_a', ...params});
    const total = Number(await get('getHQNodeStockCount'));
    if (!Number.isInteger(total) || total <= 0 || total > 30000) throw new Error('新浪股票目录数量异常');
    const symbols = new Set();
    const pages = Array.from({length: Math.ceil(total / 100)}, (_, i) => i + 1);
    await parallel(pages, 6, signal, async page => {
      const rows = await get('getHQNodeDataSimple', { sort: 'symbol', asc: 1, num: 100, page });
      if (!Array.isArray(rows)) throw new Error('新浪股票目录缺页');
      for (const r of rows) {
        if (/^(sh6|sz[03]|bj[489])\d{5}$/.test(r.symbol)) symbols.add(ticker(r.symbol.slice(2)));
      }
    }, '读取股票目录');
    if (symbols.size !== total) throw new Error('股票目录不完整 ' + symbols.size + '/' + total);
    directory = { date, symbols: [...symbols].sort() };
    return directory.symbols;
  }

  async function calendar(signal) {
    const [[index], history] = await Promise.all([
      publicTencentQuotes(['1.000001'], signal), publicTencentHistory('1.000001', 75, false, signal)
    ]);
    if (!Number.isFinite(index?.at) || !(index.volume > 0)) throw new Error('上证指数时间不可用');
    const date = stockClock(index.at).slice(0, 10);
    const days = history.rows.filter(r => +r[5] > 0).map(r => r[0]);
    const now = stockClock(), today = now.slice(0,10), clock = now.slice(11,16);
    if (date === today && stockMarketOpen(now) && Date.now() - index.at > 180000 && clock >= '09:33'
        && (clock < '13:00' || clock >= '13:03')) throw new Error('指数行情已延迟超过 3 分钟，暂停试算');
    if (date > today || days.at(-1) > date || days.length < 12 ||
        (date > days.at(-1) && date !== today)) throw new Error('交易日历与行情日期不一致');
    if (clock > '15:05' && date === today && time(index) < '15:00:00') throw new Error('等待指数收盘数据');
    const closed = time(index) >= '15:00:00' && (date < today || clock >= '15:00');
    if (date < today && !closed) throw new Error('上一交易日未取得收盘快照');
    const prior = days.filter(d => d < date).slice(-10);
    const indexBars=history.rows.filter(r=>r[0]<date && +r[5]>0).map(r=>({d:r[0],c:+r[2]}));
    indexBars.push({d:date,c:index.price});
    return {date, prior, closed, indexAt:index.at, indexBars};
  }

  async function quotes(symbols, cal, signal) {
    const map = new Map();
    async function load(batch) {
      try {
        const rows = await publicTencentQuotes(batch, signal);
        for (const q of rows) map.set(q.symbol, q);
      } catch (e) { signal.throwIfAborted(); }
    }
    await parallel(chunks(symbols, 180), 6, signal, load, '读取行情快照');
    const missing = symbols.filter(s => !map.has(s));
    if (missing.length) await parallel(chunks(missing, 100), 3, signal, load, '重试缺失报价');
    const usable = [], counts = {missing: symbols.length - map.size, late:0, excluded:0};
    for (const q of map.values()) {
      if (!q.name || /ST|退/i.test(q.name) || q.volume === 0) { counts.excluded++; continue; }
      if (!Number.isFinite(q.at) || !(q.previous > 0) || !patternRules.valid(quoteBar(q))) {counts.missing++;continue;}
      if (quoteBar(q).d !== cal.date || (cal.closed && time(q) < '15:00:00') ||
          (!cal.closed && cal.indexAt - q.at > 180000)) { counts.late++; continue; }
      usable.push(q);
    }
    if (!usable.length) throw new Error('没有与指数时间相符的有效报价');
    return {usable, counts};
  }

  async function readHistory(q, cal, signal) {
    const symbol = q.symbol;
    if (histories.has(symbol)) return histories.get(symbol);
    const convert = rows => rows.filter(r => r[0] < cal.date && +r[5] > 0).map(([d,o,c,h,l,v]) =>
      ({ d, o:+o, c:+c, h:+h, l:+l, v:+v }));
    function check(bars) {
      if (!bars.length || bars.at(-1).d !== cal.prior.at(-1) ||
          Math.abs(bars.at(-1).c - q.previous) > .011 ||
          bars.some((b,i) => !patternRules.valid(b) || (i && b.d <= bars[i-1].d))) {
        throw new Error('日线日期或昨收不一致');
      }
      return bars;
    }
    let bars, fallback = false;
    try {
      if (/^0\.[489]/.test(symbol)) throw new Error('北交所');
      const {rows} = await publicTencentHistory(symbol, depth, true, signal);
      bars = check(convert(rows));
    } catch (e) {
      signal.throwIfAborted();
      const rows = await publicSinaHistory(symbol, depth, signal);
      bars = check(convert(rows.map(r => [r.day, r.open, r.close, r.high, r.low, r.volume / 100])));
      fallback = true;
    }
    signal.throwIfAborted();
    const item = {bars, fallback};
    histories.set(symbol, item);
    return item;
  }

  return {parallel, histories, universe, quotes, calendar, readHistory, quoteBar, time, ticker};
}

function createPatternScreen({ readSinaFunds, publicTencentQuotes, publicTencentHistory,
  publicSinaHistory, stockClock, stockMarketOpen, esc, pct, tone, stockButton }) {
  const el = key => document.getElementById('pattern' + key);
  const labels = patternRules.labels;
  const fmt = n => n.toFixed(2);
  const {parallel, histories, universe, quotes, calendar, readHistory, quoteBar, time, ticker} =
    createPatternData({readSinaFunds, publicTencentQuotes, publicTencentHistory, publicSinaHistory, stockClock, stockMarketOpen},
      message => { el('Progress').textContent = message; });
  const pools = new Map();
  let session, active = false, controller, snapshot, selected = -1, lastStart = 0;
  let stale = false;
  async function readPool(d, signal) {
    if (pools.has(d)) return pools.get(d);
    const url = new URL('https://push2ex.eastmoney.com/getTopicZTPool');
    url.search = new URLSearchParams({ut:'7eea3edcaed734bea9cbfc24409ed989', dpt:'wz.ztzt',
      Pageindex: 0, pagesize: 2000, sort:'fbt:asc', date:d.replaceAll('-', '')});
    const response = await fetch(url, {signal: AbortSignal.any([signal, AbortSignal.timeout(8500)])});
    if (!response.ok) throw new Error('涨停池请求失败');
    const {data} = await response.json();
    // qdate can report the server's current day even when the pool is historical.
    if (!data?.pool?.length || data.pool.length !== data.tc) throw new Error('涨停池不完整');
    const codes = new Set(data.pool.filter(r => /^\d{6}$/.test(r.c)).map(r => ticker(r.c)));
    if (codes.size !== data.tc) throw new Error('涨停池代码异常');
    signal.throwIfAborted();
    pools.set(d, codes);
    return codes;
  }

  async function screen(symbols, cal, limits, signal) {
    const {usable, counts} = await quotes(symbols, cal, signal);
    const rows = [];
    let failed = 0, short = 0, fallback = 0;
    // Reclaim and bullish engulfing both require a gain over the prior close.
    const candidates = usable.filter(q => (limits.has(q.symbol) && q.price > q.previous - .011)
      || patternRules.strong(quoteBar(q), {c:q.previous}));
    let pending = candidates.filter(q => !histories.has(q.symbol));
    await parallel(pending, 8, signal, async q => {
      try { await readHistory(q, cal, signal); } catch (e) { signal.throwIfAborted(); }
    }, '补齐候选日线');
    pending = pending.filter(q => !histories.has(q.symbol));
    // Retry isolated failures once. Avoid doubling traffic during a service outage.
    if (pending.length && pending.length <= 30) {
      await parallel(pending, 3, signal, async q => {
        try { await readHistory(q, cal, signal); } catch (e) { signal.throwIfAborted(); }
      }, '重试缺失日线');
    }
    for (const q of candidates) {
      const item = histories.get(q.symbol);
      if (!item || Math.abs(item.bars.at(-1).c - q.previous) > .011) {failed++;continue;}
      const {bars} = item;
      if (bars.length < 61) {short++;continue;}
      if (item.fallback) fallback++;
      // Reject date mismatches (including a provider returning a different day's pool).
      const dates = new Set(), events = limits.get(q.symbol);
      if (events) {
        const minRise = /^0\.[489]/.test(q.symbol) ? .29 : /^[01]\.(30|68)/.test(q.symbol) ? .19 : .09;
        bars.forEach((b,i) => {
          if (i && events.has(b.d) && b.c >= bars[i-1].c * (1 + minRise) && Math.abs(b.h - b.c) < .011) dates.add(b.d);
        });
      }
      const hits = patternRules.match(bars, quoteBar(q), dates);
      if (hits.length) rows.push({q,hits});
    }
    rows.sort((a,b) => b.hits.length - a.hits.length || b.q.changePercent - a.q.changePercent || a.q.symbol.localeCompare(b.q.symbol));
    const stamps = usable.map(q => q.at);
    return {rows, counts, total:symbols.length, valid:usable.length, candidates:candidates.length,
      failed, short, fallback, first: Math.min(...stamps), last: Math.max(...stamps)};
  }

  async function refresh() {
    if (!active || controller || document.hidden) return;
    const task = new AbortController(), signal = task.signal;
    controller = task;
    lastStart = Date.now();
    el('Refresh').disabled = true;
    el('Progress').textContent = '核对交易日…';
    try {
      const cal = await calendar(signal);
      signal.throwIfAborted();
      if (session !== cal.date) {
        histories.clear();
        for (const d of pools.keys()) if (!cal.prior.includes(d)) pools.delete(d);
        session = cal.date;
        stale = false;
        snapshot = null;
        el('Issue').textContent = '';
        render();
      }
      const unavailable = [], limits = new Map();
      const [symbols] = await Promise.all([
        universe(cal.date, signal),
        parallel(cal.prior, 4, signal, async d => {
          try {
            const codes = await readPool(d, signal);
            for (const symbol of codes) {
              if (!limits.has(symbol)) limits.set(symbol, new Set());
              limits.get(symbol).add(d);
            }
          } catch (e) { signal.throwIfAborted(); unavailable.push(d.slice(5)); }
        })
      ]);
      const quoteStart = Date.now();
      let result = await screen(symbols, cal, limits, signal);
      // Initial history loading can take a minute. Requote rather than display a stale opening scan.
      if (!cal.closed && Date.now() - quoteStart >= 25000) {
        const newer = await calendar(signal);
        if (newer.date !== cal.date) throw new Error('交易日切换，请重新刷新');
        Object.assign(cal, newer);
        result = await screen(symbols, cal, limits, signal);
      }
      signal.throwIfAborted();
      snapshot = {...result, ...cal, unavailable};
      stale = false;
      el('Progress').textContent = '扫描完成 · ' + stockClock().slice(11,19);
      render();
    } catch (e) {
      if (signal.aborted) return;
      task.abort();
      stale = true;
      el('Progress').textContent = '刷新未完成';
      el('Issue').textContent = (snapshot ? '下方为上次结果，未更新。' : '暂无可用结果。') + e.message;
      el('Phase').textContent = snapshot ? '旧快照' : '读取失败';
    } finally {
      if (controller === task) { controller = null; el('Refresh').disabled = false; }
    }
  }

  function filtered() {
    const text = el('Query').value.trim().toLowerCase();
    return (snapshot?.rows || []).filter(({q,hits}) => (selected < 0 || hits.some(h => h.id === selected))
      && (q.name + q.symbol.slice(2)).toLowerCase().includes(text));
  }

  function render() {
    const s = snapshot;
    if (!s) {
      el('Time').textContent = el('Coverage').textContent = el('Results').textContent = '';
      el('Count').textContent = '等待本轮数据';
      el('Phase').textContent = stale ? '读取失败' : '扫描中';
      el('Export').disabled = true;
    } else {
      const {missing,late,excluded} = s.counts;
      const issues = [];
      if (s.unavailable.length) issues.push('形态①②③缺少涨停池 ' + s.unavailable.join('、'));
      if (missing) issues.push(missing + ' 只报价缺失');
      if (late) issues.push(late + ' 只报价时间不符');
      if (s.failed) issues.push(s.failed + ' 只日线缺失或昨收不符');
      if (s.date !== stockClock().slice(0,10)) issues.push('当前显示最近可用交易日');
      if (!s.closed && Date.now() - s.last > 180000) issues.push('行情时间较早，注意延迟或午休');
      if (!stale) {
        el('Issue').textContent = issues.length ? issues.join(' · ') : '';
        el('Phase').textContent = (s.closed ? '收盘快照' : '盘中试算 · 待收盘确认') +
          (s.unavailable.length || missing || late || s.failed ? ' · 部分覆盖' : '');
      }
      el('Time').textContent = s.date + '  ' + stockClock(s.first).slice(11,19) + ' – ' + stockClock(s.last).slice(11,19) + '  北京时间';
      el('Coverage').textContent = '股票目录 ' + s.total + ' · 有效报价 ' + s.valid + ' · 剔除 ' + excluded +
        ' · 复核日线 ' + (s.candidates - s.failed) + '（新浪 ' + s.fallback + '，历史不足 ' + s.short + '）';
    }
    const counts = labels.map((_,id) => s?.rows.filter(r => r.hits.some(h => h.id === id)).length);
    const tabs = el('Tabs');
    if (!tabs.children.length) {
      tabs.innerHTML = ['全部', ...labels].map((title,i) =>
        '<button type="button" class="dash-button" data-pattern="' + (i-1) + '">' + title + ' <b></b></button>').join('');
    }
    [...tabs.children].forEach((b,i) => {
      b.setAttribute('aria-pressed', String(i-1 === selected));
      b.querySelector('b').textContent = (i ? counts[i-1] : s?.rows.length) ?? '—';
    });
    if (!s) return;
    const rows = filtered();
    el('Export').disabled = !rows.length;
    el('Count').textContent = '符合 ' + rows.length + ' 只 · 多形态 ' + rows.filter(r => r.hits.length > 1).length + ' 只';
    el('Results').innerHTML = !rows.length ? '<p class="dash-note">当前筛选范围内暂无匹配，请检查覆盖范围及筛选条件。</p>' :
      '<table class="dash-table"><thead><tr><th>股票</th><th>最新价 / 涨幅</th><th>命中形态 · 依据</th><th>参考价</th><th>行情时间</th></tr></thead><tbody>' +
      rows.map(({q,hits}) => '<tr><td>' + stockButton(q.symbol,q.name) + '<small>' + q.symbol.slice(2) + '</small></td>' +
        '<td class="' + tone(q.changePercent) + '">' + fmt(q.price) + '<br>' + pct(q.changePercent) + '</td>' +
        '<td>' + hits.map(h => '<div><strong>' + labels[h.id] + '</strong> ' + esc(h.reason) + '</div>').join('') + '</td>' +
        '<td>' + hits.map(h => fmt(h.level)).join('<br>') + '</td><td>' + time(q) + '</td></tr>').join('') +
      '</tbody></table>';
  }

  el('Tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-pattern]');
    if (b) { selected = Number(b.dataset.pattern); render(); }
  });
  el('Query').addEventListener('input', render);
  el('Export').addEventListener('click', () => {
    if (!snapshot) return;
    const lines = [['日期','行情时间','状态','代码','名称','最新价','涨幅%','形态','参考价','依据']];
    for (const {q,hits} of filtered()) {
      lines.push([snapshot.date,time(q),stale ? '旧快照' : snapshot.closed ? '收盘' : '盘中试算',q.symbol.slice(2),
        q.name,q.price,q.changePercent,hits.map(h => labels[h.id]).join('、'),
        hits.map(h => fmt(h.level)).join('、'),hits.map(h => h.reason).join('；')]);
    }
    const cell = value => '"' + String(value).replace(/^[=+@-]/, "'$&").replaceAll('"','""') + '"';
    const blob = new Blob(['\ufeff' + lines.map(row => row.map(cell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = '四形态-' + snapshot.date + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  });
  function cancel() {
    controller?.abort();
    controller = null;
    el('Refresh').disabled = false;
    el('Progress').textContent = '已暂停';
  }
  function tick() {
    if (!active || document.hidden || !el('Auto').checked || controller || Date.now() - lastStart < 30000) return;
    const now = stockClock(), clock = now.slice(11,16);
    const settling = clock >= '15:00' && clock <= '15:10' && (!snapshot?.closed || snapshot.date !== now.slice(0,10));
    if (stockMarketOpen(now) || settling) refresh();
  }
  el('Refresh').addEventListener('click', refresh);
  el('Auto').addEventListener('change', tick);
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) cancel();
    else if (!snapshot || el('Auto').checked) refresh();
  });
  setInterval(tick, 3000);
  return {
    open() {
      active = true;
      document.querySelector('[data-open-view="patterns"]').scrollIntoView({block:'nearest', inline:'nearest'});
      render();
      refresh();
    },
    leave() { active = false; cancel(); }
  };
}
