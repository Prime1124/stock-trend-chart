'use strict';

// Only store the rows needed by the table, never API responses or HTML.
function leaderSnapshots() {
  const ttl = 7 * 86400000, memory = new Map();
  const key = kind => 'leaders.snapshot.v1.' + kind;
  const id = row => row.board.feed + '/' + row.board.id;
  const valid = row => typeof row?.board?.name === 'string' && row.board.name && row.count > 0
    && [row.lead,row.core,...Object.values(row.byCode || {})].every(q=>!q || /^(sh|sz|bj)\d{6}$/.test(q.symbol)) && /^\d{4}-\d\d-\d\d$/.test(row.date)
    && row.saved <= Date.now() && Date.now() - row.saved < ttl && row.byCode
    && [row.up, row.failed].every(pool => pool == null || (Array.isArray(pool) && pool.every(r => /^\d{6}$/.test(r.c) && row.byCode[r.c])));
  function read(kind) {
    if (!memory.has(kind)) {
      try {
        const rows = JSON.parse(localStorage.getItem(key(kind)));
        if (Array.isArray(rows)) memory.set(kind, rows.filter(valid));
      } catch {} // Disabled storage or corrupt data should never block live quotes.
    }
    return (memory.get(kind) || []).filter(valid).map(row => ({...row, cached:true}));
  }
  function save(kind, items) {
    const old = read(kind);
    const saved = Date.now();
    const rows = items.filter(r=>!r.error && r.count).map(r=>r.cached ? r : {...r,saved});
    if (!rows.some(r=>!r.cached)) return;
    const seen = new Set(rows.map(id));
    const next = kind === 'theme' ? rows :
      [...rows, ...old.filter(r => !seen.has(id(r)))].slice(0,80);
    memory.set(kind, next);
    try { localStorage.setItem(key(kind), JSON.stringify(next)); } catch {} // Memory cache remains usable.
  }
  return {read, save, id};
}

// The Sina ranking supplies a candidate list only. Recalculate prices and
// ladders from dated constituent quotes and the matching trading-day pools.
function readLeaderConcepts(signal) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const abort = () => finish(signal.reason);
    function finish(error, value) {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      script.remove();
      if (error) reject(error); else resolve(value);
    }
    const timer = setTimeout(() => finish(Error('概念目录超时')), 5500);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, {once:true});
    window.S_Finance_bankuai_class = null;
    script.charset = 'gbk';
    script.src = 'https://vip.stock.finance.sina.com.cn/q/view/newFLJK.php?param=class&_=' + Date.now();
    script.onerror = () => finish(Error('概念目录暂不可用'));
    script.onload = () => finish(null, Object.values(window.S_Finance_bankuai_class || {}));
    document.head.append(script);
  });
}

function leaderCandidates(rows, pool) {
  const hits = new Set(pool?.map(v=>v.c));
  const result = new Map();
  for (const value of rows) {
    const [id, name, count, , , change, , , leader] = String(value).split(',');
    if (!/^gn_\w+$/.test(id) || !name || !(Number(count)>=3) || !Number.isFinite(+change)) continue;
    result.set(id, {id, name, feed:'cn', priority:Number(hits.has(leader?.slice(2))), avg:+change});
  }
  return [...result.values()].sort((a,b)=>b.priority-a.priority || b.avg-a.avg).slice(0,12);
}

