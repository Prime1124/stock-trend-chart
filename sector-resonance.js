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
  function analyze(bars,date) {
    if (bars.at(-1)?.date!==date) throw Error('日线日期与行情不符');
    const a=bars.filter(b=>b.vol>0).slice(-120);
    if (a.length<120) return null;
    if (!validate(a,120) || a.at(-1).date!==date || a.some(b=>!Number.isFinite(b.vol)||
        !Number.isFinite(b.high)||!Number.isFinite(b.low)||b.high<b.close||b.low>b.close))
      throw Error('日线字段异常');
    const last=a.at(-1);
    const volume=last.vol*5/a.slice(-6,-1).reduce((s,b)=>s+b.vol,0);
    if (volume<1.2 || volume>2) return null;
    function position(n) {
      const w=a.slice(-n),lo=Math.min(...w.map(b=>b.low)),hi=Math.max(...w.map(b=>b.high));
      return hi>lo?100*(last.close-lo)/(hi-lo):null;
    }
    const p60=position(60),p120=position(120),ids=tags(p60,p120);
    return ids.length?{date,p60,p120,volume,tags:ids}:null;
  }
  function collect(rows,date) {
    const stocks=new Map();
    for (const row of rows) {
      const s=row.strength;
      if (row.error || row.cached || row.date!==date || !row.lead || !row.up?.length ||
          !row.failed || !s?.ratio || ![90,100].includes(s.available) || !(s.score>=75)) continue;
      const preview=s.intraday?'盘中':s.available<100?'暂评':'';
      for (const q of row.members) {
        if (q.date!==date || !(q.amount>0 && q.price>0) || !Number.isFinite(q.change) || q.change>=3 ||
            !/^(sh6|sz[03])\d{5}$/.test(q.symbol) || !q.name || /ST|退/i.test(q.name) || q.code===row.lead.code) continue;
        if (!stocks.has(q.code)) stocks.set(q.code,{...q,boards:[]});
        const item=stocks.get(q.code);
        item.boards.push({name:row.board.name,score:s.score,preview});
      }
    }
    for (const item of stocks.values()) {
      item.boards.sort((a,b)=>Number(!!a.preview)-Number(!!b.preview)||b.score-a.score);
      item.preview=item.boards[0].preview;
    }
    return [...stocks.values()];
  }
  return {layers,label,tags,history,stats,market,analyze,collect};
})();
if (typeof module!=='undefined') module.exports=resonanceRules;

