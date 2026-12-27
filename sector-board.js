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
    const quotes = new Map(traded.map(row => [row.code,row]));
    const byCode = {};
    const matchPool = pool => pool?.filter(row => quotes.has(row.c))
      .sort((a, b) => b.lbc - a.lbc || a.fbt - b.fbt || a.c.localeCompare(b.c));
    const up = matchPool(pools.up), failed = matchPool(pools.failed);
    for (const r of [...(up||[]),...(failed||[])]) {
      const {code,symbol,name} = quotes.get(r.c);
      byCode[r.c] = {code,symbol,name};
    }
    const gain = [...traded].sort((a, b) => b.change - a.change || b.amount - a.amount)[0];
    const lead = up?.length ? quotes.get(up[0].c) : gain?.change > 0 ? gain : null;
    const large = traded.filter(row => row.floatCap > 0).sort((a, b) => b.floatCap - a.floatCap);
    const core = large.slice(0, Math.ceil(large.length / 4)).sort((a, b) => b.amount - a.amount)[0];
    const compact = pool => pool?.map(({c,lbc,fbt})=>({c,lbc,fbt}));
    return { board, date, change, time: times.at(-1), count: traded.length, up:compact(up), failed:compact(failed), lead, core, byCode };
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
    if (item.board.feed === 'em' && !lead) return '<span class="leaders-none">缺少全板块成分</span>';
    if (item.board.feed === 'em' && !item.lead) return dash;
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
    const entries = pool.filter(test).map(row => stockLine(item.byCode[row.c],
      '<span class="leaders-none">' + esc(timeOf(row.fbt)) + '</span>'));
    if (!entries.length) return dash;
    return entries.slice(0, 4).join('') + (entries.length > 4 ? '<details><summary>其余 ' + (entries.length - 4) +
      ' 只</summary>' + entries.slice(4).join('') + '</details>' : '');
  }

  const scores=sectorStrength.create(async(symbol,signal)=>{
    try {
      const quote=await publicTencentHistory(symbol,12,false,AbortSignal.any([signal,AbortSignal.timeout(3000)]));
      return quote.rows;
    } catch {
      signal.throwIfAborted();
      const days=await publicSinaHistory(symbol,12,signal);
      return days.map(r=>[r.day,r.open,r.close,r.high,r.low,r.volume]);
    }
  },stockClock,()=>localStorage);
  const byStrength=()=>el('Sort').value==='score';
  let displayed=[];
  el('Explain').onclick=()=>{
    const rules=el('Rules');
    rules.hidden=!rules.hidden;
    el('Explain').setAttribute('aria-expanded',String(!rules.hidden));
    el('Explain').textContent=rules.hidden?'评分规则':'收起规则';
  };
  function strengthCell(item) {
    const s=item.strength;
    if (!s || s.score==null) return '<small>'+esc(s?.reason || (item.cached?'旧缓存无评分':'行情不足，暂不评分'))+'</small>';
    const score=Number(s.score), stars=Number(s.stars);
    const word=item.cached?'缓存':s.available<100?'暂评':'综合';
    const level=score>=75?'hot':score>=45?'mid':'low';
    const label=word+' · '+s.available+' 分可用'+(s.intraday?' · 盘中':'')+(s.complete?'':' · 待积累');
    const parts=s.parts.map(p=>{
      const value=p.points==null?'—':p.points;
      return '<div class="ls-part"><div>'+esc(p.label)+'<b>'+esc(value)+' / '+esc(p.available||p.weight)+'</b></div>'+
        '<small>'+esc(p.text)+'</small></div>';
    }).join('');
    const days=[...s.prior,{date:item.date,value:s.base}].map(p=>
      '<div><b>'+esc(p.value??'—')+'</b><i style="height:'+Math.max(1,Number(p.value)*.35)+'px"></i><small>'+esc(p.date.slice(5))+'</small></div>').join('');
    return '<div class="ls-score" data-level="'+level+'"><div class="ls-line"><strong>'+score+'</strong>'+
      '<span class="ls-stage">'+esc(s.stage)+'</span><span class="ls-stars" aria-label="关注 '+stars+' 星">'+
      '★'.repeat(stars)+'<span>'+'☆'.repeat(5-stars)+'</span></span></div>'+
      '<div class="ls-meter"><i style="width:'+score+'%"></i></div><small>'+esc(label)+'</small>'+
      '<details><summary>评分明细</summary><p>'+esc(s.why)+'</p>'+
      '<div class="ls-tape">'+days+'</div><small>单日强度 · 不含连续项，横线表示缺记录</small>'+parts+
      '<div class="ls-sum">'+esc(s.raw)+' / '+esc(s.available)+' × 100 ≈ '+score+' 分</div></details></div>';
  }

  function matrix(items) {
    const heights = [...new Set(items.flatMap(item => (item.up || []).map(row => row.lbc).filter(n => n > 1)))].sort((a, b) => b - a);
    const target = el('Matrix');
    const expanded = new Set([...target.querySelectorAll('details[open]')].map(d => d.closest('td').dataset.key));
    const tr = (title, css, cell) => '<tr class="' + css + '"><th scope="row">' + title +
      '</th>' + items.map(item => '<td data-key="' + esc(item.board.feed + '/' + item.board.id + '/' + title) + '">' + cell(item) + '</td>').join('') + '</tr>';
    const heading = item => {
      const board = item.board;
      const title = kind === 'theme' && item.position && !item.cached ? '第 ' + item.position + ' 名 · ' + board.name : board.name;
      const gain = '<span class="' + tone(item.change) + '">' + pct(item.change) + '</span>';
      const pooled = board.feed === 'em';
      const metrics = kind === 'theme' ? '<small>涨停 ' + (item.up?.length ?? '—') + ' 家' +
        (pooled ? ' · 仅股池' : ' · 板块涨幅 ' + gain) + '</small>' : gain;
      const cached = item.cached ? '<small class="leaders-stale">缓存 · ' + esc(stamp(item.saved)) + '</small>' : '';
      return '<th scope="col"><strong>' + esc(title) + '</strong>' + metrics + cached + '<small>' +
        (item.error ? esc(item.error) : (board.level ? '申万' + (board.level === 1 ? '一级' : '二级') + ' · ' : '') +
        (pooled ? '入池 ' : '有效成分股 ') + Number(item.count) + ' 只 · ' + esc(item.date.slice(5)) +
        (item.time ? ' ' + esc(item.time) : '')) + '</small></th>';
    };
    target.innerHTML = '<table class="leaders-table" style="min-width:' + (76 + items.length * 205) + 'px"><thead><tr><th scope="col">板块</th>' +
      items.map(heading).join('') + '</tr></thead><tbody>' +
      tr('强度', 'ls-row', strengthCell) +
      (items.some(i=>i.board.feed === 'xgb') ? tr('催化', '', i => esc(i.board.description || '—')) : '') +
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
    displayed=[];
    el('Scope').textContent=text;
  }

  const feeds = createLeaderFeeds({sectorQuotes,topicPool,rank,themePools});
  const resonance=createSectorResonance({sectorQuotes,feeds,scores,rank,stockButton,esc,fetchStockHistory,stockClock});
  const cache = leaderSnapshots();
  const stamp = at => stockClock(at).slice(0,19).replace('T',' ');
  let offline = false;
  function notice(text,stale=false) {
    const box=el('Notice');
    box.textContent=text;
    box.hidden=!text;
    box.dataset.stale=String(stale);
  }
  function visibleRows() {
    const term=el('Search').value.trim().toLowerCase();
    const list=kind==='theme' ? sectorStrength.order(catalog,byStrength()) : catalog;
    const matches=list.filter(({board:b})=>b.name.toLowerCase().includes(term) || String(b.id).toLowerCase().includes(term));
    const pages=Math.ceil(matches.length/size);
    page=Math.max(0,Math.min(page,pages-1));
    el('Page').textContent=matches.length+' 个板块'+(pages?' · '+(page+1)+' / '+pages+' 页':'');
    el('Prev').disabled=page===0;
    el('Next').disabled=page+1>=pages;
    return matches.slice(page*size,(page+1)*size);
  }
  function describe(rows,loading=false) {
    const feed=catalog[0]?.board.feed;
    const dates=[...new Set(rows.map(i=>i.date).filter(Boolean))].sort();
    const warnings=[];
    const prices=[...new Set(rows.flatMap(i=>i.board.source?.split('、') || []))].join('、');
    const source=({xgb:rows.some(i=>i.board.matched)?'选股宝 · 东方财富股池':'选股宝 · 按异动原因',em:'东方财富 · 行业股池'})[feed] ||
      [feed==='cn'?'新浪概念':'新浪板块', prices && prices+'行情','东方财富股池'].filter(Boolean).join(' · ');
    if (rows.some(i=>i.count && !i.up)) warnings.push('涨停池未取得');
    if (rows.some(i=>i.count && !i.failed)) warnings.push('炸板池未取得');
    const partial=(kind==='theme'?catalog:rows).filter(i=>i.error).length;
    if (partial) warnings.push(partial+' 个板块未取得行情');
    const notes=[];
    const stale=(kind==='theme'?catalog:rows).some(i=>i.cached);
    if (offline || loading) notes.push((loading?'正在更新，先显示':'在线行情未取得，显示')+'本机缓存，仅含已保存板块。');
    else if (stale) notes.push('部分列使用历史缓存，不参与当前排名。');
    if (rows.some(i=>i.board.matched)) notes.push('选股宝股池不全，缺项按题材成分匹配同日东方财富股池，炸板时间取首封时间。');
    if (feed==='cn') notes.push((offline || loading?'':'选股宝暂不可用。')+'备用概念按成分股匹配同日股池，排名仅限候选范围，概念归属不代表涨停原因。');
    if (feed==='em') notes.push('仅显示涨停与炸板股池的行业分组，缺少完整成分，暂不计算中军和板块涨幅。');
    notice(notes.join(' '),stale || offline || loading);
    el('Status').textContent=[source,dates.length?'行情日 '+dates.join(' / '):'',loading?'更新中…':offline?'历史缓存':
      stockMarketOpen()?'盘中每 15 秒检查':'休市时暂停轮询',...warnings].filter(Boolean).join(' · ');
    if (rows.length) {
      displayed=rows;
      const set=kind==='theme'?catalog:rows;
      const valid=set.filter(i=>!i.cached && i.strength?.score!=null);
      const area=kind==='theme'?'候选范围':'仅本页比较';
      el('Scope').textContent=offline?'历史快照 · 不参与新排名':area+' · '+valid.length+' / '+set.length+' 个可评'+
        (valid.some(i=>i.strength.available<100)?' · 暂评按可用项折算':'')+' · 星级仅供复盘';
      matrix(kind==='theme' || !byStrength()?rows:sectorStrength.order(rows,true));
    }
    else message(offline?'缓存中没有匹配的板块，请联网刷新。':'没有匹配的板块，请更换搜索词。');
  }
  function recover(items,previous) {
    return items.map(item=>{
      const old = previous.find(r=>cache.id(r)===cache.id(item) && r.board.name===item.board.name);
      if (old && (item.error || old.date > item.date)) return old;
      return item;
    });
  }
  async function refresh(reloadList=true, manual=false) {
    if (!active) return;
    request?.abort();
    const controller=new AbortController();
    request=controller;
    const {signal}=controller;
    const previous=cache.read(kind);
    const fetchList=reloadList || !catalog.length;
    el('Refresh').disabled=true;
    el('Sort').disabled=true;
    el('Status').textContent='正在更新'+(kind==='theme'?'今日题材':'板块行情')+'…';
    if (fetchList && !catalog.length && previous.length) {
      catalog=previous;
      offline=true;
      describe(visibleRows(),true);
    } else if (!catalog.length || (!fetchList && !offline && kind!=='theme')) {
      notice('');
      message('正在读取行情…');
    }
    try {
      if (fetchList) {
        if (kind==='theme') {
          const items=await feeds.themes(signal,manual,text=>{
            if (!signal.aborted) el('Status').textContent=text;
          });
          signal.throwIfAborted();
          const next=recover(items,previous);
          el('Status').textContent='正在核对中军量能与交易日…';
          await scores.enrich(next,signal);
          signal.throwIfAborted();
          catalog=next;
          cache.save(kind,catalog);
        } else {
          const boards=await sectorQuotes.list(kind,signal);
          signal.throwIfAborted();
          if (!boards.length) throw Error('未取得板块目录');
          catalog=boards.map(b=>({board:{...b,feed:kind}}));
        }
        offline=false;
      }
      let rows=visibleRows();
      if (!offline && kind!=='theme' && rows.length) {
        const poolsFor=feeds.poolReader();
        const items=await Promise.all(rows.map(({board})=>feeds.full(board,signal,poolsFor)));
        signal.throwIfAborted();
        rows=recover(items,previous);
        await scores.enrich(rows,signal);
        signal.throwIfAborted();
        cache.save(kind,rows);
      }
      describe(rows);
    } catch (error) {
      if (signal.aborted) return;
      console.warn('板块行情读取失败',error);
      catalog=previous;
      offline=true;
      const rows=visibleRows();
      if (catalog.length) describe(rows);
      else {
        notice('');
        el('Status').textContent='暂无可用缓存 · 可刷新重试';
        message(kind==='theme'?'题材与备用行情均未取得，请切换至概念或行业板块，或稍后刷新。':'暂时无法读取板块行情，请稍后刷新。');
      }
    } finally {
      if (!signal.aborted) {
        if (fetchList) lastRead=Date.now();
        request=null;
        el('Refresh').disabled=false;
        el('Sort').disabled=false;
      }
    }
  }

  const redraw=()=>{
    if (request && (kind==='theme' || offline)) {
      if (catalog.length) describe(visibleRows(),offline);
      return;
    }
    refresh(false);
  };
  for (const tab of tabs) tab.addEventListener('click',()=>{
    if (kind===tab.dataset.leadersKind) return;
    clearTimeout(searchTimer);
    kind=tab.dataset.leadersKind;
    el('Sort').options[0].textContent=kind==='theme'?'强度优先':'本页强度优先';
    el('Sort').options[1].textContent=kind==='theme'?'涨停家数优先':'目录顺序';
    tabs.forEach(button=>button.setAttribute('aria-pressed',button===tab));
    page=0;
    catalog=[];
    el('Search').value='';
    refresh();
  });
  el('Sort').onchange=()=>{
    if (!displayed.length) return;
    if (kind==='theme') page=0;
    describe(kind==='theme'?visibleRows():displayed);
    el('Matrix').scrollLeft=0;
  };
  el('Prev').addEventListener('click',()=>{page--; redraw();});
  el('Next').addEventListener('click',()=>{page++; redraw();});
  el('Search').addEventListener('input',()=>{
    page=0;
    clearTimeout(searchTimer);
    searchTimer=setTimeout(redraw,200);
  });
  el('Refresh').addEventListener('click',()=>refresh(true,true));
  function tick() {
    if (!active || document.hidden || request || Date.now()-lastRead<15000) return;
    if (stockMarketOpen() || stockRefreshDue(lastRead)) refresh();
  }
  let timer;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
  return {
    open() {
      if (active) return;
      active=true;
      resonance.open();
      timer=setInterval(tick,1000);
      refresh();
    },
    leave() {
      active=false;
      resonance.leave();
      clearInterval(timer);
      clearTimeout(searchTimer);
      request?.abort();
      request=null;
    }
  };
}
