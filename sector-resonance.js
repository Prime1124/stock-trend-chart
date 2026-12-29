'use strict';

const resonanceRules = (() => {
  const layers = [
    ['R8','基础池','120日 15–25% · 60日 25–35%'],
    ['R3','强共振','120日 15–20% · 60日 25–35%'],
    ['R1','分支一','R3 中的 60日 25–30%'],
    ['R2','分支二','R3 中的 60日 30–35%'],
    ['120Q2','独立对照','120日 15–20% · 不限 60日']
  ];
  const label = id => id === '120Q2' ? '120日 Q2' : id;
  const inside = (p,lo,hi) => Number.isFinite(p) && p>lo+1e-8 && p<=hi+1e-8;
  function tags(p60,p120) {
    const base=inside(p120,15,25) && inside(p60,25,35);
    const ref=inside(p120,15,20);
    return [...(base?['R8']:[]), ...(base&&ref?['R3',inside(p60,25,30)?'R1':'R2']:[]), ...(ref?['120Q2']:[])];
  }
  function history(samples) {
    return samples.map(([date,buy,code,name,industry,score,change,volume,p60,p120,price,r1,r3,r5,extreme])=>({
      date,buy,code,name,boards:[{name:industry,score}],change,volume,p60,p120,price,
      returns:[r1,r3,r5],extreme,tags:tags(p60,p120)
    }));
  }
  function stats(rows,id,period) {
    const hit=rows.filter(r=>r.tags.includes(id) &&
      (period!=='recent'||r.buy>='2025-01-01') && (period!=='strict'||!r.extreme));
    const days=new Map();
    for (const r of hit) {
      if (!days.has(r.buy)) days.set(r.buy,[]);
      days.get(r.buy).push(r);
    }
    const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
    return {count:hit.length,days:days.size,values:[0,1,2].map(i=>({
      win:100*mean(hit.map(r=>Number(r.returns[i]>1e-8))),
      avg:mean(hit.map(r=>r.returns[i])),
      daily:mean([...days.values()].map(day=>mean(day.map(r=>r.returns[i]))))
    }))};
  }
  function validate(bars,n) {
    return bars.length>=n && bars.every((b,i)=>/^\d{4}-\d\d-\d\d$/.test(b.date) &&
      (!i||bars[i-1].date<b.date) && Number.isFinite(b.close) && b.close>0);
  }
  function market(bars) {
    const a=bars.slice(-20);
    if (!validate(a,20)) throw Error('上证指数日线不足或日期异常');
    const average=n=>a.slice(-n).reduce((s,b)=>s+b.close,0)/n;
    const {date,close}=a.at(-1),ma5=average(5),ma20=average(20);
    const rising=close>a.at(-6).close;
    return {date,close,ma5,ma20,rising,pass:close>ma20 && rising};
  }
  function measure(bars,date) {
    if (bars.at(-1)?.date!==date) throw Error('日线日期与行情不符');
    const a=bars.filter(b=>b.vol>0).slice(-120);
    if (a.length<120) return null;
    if (!validate(a,120) || a.at(-1).date!==date || a.some(b=>!Number.isFinite(b.vol)||
        !Number.isFinite(b.high)||!Number.isFinite(b.low)||b.high<b.close||b.low>b.close))
      throw Error('日线字段异常');
    const last=a.at(-1);
    const volume=last.vol*5/a.slice(-6,-1).reduce((s,b)=>s+b.vol,0);
    function position(n) {
      const w=a.slice(-n),lo=Math.min(...w.map(b=>b.low)),hi=Math.max(...w.map(b=>b.high));
      return hi>lo?100*(last.close-lo)/(hi-lo):null;
    }
    const p60=position(60),p120=position(120),ids=tags(p60,p120);
    return {date,p60,p120,volume,tags:ids};
  }
  function analyze(bars,date) {
    const q=measure(bars,date);
    return q && q.volume>=1.2 && q.volume<=2 && q.tags.length?q:null;
  }
  function collect(rows,date,{min=75,max=101,ceiling=3,counts}={}) {
    const stocks=new Map();
    for (const row of rows) {
      const s=row.strength;
      if (row.error || row.cached || row.date!==date || !row.lead || !row.up?.length ||
          !row.failed || !s?.ratio || ![90,100].includes(s.available) || !(s.score>=min && s.score<max)) continue;
      if (counts) counts.boards++;
      const preview=s.intraday?'盘中':s.available<100?'暂评':'';
      for (const q of row.members) {
        counts?.members.add(q.code);
        if (q.date!==date || !(q.amount>0 && q.price>0) || !Number.isFinite(q.change) ||
            !/^(sh6|sz[03])\d{5}$/.test(q.symbol) || !q.name || /ST|退/i.test(q.name) || q.code===row.lead.code) continue;
        counts?.usable.add(q.code);
        if (q.change>=ceiling) continue;
        if (!stocks.has(q.code)) stocks.set(q.code,{...q,boards:[]});
        const item=stocks.get(q.code);
        item.boards.push({id:row.board.id,name:row.board.name,score:s.score,preview});
      }
    }
    for (const item of stocks.values()) {
      item.boards.sort((a,b)=>Number(!!a.preview)-Number(!!b.preview)||b.score-a.score);
      item.preview=item.boards[0].preview;
    }
    return [...stocks.values()];
  }
  // Apply the market gate after the stock rules. Incomplete scores and
  // intraday rows must never appear as confirmed closes in either group.
  function classify(rows,pass) {
    const formal=[],watch=[],pending=[];
    for (const row of rows) {
      if (row.preview) pending.push(row);
      else if (pass===true) formal.push(row);
      else if (pass===false) watch.push(row);
    }
    return {formal,watch,pending};
  }
  // Each horizon stores [valid fills, win %, mean %, worst loss %].
  // Fixed S7 one-session backtest, 2022-01-04 through 2026-09-30.
  const s7Models = {
    F: {label:'S7-F × R8',focus:3,desc:'两日均 ≥75 分，次日评分上升',
      all: {days:17,rate:8.42,results:[[34,61.76,2.04,-7.23],[34,73.53,4.36,-12.72],[33,69.7,11.21,-14.79]]},
      strict: {days:16,rate:7.4,results:[[27,51.85,1.41,-7.23],[27,66.67,1.59,-12.72],[26,61.54,1.19,-14.79]]},
      recent: {days:4,rate:10.28,results:[[11,63.64,2.42,-3.1],[11,72.73,2.91,-3.46],[10,70.0,2.41,-4.89]]},
    },
    B: {label:'S7-B × R1',focus:5,desc:'连续两日 ≥75 分',
      all: {days:15,rate:23.58,results:[[29,51.72,1.41,-6.64],[29,58.62,1.76,-7.35],[29,68.97,3.48,-7.34]]},
      strict: {days:14,rate:24.35,results:[[28,50.0,1.37,-6.64],[28,57.14,1.46,-7.35],[28,67.86,1.78,-7.34]]},
      recent: {days:3,rate:21.88,results:[[7,85.71,2.61,-0.25],[7,85.71,1.35,-0.63],[7,100.0,4.53,0]]},
    },
  };
  // Match a complete T close to T+1 by industry AND membership. T's price
  // and volume are frozen. A stock need not pass the E screen again on T+1.
  function confirmS7(hits,rows,prev,now) {
    if (prev?.pass!==false || now?.pass!==false || prev.date>=now.date) return [];
    const eligible=new Map();
    for (const row of rows) {
      const s=row.strength;
      if (row.date!==now.date || row.error || row.cached || s?.intraday || !s?.complete ||
          s.available!==100 || !s.ratio || !(s.score>=75)) continue;
      eligible.set(row.board.id,{score:s.score,codes:new Set(row.members.map(q=>q.code))});
    }
    const result=[];
    for (const stock of hits) {
      if (stock.date!==prev.date || stock.preview || !stock.tags.includes('R8')) continue;
      const matches=[];
      for (const b of stock.boards) {
        const today=eligible.get(b.id);
        if (b.preview || !(b.score>=75) || !today?.codes.has(stock.code)) continue;
        const models=[];
        if (today.score>b.score) models.push('F');
        if (stock.tags.includes('R1')) models.push('B');
        if (models.length) matches.push({name:b.name,from:b.score,to:today.score,models});
      }
      if (matches.length) result.push({name:stock.name,code:stock.code,matches});
    }
    return result;
  }
  return {s7Models,confirmS7,layers,label,tags,history,stats,market,measure,analyze,collect,classify};
})();
if (typeof module!=='undefined') module.exports=resonanceRules;