function createLeaderFeeds({sectorQuotes, topicPool, rank, themePools}) {
  let retryAfter = 0;
  function poolReader(historical=false) {
    const requests = new Map();
    return date => {
      if (!requests.has(date)) requests.set(date, Promise.allSettled(
        ['up','failed'].map(k=>topicPool(k,date,historical))
      ).then(results => {
        const pools = {};
        for (const [i,r] of results.entries()) {
          const data = r.value;
          const requested=date.replaceAll('-','');
          const covers=data && (historical ? Number(data.qdate)>=Number(requested) : String(data.qdate)===requested);
          if (covers && Array.isArray(data.pool) && data.pool.length >= data.tc)
            pools[i ? 'failed':'up'] = data.pool;
        }
        return pools;
      }));
      return requests.get(date);
    };
  }

  async function alternativeQuotes(codes, signal) {
    const url = new URL('https://push2.eastmoney.com/api/qt/ulist.np/get');
    url.search = new URLSearchParams({secids:codes.join(','), fields:'f2,f3,f6,f12,f13,f14,f21,f124', fltt:2, invt:2});
    const response = await fetch(url, {signal:AbortSignal.any([signal,AbortSignal.timeout(4500)]), cache:'no-store'});
    if (!response.ok) throw Error('个股行情源暂不可用');
    const json = await response.json();
    const rows = new Map(Object.values(json.data?.diff || {}).map(r=>[r.f13+'.'+r.f12,r]));
    return codes.map(symbol=>{
      const r = rows.get(symbol);
      if (!r || !r.f14) throw Error('个股行情不完整');
      return {symbol,name:r.f14,price:r.f2,changePercent:r.f3,amount:r.f6,floatCap:r.f21,
        at:r.f124>0?r.f124*1000:NaN,source:'东方财富'};
    });
  }

  async function full(board, signal, poolsFor, expected, screen=false) {
    try {
      const quotes = await sectorQuotes.members(board.id, signal, alternativeQuotes);
      // The historical screen covers Shanghai and Shenzhen only. Never cache its universe.
      const members = screen ? quotes.filter(q=>/^(sh6|sz[03])\d{5}$/.test(q.symbol)) : quotes;
      signal.throwIfAborted();
      const date = members.reduce((last,r)=>r.date>last ? r.date : last, '');
      if (!date || (expected && date !== expected)) throw Error('未取得同日行情');
      board.source = [...new Set(members.map(m=>m.source))].join('、');
      const pools = await poolsFor(date);
      const row = rank(board, members, date, pools);
      if (!row.count) throw Error('暂无有效成交');
      if (screen) row.members=members;
      return row;
    } catch (e) {
      signal.throwIfAborted();
      return {board,error:e.message};
    }
  }

  async function primary(signal) {
    const limited = AbortSignal.any([signal, AbortSignal.timeout(8500)]);
    const boards = await sectorThemes.list('theme', limited);
    limited.throwIfAborted();
    if (!boards.length) throw Error('题材目录为空');
    const poolsFor = poolReader();
    const items = await Promise.all(boards.map(async b=>{
      const board = {...b,feed:'xgb'};
      if (b.error) return {board,error:b.error};
      const members = await sectorThemes.members(b.id,limited);
      const pools = themePools(board,members,b.date);
      if (!pools.up || !pools.failed) {
        const other = await poolsFor(b.date);
        for (const key of ['up','failed']) {
          if (!pools[key] && other[key]) {
            pools[key] = other[key];
            board.matched = true;
          }
        }
      }
      const item = rank(board,members,b.date,pools);
      return item.count ? item : {board,error:'缺少同日行情'};
    }));
    limited.throwIfAborted();
    if (!items.some(i=>i.count)) throw Error('题材报价不可用');
    return items;
  }

  async function session(signal) {
    try {
      const [q] = await publicTencentQuotes(['1.000001'],signal);
      if (q?.at > 0) return stockClock(q.at).slice(0,10);
    } catch { signal.throwIfAborted(); }
    try {
      const days = await publicSinaHistory('1.000001',8,signal);
      const date = days.at(-1)?.day;
      if (/^\d{4}-\d\d-\d\d$/.test(date)) return date;
    } catch { signal.throwIfAborted(); }
  }

  // Only limit-pool constituents are known at the last fallback level.
  // A whole-industry return or a large-cap representative cannot be inferred.
  function pooled(date,pools) {
    const groups = new Map();
    for (const r of [...(pools.failed||[]), ...(pools.up||[])]) {
      if (!/^\d{6}$/.test(r.c) || !r.n || !(r.p>0) || !Number.isFinite(r.zdp)) continue;
      const name = r.hybk || '未分类';
      if (!groups.has(name)) groups.set(name,new Map());
      groups.get(name).set(r.c,{code:r.c,symbol:publicTicker(r.m+'.'+r.c),name:r.n,date,
        price:r.p/1000,change:r.zdp,amount:r.amount,time:''});
    }
    return [...groups].map(([name,m])=>{
      const row = rank({id:name,name,feed:'em'},[...m.values()],date,pools);
      row.change = null;
      row.core = null;
      if (!row.up?.length) row.lead = null;
      return row;
    }).filter(r=>r.count);
  }

  async function backup(signal,progress) {
    progress('正在切换至新浪概念和东方财富股池…');
    const poolsFor = poolReader();
    let [raw,date] = await Promise.all([readLeaderConcepts(signal).catch(()=>[]),session(signal)]);
    signal.throwIfAborted();
    // With neither index feed, only accept a pool that confirms its exact date.
    if (!date && !raw.length) {
      const day = new Date(stockClock());
      while ([0,6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate()-1);
      date = day.toISOString().slice(0,10);
    }
    const pools = date ? await poolsFor(date) : {};
    signal.throwIfAborted();
    const candidates = leaderCandidates(raw,pools.up);
    const rows = [];
    let cursor = 0;
    async function worker() {
      while (cursor < candidates.length) {
        signal.throwIfAborted();
        const board = candidates[cursor++];
        rows.push(await full(board,signal,poolsFor,date));
        if (!signal.aborted) progress('正在核对备用概念成分与同日股池 · '+rows.length+' / '+candidates.length);
      }
    }
    await Promise.all(Array.from({length:4},worker));
    if (rows.some(r=>r.count)) return rows;
    if (date) {
      const items = pooled(date,pools);
      if (items.length) return items;
    }
    throw Error('题材与备用行情均未取得');
  }

  async function themes(signal,manual,progress=()=>{}) {
    let rows;
    if (manual || Date.now() >= retryAfter) {
      try {
        rows = await primary(signal);
        retryAfter = 0;
      } catch {
        signal.throwIfAborted();
        retryAfter = Date.now()+90000;
      }
    }
    if (!rows) rows = await backup(signal,progress);
    signal.throwIfAborted();
    return rows.sort((a,b)=>Number(!!a.error)-Number(!!b.error) ||
      (b.up?.length ?? -1)-(a.up?.length ?? -1) ||
      (b.change ?? -Infinity)-(a.change ?? -Infinity) || a.board.name.localeCompare(b.board.name,'zh'));
  }
  return {themes, full, poolReader};
}

if (typeof module !== 'undefined') module.exports = {leaderSnapshots,leaderCandidates,createLeaderFeeds};