function createSectorResonance({sectorQuotes,feeds,scores,stockButton,esc,fetchStockHistory,stockClock}) {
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
  let checkedAt=0,liveStatus='';
  function resume() {
    if (!active || !panel.open || replay || job) return;
    if (!ready || Date.now()-checkedAt>300000) return run(false);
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
    const rows=replay?history.filter(h=>h.date===el('Date').value):live;
    el('Picks').hidden=!rows.length;
    if (replay) status.textContent='历史样本 · '+el('Date').value+' 收盘信号 · '+rows[0].buy+' 模拟开盘买入 · 共 '+rows.length+' 只，标签可重叠';
    if (!rows.length) return;
    const matches=id=>rows.filter(r=>!id||r.tags.includes(id));
    el('Filter').innerHTML=['',...ids].map(id=>'<button type="button" data-rx="'+id+'" aria-pressed="'+(id===filter)+'">'+
      (id?rule.label(id):'全部')+' · '+matches(id).length+'</button>').join('');
    const selected=matches(filter);
    function card(r) {
      const boards=r.boards.map(b=>esc(b.name)+' '+b.score+' 分'+(b.preview?'（'+b.preview+'）':'')).join(' · ');
      return '<article><div class="rx-head"><div>'+stockButton(nameToId(r.code),r.name)+' <small>'+r.code+'</small></div><div>'+
        r.tags.map(badge).join('')+'</div></div><div>'+boards+'</div><div>60日 '+pos(r.p60)+'　120日 '+pos(r.p120)+
        '　量能 '+r.volume.toFixed(2)+' 倍　涨幅 '+income(r.change)+'</div>'+
        (replay?'<div class="rx-entry">模拟买入 '+r.price.toFixed(2)+' 元　'+r.returns.map((v,i)=>[1,3,5][i]+'天 '+income(v)).join('　')+'</div>':'')+'</article>';
    }
    function group(list,title) {
      if (!list.length) return '';
      return (title?'<strong class="rx-group">'+title+' · '+list.length+' 只</strong>':'')+
        '<div class="rx-grid">'+list.map(card).join('')+'</div>';
    }
    const formal=selected.filter(r=>!r.preview);
    el('List').innerHTML=!selected.length?'该层暂无匹配股票。':replay?group(selected):
      group(formal,'收盘命中')+group(selected.filter(r=>r.preview),'观察名单 · 盘中或暂评，未计入收盘命中');
  }
  function busy(running) {
    el('Stop').hidden=!running;
    el('Scan').disabled=running||!ready;
    el('Check').disabled=running;
    progress.hidden=!running;
  }
  function stop() {
    if (!job) return;
    ready=false;
    job.abort();
    job=null;
    busy(false);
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
  async function run(scan) {
    if (!active || replay || !panel.open || job) return;
    job=new AbortController();
    const {signal}=job;
    ready=false; live=[]; filter=''; render(); busy(true);
    el('Market').textContent='';
    note('正在核对上证指数及交易日…');
    try {
      const {bars}=await fetchStockHistory('1.000001','0',40,signal);
      signal.throwIfAborted();
      const m=rule.market(bars);
      const now=stockClock();
      if (m.date>now.slice(0,10)) throw Error('指数日期异常');
      const ongoing=m.date===now.slice(0,10)&&now.slice(11,16)<'15:00';
      el('Market').innerHTML='<strong class="'+(m.pass?'rx-pass':'rx-wait')+'">E9 '+(m.pass?'通过':'未通过')+'</strong>'+
        '<span>'+m.date+(ongoing?' 盘中':'')+'</span><span>上证 '+m.close.toFixed(2)+'</span><span>MA20 '+m.ma20.toFixed(2)+'</span><span>MA5 '+m.ma5.toFixed(2)+(m.rising?' ↑':' 未上行')+'</span>';
      ready=true;
      el('Scan').textContent=m.pass?'扫描全部行业':'更新行业评分';
      if (!scan) {
        note(m.pass?'大盘条件通过。点击扫描，核对沪深全部申万一级、二级行业。首次使用需积累前两个交易日的收盘评分，期间仅列观察名单。':
          '大盘条件未通过，当前无共振信号。仍可更新行业评分，积累前两个交易日的收盘记录，或查看历史信号。');
        return;
      }
      note('正在获取申万行业目录与同日涨停、炸板股池…');
      const poolsFor=feeds.poolReader();
      const [boards,pools]=await Promise.all([sectorQuotes.list('industry',signal),poolsFor(m.date)]);
      signal.throwIfAborted();
      if (!boards.length || !pools.up || !pools.failed) throw Error('未取得完整行业目录或同日涨停、炸板股池，无法判断');
      const rows=[];
      await batch(boards,signal,async board=>{
        const row=await feeds.full({...board,feed:'sw-a'},signal,poolsFor,m.date,true);
        if (!row.error && row.count>=3) rows.push(row);
      },'核对沪深行业成分');
      if (!rows.length) throw Error('行业成分行情缺失或日期不符');
      // Small batches respect the strength module’s per-request timeout.
      for(let i=0;i<rows.length;i+=10) {
        note('计算板块强度 · '+i+' / '+rows.length,i,rows.length);
        await scores.enrich(rows.slice(i,i+10),signal);
        signal.throwIfAborted();
      }
      const valid=rows.filter(r=>r.strength?.ratio && r.strength.score!=null);
      if (!valid.length) throw Error('中军量能或板块评分不足，无法完成筛选');
      const warm=valid.filter(r=>!r.strength.complete).length;
      const coverage='可评 '+valid.length+' / '+boards.length+' 个行业'+(warm?' · '+warm+' 个待积累前两日评分':'');
      if (!m.pass) {
        note(coverage+' · E9 未通过，未筛选个股。'+(ongoing?'盘中不留存收盘记录。':''));
        return;
      }
      const stocks=rule.collect(valid,m.date);
      let failed=0;
      const hits=[];
      await batch(stocks,signal,async stock=>{
        try {
          const {bars}=await fetchStockHistory(nameToId(stock.code),'1',150,signal);
          const result=rule.analyze(bars,m.date);
          if (result) hits.push({...stock,...result});
        } catch {
          signal.throwIfAborted();
          failed++;
        }
      },'核对非龙头个股的量能与前复权位置');
      signal.throwIfAborted();
      const priority=q=>q.tags.includes('R3')?0:q.tags.includes('R8')?1:2;
      live=hits.sort((a,b)=>priority(a)-priority(b)||b.boards[0].score-a.boards[0].score||a.code.localeCompare(b.code));
      const count=live.filter(r=>!r.preview).length;
      note(stamp()+' · '+coverage+' · 已核对 '+(stocks.length-failed)+' / '+stocks.length+' 只股票'+
        (failed?'（日线缺失 '+failed+' 只）':'')+' · 收盘命中 '+count+' 只 · 观察 '+(live.length-count)+' 只'+
        (failed||valid.length<boards.length?'，仅统计可用数据。':'。'));
      render();
    } catch(error) {
      if (!signal.aborted) note('筛选未完成 · '+error.message+'。可刷新重试或查看历史信号。');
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
    el('Tools').hidden=el('Market').hidden=replay;
    if (replay) render(); else resume();
  }
  el('Date').innerHTML=[...new Set(history.map(r=>r.date))].map(d=>'<option>'+d+'</option>').join('');
  el('Date').onchange=()=>{filter='';render();};
  el('Live').onclick=()=>{if(replay)mode(false);};
  el('Replay').onclick=()=>{if(!replay)mode(true);};
  el('Weight').onchange=el('Period').onchange=table;
  el('Check').onclick=()=>run(false);
  el('Scan').onclick=()=>run(true);
  el('Stop').onclick=stop;
  el('Filter').onclick=e=>{
    const btn=e.target.closest('[data-rx]');
    if (btn) {filter=btn.dataset.rx;render();el('Filter').querySelector('[data-rx="'+filter+'"]').focus({preventScroll:true});}
  };
  table();
  panel.ontoggle=()=>{if(!panel.open)stop();else resume();};
  if (new URLSearchParams(location.search).get('resonance')==='1') panel.open=true;
  return {open(){active=true;resume();},leave(){active=false;stop();}};
}