function createSectorResonance({sectorQuotes,feeds,scores,rank,stockButton,esc,fetchStockHistory,stockClock}) {
  const rule=resonanceRules, el=id=>document.getElementById('rx'+id);
  const history=rule.history(sectorSamples);
  const ids=rule.layers.map(l=>l[0]);
  const percent=n=>(n>0?'+':'')+n.toFixed(2)+'%';
  const pos=n=>n==null?'—':n.toFixed(2)+'%';
  const badge=id=>'<span class="rx-badge rx-'+id+'">'+rule.label(id)+'</span>';
  const income=n=>'<b class="'+(n>=0?'rx-up':'rx-down')+'">'+percent(n)+'</b>';
  const nameToId=code=>(code.startsWith('6')?'1.':'0.')+code;
  const panel=el('Panel'),status=el('Status'),progress=el('Progress');
  const stamp=()=>stockClock().slice(11,19);
  let replay=false,filter='',live=[],job=null,active=false,ready=false;
  let checkedAt=0,liveStatus='',marketPass=null;
  const radar=sectorRadar.create({el,esc,stockButton,nameToId,income});
  const portfolio=typeof createSectorPortfolio==='function' ? createSectorPortfolio({esc,stockButton,nameToId}) : null;
  let s7=null;
  function s7Table() {
    const period=el('S7Period').value;
    el('S7Stats').innerHTML=Object.values(rule.s7Models).map(model=>{
      const data=model[period];
      return '<div class="rx-model"><div class="rx-head"><strong>'+model.label+
        '</strong><small>重点看 '+model.focus+' 天</small></div><small>'+model.desc+
        '</small><br><small>历史成交率 '+pos(data.rate)+' · '+data.days+' 个买入日</small>'+
        '<table aria-label="'+model.label+' 历史回测"><thead><tr><th>买入后</th><th>笔数</th><th>上涨概率</th><th>平均收益</th><th>最大亏损</th></tr></thead><tbody>'+
        data.results.map(([n,win,avg,loss],i)=>{
          const day=[1,3,5][i];
          return '<tr class="'+(day===model.focus?'rx-focus':'')+'"><th scope="row">'+day+' 天</th><td>'+n+
            '</td><td>'+pos(win)+'</td><td>'+income(avg)+'</td><td class="rx-loss">'+pos(loss)+'</td></tr>';
        }).join('')+'</tbody></table></div>';
    }).join('');
  }
  function showS7() {
    el('S7').hidden=replay;
    el('S7Status').textContent=s7?.message || '等待行情核对 · 下方为历史回测';
    el('S7List').innerHTML=(s7?.hits||[]).map(stock=>
      '<article>'+stockButton(nameToId(stock.code),stock.name)+' <small>'+esc(stock.code)+'</small>'+
      stock.matches.map(b=>'<div>'+esc(b.name)+'　'+Number(b.from)+' → '+Number(b.to)+' 分　'+
        b.models.map(k=>'<span class="rx-badge">'+esc(rule.s7Models[k].label)+'</span>').join('')+'</div>').join('')+'</article>').join('');
  }
  function resume() {
    if (!active || !panel.open || replay || job) return;
    if (!ready || Date.now()-checkedAt>300000 || stockClock(checkedAt).slice(0,10)!==stockClock().slice(0,10)) return run();
    status.textContent=liveStatus;
    render();
  }
  function table() {
    const html=rule.layers.map(([key,name,desc])=>{
      const s=rule.stats(history,key,el('Period').value);
      return '<tr><th scope="row">'+badge(key)+' '+name+'<small>'+desc+'</small></th>'+
        '<td>'+s.count+' 笔<small>'+s.days+' 天</small></td>'+
        s.values.map(v=>'<td>'+pos(v.win)+'<span> / </span>'+income(v[el('Weight').value])+'</td>').join('')+'</tr>';
    });
    el('Stats').innerHTML='<table><thead><tr><th>模型与位置</th><th>样本</th>'+
      [1,3,5].map(n=>'<th>买入后 '+n+' 天</th>').join('')+'</tr></thead><tbody>'+html.join('')+'</tbody></table>';
  }
  function render() {
    showS7();
    const rows=replay?history.filter(h=>h.date===el('Date').value):live;
    el('Picks').hidden=!rows.length;
    if (replay) status.textContent='历史样本 · '+el('Date').value+' 收盘信号 · '+rows[0].buy+' 模拟开盘买入 · 共 '+rows.length+' 只，标签可重叠';
    if (!rows.length) {
      el('Filter').replaceChildren();
      el('List').replaceChildren();
      return;
    }
    const matches=id=>rows.filter(r=>!id||r.tags.includes(id));
    el('Filter').innerHTML=['',...ids].map(id=>'<button type="button" data-rx="'+id+'" aria-pressed="'+(id===filter)+'">'+
      (id?rule.label(id):'全部')+' · '+matches(id).length+'</button>').join('');
    const selected=matches(filter);
    function card(r) {
      const boards=r.boards.map(b=>esc(b.name)+' '+b.score+' 分'+(b.preview?'（'+b.preview+'）':'')).join(' · ');
      const waiting=!replay && marketPass===false && !r.preview && r.tags.includes('R8');
      return '<article><div class="rx-head"><div>'+stockButton(nameToId(r.code),r.name)+' <small>'+r.code+'</small></div><div>'+
        r.tags.map(badge).join('')+'</div></div><div>'+boards+'</div><div>60日 '+pos(r.p60)+'　120日 '+pos(r.p120)+
        '　量能 '+r.volume.toFixed(2)+' 倍　涨幅 '+income(r.change)+'</div>'+
        (waiting?'<div class="rx-entry">下一交易日待确认 · S7-F × R8'+(r.tags.includes('R1')?' / S7-B × R1':'')+'</div>':'')+
        (replay?'<div class="rx-entry">模拟买入 '+r.price.toFixed(2)+' 元　'+r.returns.map((v,i)=>[1,3,5][i]+'天 '+income(v)).join('　')+'</div>':'')+'</article>';
    }
    function group(list,title,watch=false) {
      if (!list.length) return '';
      const html=(title?'<strong class="rx-group">'+title+' · '+list.length+' 只</strong>':'')+
        '<div class="rx-grid">'+list.map(card).join('')+'</div>';
      return watch?'<section class="rx-watch" aria-label="E9 观察名单">'+html+'</section>':html;
    }
    const {formal,watch,pending}=rule.classify(selected,marketPass);
    el('List').innerHTML=!selected.length?'该层暂无匹配股票。':replay?group(selected):
      group(formal,'收盘命中')+group(watch,'本次收盘入选 · E9 观察名单',true)+
      group(pending,marketPass?'观察名单 · 盘中或暂评，未计入收盘命中':'盘中或暂评 · E9 未通过，待收盘及评分确认');
    el('List').scrollTop=0;
  }
  function busy(running) {
    el('Stop').hidden=!running;
    el('Scan').disabled=running;
    progress.hidden=!running;
  }
  function stop() {
    if (!job) return;
    ready=false;
    portfolio?.notice('已停止更新，保留上次日结。');
    job.abort();
    job=null;
    busy(false);
    el('TrackProgress').textContent='已停止';
    el('S7Status').textContent='本次确认已停止，下方为历史回测。';
    status.textContent='已停止。请重新扫描以获取完整结果。';
  }
  function note(msg,n,total) {
    status.textContent=msg;
    if (total) {progress.max=total; progress.value=n;}
    else progress.removeAttribute('value');
  }
  async function batch(items,signal,work,stage) {
    let next=0,done=0;
    const report=()=>note(stage+' · '+done+' / '+items.length,done,items.length);
    report();
    await Promise.all(Array.from({length:Math.min(items.length,6)},async()=>{
      while (next<items.length) {
        signal.throwIfAborted();
        await work(items[next++]);
        signal.throwIfAborted();
        done++;report();
      }
    }));
  }
  function showPrior(rows,calendar,warning) {
    const dates=calendar.slice(-3,-1);
    const entries=rows.map(r=>({name:r.board.name,s:r.strength,points:dates.map(d=>scores.point(r,d))}))
      .sort((a,b)=>(b.s?.score??-1)-(a.s?.score??-1));
    const complete=entries.filter(e=>e.points.every(Boolean)).length;
    const count=entries.flatMap(e=>e.points).filter(p=>p?.rebuilt).length;
    el('PriorTitle').textContent='前两日单日强度 · '+dates.map(d=>d.slice(5)).join(' / ')+' · '+complete+' / '+rows.length+' 个行业齐全';
    el('PriorNote').textContent=(warning?warning+'。':'')+(count?
      '带 * 的分数由历史日线和当日股池补算。按当前成分及流通股本估算，可能与当时记录有差异。':'优先使用本机收盘记录。')+' 缺失显示为 —，不跨日替代。';
    el('PriorList').innerHTML='<table><thead><tr><th>申万行业</th>'+dates.map(d=>'<th>'+d.slice(5)+'</th>').join('')+
      '<th>本次综合</th></tr></thead><tbody>'+entries.map(e=>'<tr><th>'+esc(e.name)+'</th>'+
      e.points.map(p=>'<td>'+(p?p.value+(p.rebuilt?' *':''):'—')+'</td>').join('')+
      '<td>'+(e.s?.score==null?'—':e.s.score+(e.s.available<100?' 暂评':e.s.intraday?' 盘中':''))+'</td></tr>').join('')+'</tbody></table>';
    el('Prior').hidden=false;
  }
  // Keep the previous close across today's rescan. Never substitute stale sessions.
  const snapshotKey='leaders.resonance.close.v3';
  function priorHits(key,date) {
    try {
      for (const suffix of ['', '.prev']) {
        const data=JSON.parse(localStorage.getItem(snapshotKey+suffix));
        if (data?.key===key && data.hits.every(q=>q.date===date && /^\d{6}$/.test(q.code) &&
            q.tags.every(id=>ids.includes(id)) && q.boards.every(b=>Number.isInteger(b.score) && !b.preview)))
          return data.hits;
      }
    } catch {}
    return null;
  }
  function restore(key,calendar) {
    try {
      const data=JSON.parse(localStorage.getItem(snapshotKey));
      if (!data?.radar || !data.s7?.complete || data.key!==key || !Array.isArray(data.rows) || !data.rows.length ||
          !data.rows.every(row=>Number.isInteger(row.strength?.score) &&
            calendar.slice(-3,-1).every(d=>scores.point(row,d))) ||
          !data.hits.every(q=>/^\d{6}$/.test(q.code) && q.date===calendar.at(-1) &&
            q.tags.every(id=>ids.includes(id)) && q.boards.every(b=>Number.isInteger(b.score) && !b.preview))) return false;
      live=data.hits; s7=data.s7; radar.display(data.radar);
      showPrior(data.rows,calendar,'');
      render();
      note('已核对交易日 · 收盘缓存 · '+data.message);
      return true;
    } catch {
      live=[]; s7=null;
      return false;
    }
  }
  function storeClose(key,rows) {
    try {
      const compact=rows.map(({board,strength})=>({board,strength:{score:strength.score,available:strength.available}}));
      const last=localStorage.getItem(snapshotKey);
      if (last && JSON.parse(last).key!==key) localStorage.setItem(snapshotKey+'.prev',last);
      localStorage.setItem(snapshotKey,JSON.stringify({key,rows:compact,hits:live,s7,radar:radar.snapshot(),message:status.textContent}));
    } catch {} // Storage may be disabled. A fresh scan still works.
  }
  async function run(force=false) {
    if (!active || replay || !panel.open || job) return;
    job=new AbortController();
    const {signal}=job;
    portfolio?.notice('正在同步行情，以下为上次日结。');
    radar.reset();
    ready=false; marketPass=null; live=[]; s7=null; filter=''; render(); busy(true);
    el('Market').textContent='';
    el('Prior').hidden=true;
    note('正在核对上证指数及交易日…');
    try {
      const {bars}=await fetchStockHistory('1.000001','0',40,signal);
      signal.throwIfAborted();
      const m=rule.market(bars);
      const now=stockClock();
      if (m.date>now.slice(0,10)) throw Error('指数日期异常');
      const ongoing=m.date===now.slice(0,10)&&now.slice(11,16)<'15:00';
      marketPass=m.pass;
      const blocked=[m.close<=m.ma20?'上证未站上 MA20':'',!m.rising?'MA5 未上行':''].filter(Boolean).join('、');
      el('Market').innerHTML='<strong class="'+(m.pass?'rx-pass':'rx-wait')+'">E9 '+(m.pass?'通过':'未通过')+'</strong>'+
        '<span>'+m.date+(ongoing?' 盘中':'')+'</span><span>上证 '+m.close.toFixed(2)+'</span><span>MA20 '+m.ma20.toFixed(2)+'</span><span>MA5 '+m.ma5.toFixed(2)+(m.rising?' ↑':' 未上行')+'</span>'+
        (m.pass?'':'<span class="rx-watch-note">'+blocked+'。其余条件达标的股票仅列入观察名单，不计入正式信号。</span>');
      ready=true;
      const calendar=bars.slice(-20).filter(b=>b.vol>0).map(b=>b.date);
      if (calendar.at(-1)!==m.date || calendar.length<8) throw Error('上证交易日数据不足');
      const closed=m.date<now.slice(0,10) || now.slice(11,16)>='15:10';
      const marketKey=(dates,v)=>JSON.stringify([dates.slice(-3),v.close,v.ma5,v.ma20,v.pass]);
      const key=marketKey(calendar,m);
      let alternate=0,prev=null;
      const raw=new Map();
      const needHistory=radar.read(calendar,ongoing,force);
      const syncPlan=async (getBars,restricted=[],records=radar.archive())=>{
        if(!portfolio) return;
        try {
          const dates=bars.filter(b=>b.vol>0 && (closed || b.date<m.date)).map(b=>b.date);
          await portfolio.sync({dates,records,getBars,signal,restricted,closed,
            getRaw:async code=>{
              if(!raw.has(code))raw.set(code,fetchStockHistory(nameToId(code),'0',60,signal).then(data=>data.bars));
              return raw.get(code);
            }});
        } catch {
          signal.throwIfAborted();
          portfolio.notice('组合日线未核对完成，保留上次日结。');
        }
      };
      if (closed && !force && radar.hasClose(m.date) && restore(key,calendar)) {
        await syncPlan(code=>dailyBars(code,165));
        return;
      }
      if (!m.pass && bars.length>=21 && bars.at(-2).date===calendar.at(-2)) {
        try { prev=rule.market(bars.slice(0,-1)); } catch {} // E9 today still works.
      }
      const check=prev?.pass===false && !ongoing;
      const saved=check?priorHits(marketKey(calendar.slice(0,-1),prev),prev.date):null;
      const previous=check && !saved ? [] : null;
      note((m.pass?'自动筛选中':'正在筛选 E9 观察名单')+' · 正在获取行业目录与股池…');
      const poolsFor=feeds.poolReader();
      const [boards,pools]=await Promise.all([sectorQuotes.list('industry',signal),poolsFor(m.date)]);
      signal.throwIfAborted();
      if (!boards.length || !pools.up || !pools.failed) throw Error('未取得完整行业目录或同日涨停、炸板股池，无法判断');
      const rows=[],retry=[];
      const loadBoard=async board=>{
        const row=await feeds.full({...board,feed:'sw-a'},signal,poolsFor,m.date,true);
        if (!row.error && row.count>=3) rows.push(row);
        else if (row.error) retry.push(board);
      };
      await batch(boards,signal,loadBoard,'核对沪深行业成分');
      if (retry.length) await batch(retry.splice(0),signal,loadBoard,'重试缺失的行业行情');
      if (!rows.length) throw Error('行业成分行情缺失或日期不符');
      const historicPools=feeds.poolReader(true);
      const capture=needHistory?{}:null;
      const warning=await sectorPrior.fill({rows,calendar,previous,capture,poolsFor:historicPools,signal,note,scores,rank,strength:sectorStrength});
      signal.throwIfAborted();
      // Small batches respect the strength module’s per-request timeout.
      for(let i=0;i<rows.length;i+=10) {
        note('计算板块强度 · '+i+' / '+rows.length,i,rows.length);
        await scores.enrich(rows.slice(i,i+10),signal,calendar);
        signal.throwIfAborted();
      }
      showPrior(rows,calendar,warning);
      const valid=rows.filter(r=>r.strength?.ratio && r.strength.score!=null);
      if (!valid.length) throw Error('中军量能或板块评分不足，无法完成筛选');
      radar.ranking(valid);
      const warm=valid.filter(r=>!r.strength.complete).length;
      const cacheable=closed && !warm && !warning && valid.length===rows.length &&
        valid.length>=boards.length*.95 && valid.every(r=>!r.strength.intraday && r.strength.available===100);
      const coverage='可评 '+valid.length+' / '+boards.length+' 个行业'+(warm?' · '+warm+' 个历史不足，仅暂评':'');
      // Rebuild T only for industries that can confirm on T+1. Do not
      // require T+1 stock volume, price position or leadership to match T.
      const eligible=valid.filter(r=>!r.strength.intraday && r.strength.available===100 && r.strength.score>=75);
      const currentIds=new Set(eligible.map(r=>r.board.id));
      const sources=previous?.filter(r=>currentIds.has(r.board.id))||[];
      const oldStocks=rule.collect(sources,prev?.date);
      const priorList=saved || [];
      const adjusted=new Map();
      let lost=0;
      async function dailyBars(code,limit) {
        const id=nameToId(code);
        try {
          const {bars}=await fetchStockHistory(id,'1',limit,signal);
          if (bars.at(-1)?.date===m.date || limit===155 && bars.at(-1)?.date===prev?.date) return bars;
        } catch {signal.throwIfAborted();}
        const bars=await sectorRadar.fallback(id,limit,signal);
        signal.throwIfAborted();
        alternate++;
        return bars;
      }
      if (oldStocks.length) await batch(oldStocks,signal,async stock=>{
        try {
          const bars=await dailyBars(stock.code,155);
          if (bars.at(-1)?.date===m.date) adjusted.set(stock.code,bars);
          const result=rule.analyze(bars.filter(b=>b.date<=prev.date),prev.date);
          if (result) priorList.push({...stock,...result});
        } catch {
          signal.throwIfAborted();
          lost++;
        }
      },'核对上一交易日观察名单 · S7');
      signal.throwIfAborted();
      const confirmed=check?rule.confirmS7(priorList,eligible,prev,m):[];
      const missing=previous?eligible.length-sources.length:0;
      const incomplete=missing || lost || valid.length<rows.length || retry.length || warm ||
        valid.some(r=>r.strength.intraday || r.strength.available!==100);
      const totals=['F','B'].map(k=>rule.s7Models[k].label+' '+confirmed.filter(q=>
        q.matches.some(b=>b.models.includes(k))).length+' 只').join(' · ');
      const message=ongoing?'盘中仅供观察，收盘后重新筛选确认。':
        m.pass?'今天 E9 已通过，暂停 S7 确认。下方为历史回测。':
        !prev?'缺少上一交易日指数数据，无法确认。':
        prev.pass?'上一交易日 E9 已通过，无可延续的观察名单。':
        prev.date+' 入选 → '+m.date+' 收盘确认 · '+(saved?'本机记录':'历史补算')+' · '+
        (incomplete?'数据不全，仅列可核实结果 · ':'')+totals+' · 合计 '+confirmed.length+' 只（去重）'+
        (missing?' · '+missing+' 个行业缺前日综合评分':'')+(lost?' · '+lost+' 只前日日线缺失':'');
      s7={complete:!incomplete && (m.pass || !!prev),hits:confirmed.sort((a,b)=>a.code.localeCompare(b.code)),message};
      const plan=sectorRadar.plan(rule,valid,m.date);
      const stocks=plan.strict;
      const metrics=new Map();
      async function getBars(code) {
        if (!adjusted.has(code)) {
          const bars=await dailyBars(code,165);
          signal.throwIfAborted();
          adjusted.set(code,bars);
        }
        return adjusted.get(code);
      }
      let failed=0;
      const hits=[];
      await batch(stocks,signal,async stock=>{
        try {
          const daily=await getBars(stock.code);
          const result=rule.analyze(daily,m.date);
          metrics.set(stock.code,result||rule.measure(daily,m.date));
          if (result) hits.push({...stock,...result});
        } catch {
          signal.throwIfAborted();
          failed++;
        }
      },'核对非龙头个股的量能与前复权位置');
      signal.throwIfAborted();
      const priority=q=>q.tags.includes('R3')?0:q.tags.includes('R8')?1:2;
      live=hits.sort((a,b)=>priority(a)-priority(b)||b.boards[0].score-a.boards[0].score||a.code.localeCompare(b.code));
      const groups=rule.classify(live,marketPass);
      const {formal,watch,pending}=groups;
      const resultText=marketPass?'收盘命中 '+formal.length+' 只 · 观察 '+pending.length+' 只':
        'E9 观察名单 '+watch.length+' 只 · 盘中或暂评 '+pending.length+' 只 · 正式信号 0 只';
      const peak=Math.max(...valid.map(r=>r.strength.score));
      const checked=stocks.length?'已核对 '+(stocks.length-failed)+' / '+stocks.length+' 只股票'+
        (failed?'（日线缺失 '+failed+' 只）':''):
        peak<75?'行业最高 '+peak+' 分，未达到 75 分门槛':'暂无符合补涨初筛条件的股票';
      let summary=stamp()+' · '+coverage+' · '+checked+' · '+resultText+
        (failed||valid.length<boards.length?'，仅统计可用数据。':'。');
      note(summary);
      render();
      const restricted=rows.flatMap(row=>(row.members||[]).filter(q=>/ST|退/i.test(q.name)).map(q=>q.code));
      // Publish the confirmed list before the optional, longer radar backfill.
      const recent=radar.archive().filter(d=>d.date!==m.date);
      if(closed)recent.push(sectorRadar.entry(m.date,m,groups,confirmed,{warm:[],near:[]},'本机收盘',
        incomplete||failed||(!m.pass&&!prev)));
      await syncPlan(getBars,restricted,recent);
      let extraFailed=0;
      const strictCodes=new Set(stocks.map(q=>q.code));
      const extra=[...plan.stocks.keys()].filter(code=>!strictCodes.has(code));
      await batch(extra,signal,async code=>{
        try { metrics.set(code,rule.measure(await getBars(code),m.date)); }
        catch {signal.throwIfAborted();extraFailed++;}
      },'核对潜伏与接近触发标的');
      signal.throwIfAborted();
      const stats=sectorRadar.summarize(plan,metrics,m,groups,valid,boards.length,failed+extraFailed);
      if (alternate) summary+=' · 新浪日线与复权因子补充 '+alternate+' 次';
      radar.display(stats);
      if (!ongoing) radar.save(sectorRadar.entry(m.date,m,groups,confirmed,stats,'本机收盘',
        incomplete||failed||extraFailed||(!m.pass && !prev)));
      // A failed historical feed cannot erase or promote current signals.
      try {
        if (capture && !capture.series) {
          await sectorPrior.fill({rows,calendar,previous:[],capture,poolsFor:historicPools,signal,note,
            scores:{point:()=>null,remember(){},save(){}},rank,strength:sectorStrength});
        }
        const tracked=await radar.track({calendar,force,index:bars,series:capture?.series,rows,poolsFor:historicPools,
          rank,strength:sectorStrength,prior:sectorPrior,rule,batch,signal,getBars,partial:retry.length>0});
        if (tracked && cacheable && !failed && !extraFailed && !retry.length) {
          note(summary);
          storeClose(key,valid);
        }
      } catch {
        signal.throwIfAborted();
        el('TrackProgress').textContent='追踪更新未完成，可重新筛选';
      }
      if(needHistory) await syncPlan(getBars,restricted);
      note(summary);
    } catch(error) {
      ready=false;
      if (!signal.aborted) {
        portfolio?.notice('行情同步未完成，保留上次日结，请重新筛选。');
        el('S7Status').textContent='本次行情核对未完成，下方为历史回测。';
        note('筛选未完成 · '+error.message+'。可刷新重试或查看历史信号。');
      }
    } finally {
      if (!signal.aborted) {
        checkedAt=Date.now();
        liveStatus=status.textContent;
        job=null;busy(false);
      }
    }
  }
  function mode(historical) {
    stop();replay=historical;filter='';
    el('Live').setAttribute('aria-pressed',String(!replay));
    el('Replay').setAttribute('aria-pressed',String(replay));
    el('Dates').hidden=!replay;
    el('Tools').hidden=el('Market').hidden=el('Audit').hidden=replay;
    if (replay) render(); else resume();
  }
  el('Date').innerHTML=[...new Set(history.map(r=>r.date))].map(d=>'<option>'+d+'</option>').join('');
  el('Date').onchange=()=>{filter='';render();};
  el('Live').onclick=()=>{if(replay)mode(false);};
  el('Replay').onclick=()=>{if(!replay)mode(true);};
  el('Weight').onchange=el('Period').onchange=table;
  el('Scan').onclick=()=>run(true);
  el('Stop').onclick=stop;
  el('Filter').onclick=e=>{
    const btn=e.target.closest('[data-rx]');
    if (btn) {filter=btn.dataset.rx;render();el('Filter').querySelector('[data-rx="'+filter+'"]').focus({preventScroll:true});}
  };
  el('S7Period').onchange=s7Table;
  s7Table();
  table();
  panel.ontoggle=()=>{if(!panel.open)stop();else resume();};
  panel.open=true;
  return {open(){active=true;resume();},leave(){active=false;stop();}};
}
