'use strict';

function createSectorBoard({ sectorQuotes, topicPool, stockButton, esc, money, pct, tone }) {
  const el = key => document.getElementById('leaders' + key);
  const tabs = [...document.querySelectorAll('[data-leaders-kind]')];
  const size = 4;
  let kind = 'theme', catalog = [], page = 0, active = false, request, lastRead = 0, searchTimer;
  const symbolOf = row => (row.symbol.startsWith('sh') ? '1.' : '0.') + row.code;
  const timeOf = value => !value ? '—' : String(value).padStart(6, '0').replace(/^(\d\d)(\d\d)\d\d$/, '$1:$2');
  const dash = '<span class="leaders-none">—</span>';

  function rank(board, members, date, pools) {
    const traded = members.filter(row => date && row.date === date && row.amount > 0 && row.price > 0 && Number.isFinite(row.change));
    const times = traded.map(row => row.time).filter(Boolean).sort();
    const change = traded.length ? traded.reduce((sum, row) => sum + row.change, 0) / traded.length : null;
    const byCode = new Map(traded.map(row => [row.code, row]));
    const matchPool = pool => pool?.filter(row => byCode.has(row.c))
      .sort((a, b) => b.lbc - a.lbc || a.fbt - b.fbt || a.c.localeCompare(b.c));
    const up = matchPool(pools.up), failed = matchPool(pools.failed);
    const gain = [...traded].sort((a, b) => b.change - a.change || b.amount - a.amount)[0];
    const lead = up?.length ? byCode.get(up[0].c) : gain?.change > 0 ? gain : null;
    const large = traded.filter(row => row.floatCap > 0).sort((a, b) => b.floatCap - a.floatCap);
    const core = large.slice(0, Math.ceil(large.length / 4)).sort((a, b) => b.amount - a.amount)[0];
    return { board, date, change, time: times.at(-1), count: traded.length, up, failed, lead, core, byCode };
  }

  function themePools(board, members, date) {
    const pools = { up: [], failed: [] };
    for (const row of members) {
      if (row.date !== date || !row.limit) continue;
      const { kind, boards, first, broken } = row.limit;
      pools[kind].push({ c: row.code, lbc: boards, fbt: kind === 'failed' ? broken || first : first });
    }
    return { up: board.poolReady.up ? pools.up : undefined, failed: board.poolReady.failed ? pools.failed : undefined };
  }

  function stockLine(stock, detail) {
    return '<div class="leaders-stockline">' + stockButton(symbolOf(stock), stock.name) + detail + '</div>';
  }

  function role(item, lead) {
    if (item.error) return dash;
    const stock = lead ? item.lead : item.core;
    if (!stock) return '<span class="leaders-none">' + (lead && item.count ? '暂无上涨股' : '暂无有效行情') + '</span>';
    const badge = lead ? (item.up?.length ? item.up[0].lbc + ' 板 · 首封 ' + timeOf(item.up[0].fbt) : '涨幅领跑') :
      '成交 ' + money(stock.amount) + ' · 流通 ' + money(stock.floatCap);
    return stockLine(stock, '<span class="' + tone(stock.change) + '">' + pct(stock.change) + '</span>') +
      '<small>' + esc(stock.code) + ' · ' + esc(badge) + '</small>';
  }

  function ladder(item, pool, test) {
    if (item.error) return dash;
    if (!pool) return '<span class="leaders-none">股池未取得</span>';
    const entries = pool.filter(test).map(row => stockLine(item.byCode.get(row.c),
      '<span class="leaders-none">' + timeOf(row.fbt) + '</span>'));
    if (!entries.length) return dash;
    return entries.slice(0, 4).join('') + (entries.length > 4 ? '<details><summary>其余 ' + (entries.length - 4) +
      ' 只</summary>' + entries.slice(4).join('') + '</details>' : '');
  }

  function matrix(items) {
    const heights = [...new Set(items.flatMap(item => (item.up || []).map(row => row.lbc).filter(n => n > 1)))].sort((a, b) => b - a);
    const target = el('Matrix');
    const expanded = new Set([...target.querySelectorAll('details[open]')].map(d => d.closest('td').dataset.key));
    const tr = (title, css, cell) => '<tr class="' + css + '"><th scope="row">' + title +
      '</th>' + items.map(item => '<td data-key="' + esc(item.board.id + '/' + title) + '">' + cell(item) + '</td>').join('') + '</tr>';
    const heading = item => {
      const board = item.board;
      const title = kind === 'theme' ? '第 ' + board.position + ' 名 · ' + board.name : board.name;
      const change = kind === 'theme' ? board.change : item.change;
      const gain = '<span class="' + tone(change) + '">' + pct(change) + '</span>';
      const metrics = kind === 'theme' ? '<small>涨停 ' + (board.upCount ?? '—') + ' 家 · 板块涨幅 ' + gain + '</small>' : gain;
      return '<th scope="col"><strong>' + esc(title) + '</strong>' + metrics + '<small>' +
        (item.error ? esc(item.error) : (board.level ? '申万' + (board.level === 1 ? '一级' : '二级') + ' · ' : '') +
        '有效成分股 ' + item.count + ' 只' + (item.date ? ' · ' + esc(item.date.slice(5)) : '') +
        (item.time ? ' ' + esc(item.time) : '')) + '</small></th>';
    };
    target.innerHTML = '<table class="leaders-table" style="min-width:' + (76 + items.length * 205) + 'px"><thead><tr><th scope="col">板块</th>' +
      items.map(heading).join('') + '</tr></thead><tbody>' +
      (kind === 'theme' ? tr('催化', '', i => esc(i.board.description || '—')) : '') +
      tr('龙头', 'leaders-role', i => role(i, true)) + tr('中军', 'leaders-core', i => role(i, false)) +
      (heights.length ? heights.map(n => tr(n + ' 连板', '', i => ladder(i, i.up, row => row.lbc === n))).join('') :
        tr('连板', '', i => ladder(i, i.up, row => row.lbc > 1))) +
      tr('首板', '', i => ladder(i, i.up, row => row.lbc === 1)) +
      tr('炸板', '', i => ladder(i, i.failed, () => true)) + '</tbody></table>';
    for (const d of target.querySelectorAll('details')) d.open = expanded.has(d.closest('td').dataset.key);
  }

  function message(text) {
    const p = document.createElement('p');
    p.className = 'dash-empty leaders-empty';
    p.textContent = text;
    el('Matrix').replaceChildren(p);
  }

  async function refresh(reloadList = true, keepDisplay = false) {
    if (!active) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    const feed = kind === 'theme' ? sectorThemes : sectorQuotes;
    el('Refresh').disabled = true;
    el('Status').textContent = '正在更新' + (kind === 'theme' ? '今日题材' : '板块行情') + '…';
    if (!keepDisplay) message('正在读取行情…');
    const fetchList = reloadList || !catalog.length;
    try {
      if (fetchList) {
        const rows = await feed.list(kind, signal);
        if (signal.aborted) return;
        catalog = kind === 'theme' ? rows.slice().sort((a, b) =>
          (b.upCount ?? -1) - (a.upCount ?? -1) ||
          (b.change ?? -Infinity) - (a.change ?? -Infinity) || a.id - b.id
        ).map((board, index) => ({ ...board, position: index + 1 })) : rows;
      }
      const term = el('Search').value.trim().toLowerCase();
      const matches = catalog.filter(b => b.name.toLowerCase().includes(term) || String(b.id).toLowerCase().includes(term));
      const pages = Math.ceil(matches.length / size);
      page = Math.max(0, Math.min(page, pages - 1));
      el('Page').textContent = matches.length + ' 个板块' + (pages ? ' · ' + (page + 1) + ' / ' + pages + ' 页' : '');
      el('Prev').disabled = page === 0;
      el('Next').disabled = page + 1 >= pages;
      if (!matches.length) {
        message(term ? '没有匹配的板块，请更换搜索词。' : '数据源暂无板块。');
        el('Status').textContent = '当前分类共 ' + catalog.length + ' 个板块';
        return;
      }
      const warnings = new Set(), poolDates = new Map();
      if (kind === 'theme' && catalog.some(board => board.error)) warnings.add('部分题材涨幅缺失');
      function poolsFor(date) {
        if (!poolDates.has(date)) poolDates.set(date, Promise.allSettled([topicPool('up', date), topicPool('failed', date)]).then(results => {
          const pools = {};
          results.forEach((result, index) => {
            const key = index ? 'failed' : 'up';
            if (result.status === 'fulfilled' && result.value.pool.length >= result.value.tc) pools[key] = result.value.pool;
          });
          return pools;
        }));
        return poolDates.get(date);
      }
      const visible = matches.slice(page * size, (page + 1) * size);
      const items = await Promise.all(visible.map(async board => {
        try {
          if (board.error) throw new Error(board.error);
          const members = await feed.members(board.id, signal);
          if (signal.aborted) return;
          const date = kind === 'theme' ? board.date : members.reduce((last, row) => row.date > last ? row.date : last, '');
          const pools = kind === 'theme' ? themePools(board, members, date) : date ? await poolsFor(date) : {};
          if (!pools.up && kind !== 'theme') warnings.add('涨停池未取得');
          if (!pools.failed && kind !== 'theme') warnings.add('炸板池未取得');
          return rank(board, members, date, pools);
        } catch (error) {
          if (!signal.aborted) warnings.add('部分板块读取失败');
          return { board, error: error.message };
        }
      }));
      if (signal.aborted) return;
      matrix(items);
      const dates = [...new Set(items.map(i => i.date).filter(Boolean))].sort();
      const today = stockClock().slice(0, 10);
      const timing = dates.length && dates.at(-1) < today ? '最近交易快照' : '行情';
      el('Status').textContent = [kind === 'theme' ? '选股宝 · ' + (catalog[0].upCount == null ? '涨停池未取得，暂按板块涨幅排序' : '按涨停家数排序，同家数按板块涨幅排序') : '新浪板块 · 腾讯个股 · 东方财富股池', dates.length ? timing + ' ' + dates.join(' / ') : '',
        stockMarketOpen() ? '盘中每 15 秒刷新' : '休市时暂停轮询', ...warnings].filter(Boolean).join(' · ');
    } catch (error) {
      if (signal.aborted) return;
      catalog = [];
      el('Page').textContent = '';
      el('Prev').disabled = el('Next').disabled = true;
      message('板块目录读取失败 · ' + error.message);
      el('Status').textContent = '可点击「刷新行情」重试';
    } finally {
      if (!signal.aborted) {
        if (fetchList) lastRead = Date.now();
        request = null;
        el('Refresh').disabled = false;
      }
    }
  }

  const redraw = () => refresh(false);
  for (const tab of tabs) tab.addEventListener('click', () => {
    if (kind === tab.dataset.leadersKind) return;
    kind = tab.dataset.leadersKind;
    tabs.forEach(button => button.setAttribute('aria-pressed', button === tab));
    page = 0;
    catalog = [];
    el('Search').value = '';
    refresh();
  });
  el('Prev').addEventListener('click', () => { page--; redraw(); });
  el('Next').addEventListener('click', () => { page++; redraw(); });
  el('Search').addEventListener('input', () => {
    page = 0;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(redraw, 200);
  });
  el('Refresh').addEventListener('click', () => refresh(true, true));
  function tick() {
    if (!active || document.hidden || request || Date.now() - lastRead < 15000) return;
    if (stockMarketOpen() || stockRefreshDue(lastRead)) refresh(true, true);
  }
  let timer;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  return {
    open() {
      if (active) return;
      active = true;
      timer = setInterval(tick, 1000);
      refresh();
    },
    leave() {
      active = false;
      clearInterval(timer);
      clearTimeout(searchTimer);
      request?.abort();
      request = null;
    }
  };
}
