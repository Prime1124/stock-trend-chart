'use strict';

// Supplementary views never feed the formal or S7 lists.
const sectorRadar=(()=>{
  // GitHub Pages may not have cross-origin access to either adjusted feed.
  // Never substitute unadjusted candles for price-position tests.
  function adjustSina(rows,factors) {
    const events=factors?.data;
    if (!Array.isArray(events) || !events.length || +factors.total!==events.length ||
        events.some((e,i)=>!/^\d{4}-\d\d-\d\d$/.test(e.d) || !(+e.f>0) ||
          !Number.isFinite(+e.f) || (i && e.d>=events[i-1].d))) throw Error('前复权因子不完整');
    const latest=events.find(e=>e.d<=rows.at(-1)?.day);
    if (!latest) throw Error('缺少最新复权因子');
    return rows.map(b=>{
      const event=events.find(e=>e.d<=b.day);
      if (!event) throw Error('缺少历史复权因子');
      const price=x=>Math.round(+x*100*latest.f/event.f)/100;
      return {date:b.day,open:price(b.open),close:price(b.close),high:price(b.high),low:price(b.low),vol:+b.volume/100};
    });
  }
  function factorFile(ticker,signal) {
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const key=ticker+'qfq',script=document.createElement('script');
      const cancel=()=>finish(null);
      const timer=setTimeout(cancel,6500);
      function finish(payload) {
        clearTimeout(timer);
        script.onload=script.onerror=null;
        signal.removeEventListener('abort',cancel);
        script.remove();
        window[key]=undefined;
        if (signal.aborted) reject(signal.reason);
        else if (payload) resolve(payload);
        else reject(Error('新浪复权因子不可用'));
      }
      signal.addEventListener('abort',cancel,{once:true});
      window[key]=undefined;
      script.onload=()=>finish(window[key]);
      script.onerror=cancel;
      script.src='https://finance.sina.com.cn/realstock/company/'+ticker+'/qfq.js';
      document.head.append(script);
    });
  }
  async function fallback(symbol,limit,signal) {
    if (!/^(1\.6|0\.[03])\d{5}$/.test(symbol)) throw Error('无效的沪深股票');
    const ticker=(symbol.startsWith('1.')?'sh':'sz')+symbol.slice(2);
    const [bars,factors]=await Promise.all([publicSinaHistory(symbol,limit,signal),factorFile(ticker,signal)]);
    return adjustSina(bars,factors);
  }
  const archiveKey='leaders.radar.ten.v1';
  const tagName=s=>s==='120Q2'?'120日 Q2':s;
  const pct=n=>Number.isFinite(n)?n.toFixed(2)+'%':'—';
  const signed=n=>(n>0?'+':'')+pct(n);
  function top(rows) {
    return rows.filter(r=>!r.error && !r.cached && Number.isFinite(r.strength?.score))
      .map(({board,strength:s})=>({name:board.name,score:s.score,stage:s.stage||'—',
        flag:s.intraday?'盘中':s.available!==100?'暂评':'',id:board.id}))
      .sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'zh-CN')).slice(0,20);
  }
  function gap(p,lo,hi) {
    if (!Number.isFinite(p)) return Infinity;
    return p<=lo+1e-8?lo-p:p>hi+1e-8?p-hi:0;
  }
  function positionReason({p60,p120}) {
    const q=gap(p120,15,20), a=gap(p120,15,25), b=gap(p60,25,35);
    if (q<=2 && q<=Math.max(a,b)) return '120 日位置需在 (15%, 20%]';
    if (a<=2 && b<=2) return 'R8 需 120 日 (15%, 25%]、60 日 (25%, 35%]';
    return '';
  }
  function assess(q,market) {
    const score=q.boards[0].score;
    const gaps=[];
    if (score<75) gaps.push('行业还差 '+(75-score)+' 分');
    if (q.change>=3) gaps.push('涨幅需低于 3%');
    if (q.volume<1.2 || q.volume>2) gaps.push('量能需在 1.2～2 倍');
    if (!q.tags.length) gaps.push(positionReason(q));
    const missing=[...gaps];
    if (!market.pass) missing.push('E9 未通过');
    if (q.preview) missing.push(q.preview+'待确认');
    const warm=score>=60 && score<75 && gaps.length===1;
    const near=score>=70 && q.change<4 && q.volume>=1.1 && q.volume<=2.1 &&
      gaps.length<=1 && gaps.every(Boolean) && missing.length>0;
    return {warm,near,missing};
  }
  // Count unique codes at each stage, preserving the original screen's board scope.
  function plan(rule,valid,date) {
    const counts={boards:0,members:new Set(),usable:new Set()};
    const strict=rule.collect(valid,date,{counts});
    const warm=rule.collect(valid,date,{min:60,max:75});
    const extra=rule.collect(valid,date,{ceiling:4}).filter(q=>q.change>=3);
    const stocks=new Map();
    for (const stock of [...strict,...warm,...extra]) if (!stocks.has(stock.code)) stocks.set(stock.code,stock);
    return {counts,strict,warm,extra,stocks};
  }
  function summarize(plan,metrics,market,groups,valid,total,failed) {
    const {counts,strict,warm,extra}=plan;
    const high=new Set(strict.map(q=>q.code));
    const low=[],near=[];
    let volume=0, measured=0;
    for (const item of [...strict,...extra,...warm]) {
      const m=metrics.get(item.code);
      if (!m) continue;
      if (high.has(item.code) && item.boards[0].score<75) continue;
      const q={...item,...m};
      if (high.has(q.code)) {
        measured++;
        if (m.volume>=1.2 && m.volume<=2) volume++;
      }
      const result=assess(q,market);
      const row={code:q.code,name:q.name,board:q.boards[0].name,score:q.boards[0].score,
        change:q.change,preview:q.preview,...m,missing:result.missing};
      if (result.warm) low.push(row);
      if (result.near) near.push(row);
    }
    const order=(a,b)=>b.score-a.score||a.code.localeCompare(b.code);
    return {top:top(valid),warm:low.sort(order),near:near.sort(order),failed,
      steps:[['可评分行业',valid.length,'/ '+total+' 个行业'],['≥75 分且股池有效',counts.boards,'个行业'],
        ['行业成分去重',counts.members.size],['可交易非龙头',counts.usable.size],['涨幅 <3%',strict.length],
        ['日线足够',measured],['量能 1.2～2 倍',volume],
        ['价格位置达标',groups.formal.length+groups.watch.length+groups.pending.length],
        ['收盘评分确认',groups.formal.length+groups.watch.length],['E9 正式信号',groups.formal.length]],
      watch:groups.watch.length,pending:groups.pending.length};
  }
  function entry(date,market,groups,s7,radar,source,partial) {
    const rows=new Map();
    function add(q,label) {
      if (q.preview) return;
      if (!rows.has(q.code)) rows.set(q.code,{code:q.code,name:q.name,labels:[]});
      const item=rows.get(q.code);
      if(q.boards?.[0]?.score!=null) item.score=q.boards[0].score;
      if (!item.labels.includes(label)) item.labels.push(label);
    }
    for (const q of [...groups.formal,...groups.watch]) add(q,(market.pass?'正式':'E9 观察')+' · '+q.tags.map(tagName).join(' / '));
    for (const q of s7) for (const b of q.matches) for (const model of b.models) add(q,model==='F'?'S7-F × R8':'S7-B × R1');
    for (const q of radar.warm) add(q,'潜伏 · '+q.board+' '+q.score+' 分');
    for (const q of radar.near) add(q,'接近 · '+q.missing.join('、'));
    return {date,source,partial:!!partial,items:[...rows.values()]};
  }
  // Evaluate only the exact exchange dates after the next opening auction.
  // A missing bar must not silently shift any horizon to the next available bar.
  function performance(code,bars,dates,i) {
    const at=k=>bars.find(b=>b.date===dates[i+k] && b.vol>0);
    if (!dates[i+1]) return {status:'待开盘'};
    const base=at(0)?.close,open=at(1)?.open;
    if (!(base>0 && open>0)) return {status:'缺报价或停牌'};
    const limit=/^(30|688)/.test(code)?1.2:1.1;
    if (Math.round(open*100)>=Math.round(base*limit*100+1e-7)) return {status:'疑似开盘涨停'};
    return {buy:dates[i+1],open,returns:[1,3,5].map(h=>{
      if (!dates[i+1+h]) return null;
      const value=at(1+h)?.close;
      return value>0?100*(value/open-1):'缺价';
    })};
  }
  function merge(records,days,next) {
    const map=new Map(records.filter(x=>days.includes(x.date)).map(x=>[x.date,x]));
    for (const day of next) {
      const old=map.get(day.date);
      if (!days.includes(day.date) || old?.source==='本机收盘' && day.source!=='本机收盘') continue;
      if (old && !old.partial && day.partial && old.source===day.source) continue;
      if (old?.partial && day.partial && old.source===day.source &&
          old.items.length>day.items.length) continue;
      map.set(day.date,day);
    }
    return days.map(d=>map.get(d)).filter(Boolean);
  }
  // Reuse the same historical constituent bars as the continuity score. The
  // backfill has a private, chronological base tape and never writes live scores.
  async function backfill({days,records,series,calendar,index,rows,poolsFor,rank,strength,prior,rule,
      batch,signal,getBars,save,partial,force=false}) {
    const needed=days.filter(d=>d<calendar.at(-1) && !records.some(r=>r.date===d && (!force || !r.partial || r.source==='本机收盘')));
    if (!needed.length || !series?.size) return;
    const start=calendar.indexOf(needed[0]);
    const dates=calendar.slice(Math.max(0,start-3),calendar.indexOf(needed.at(-1))+1);
    const requests=new Map();
    await batch(dates,signal,async d=>{
      const pools=await poolsFor(d);
      if (pools?.up && pools.failed && [pools.up,pools.failed].every(p=>prior.matches(p,d,series))) requests.set(d,pools);
    },'核对历史股池');
    const base=new Map(),work=new Map();
    for (let i=0;i<dates.length;i++) {
      signal.throwIfAborted();
      const d=dates[i],pools=requests.get(d);
      if (!pools) continue;
      const tape=new Map(),scored=[];
      base.set(d,tape);
      for (const row of rows) {
        const before=[i-2,i-1].map(k=>({value:base.get(dates[k])?.get(row.board.id)??null}));
        const then=prior.reconstruct(row,d,pools,series,rank,strength,before);
        const s=then?.strength;
        if (s?.available===90 || s?.available===100) tape.set(row.board.id,s.base);
        if (s?.available===100) scored.push(then);
      }
      if (!scored.length || !needed.some(day=>day===d || calendar[calendar.indexOf(day)-1]===d)) continue;
      const until=index.findIndex(b=>b.date===d);
      if (until<19) continue;
      const market=rule.market(index.slice(0,until+1));
      const screen=plan(rule,scored,d);
      const shortlist=[];
      for (const stock of screen.stocks.values()) {
        const bars=series.get(stock.code);
        const ratio=strength.volume(bars.map(b=>[b.date,0,0,0,0,b.vol]),d);
        // Only a prefilter. The final test uses the stock's adjusted series.
        if (ratio && (ratio<1.09 || ratio>2.11)) continue;
        shortlist.push(stock.code);
      }
      work.set(d,{d,market,scored,screen,shortlist});
    }
    // Commit each finished day, newest first. T−1 is needed only for S7.
    const loaded=new Map();
    async function evaluate(item) {
      if (item.groups) return item;
      const {d,market,scored,screen,shortlist}=item;
      await batch(shortlist.filter(c=>!loaded.has(c)),signal,async code=>{
        try {loaded.set(code,await getBars(code));}
        catch {signal.throwIfAborted();loaded.set(code,null);}
      },'补算 '+d+' 候选');
      signal.throwIfAborted();
      const metrics=new Map();
      let missing=0;
      for (const code of shortlist) {
        try {
          const m=rule.measure(loaded.get(code).filter(b=>b.date<=d),d);
          if (m) metrics.set(code,m);
        } catch {missing++;}
      }
      const strict=screen.strict.filter(q=>{
        const m=metrics.get(q.code);
        return m?.tags.length && m.volume>=1.2 && m.volume<=2;
      }).map(q=>({...q,...metrics.get(q.code)}));
      const groups=rule.classify(strict,market.pass);
      return Object.assign(item,{groups,metrics,missing,gaps:!!(partial || missing || scored.length<rows.length)});
    }
    for (const d of needed.reverse()) {
      if (!work.has(d)) continue;
      const {market,scored,screen,groups,metrics,missing,gaps}=await evaluate(work.get(d));
      const before=work.get(calendar[calendar.indexOf(d)-1]);
      const last=!market.pass && before?await evaluate(before):null;
      const s7=last?rule.confirmS7(last.groups.watch,scored,last.market,market):[];
      const radar=summarize(screen,metrics,market,groups,scored,rows.length,missing);
      const day=entry(d,market,groups,s7,radar,'历史补算',gaps||(!market.pass && (!last || last.gaps)));
      for (const q of day.items) if (loaded.get(q.code))
        q.performance=performance(q.code,loaded.get(q.code),days,days.indexOf(d));
      save(day);
    }
  }

  function create({el,esc,stockButton,nameToId,income}) {
    let current=null,records=[],days=[],storageOK=true,active='warm';
    let datePicked=false;
    const stock=q=>stockButton(nameToId(q.code),q.name)+' <small>'+esc(q.code)+'</small>';
    function reset() {
      current=null;
      el('Radar').hidden=true;
      el('Track').hidden=true;
      el('TrackProgress').textContent='';
    }
    function drawRows() {
      if (!current) return;
      const rows=current[active];
      for (const [key,title] of [['warm','潜伏观察池'],['near','接近触发']]) {
        const btn=el(key==='warm'?'Warm':'Near');
        btn.textContent=title+' · '+current[key].length;
        btn.setAttribute('aria-pressed',String(active===key));
      }
      el('RadarList').innerHTML=rows.map(q=>'<article><div class="rx-head"><div>'+stock(q)+'</div><strong>'+
        esc(q.board)+' '+Number(q.score)+' 分</strong></div><div>涨幅 '+signed(q.change)+'　量能 '+Number(q.volume).toFixed(2)+
        ' 倍　60日 '+pct(q.p60)+'　120日 '+pct(q.p120)+'</div><div class="rad-gap">'+esc(q.missing.join(' · '))+'</div></article>').join('');
      el('RadarList').scrollTop=0;
      el('RadarEmpty').hidden=!!rows.length;
      el('RadarEmpty').textContent=current.failed?'有 '+current.failed+' 只日线读取失败，名单可能遗漏标的，请重新筛选。':active==='warm'?'可核对的 60～74 分行业中，暂无同时通过个股量价和位置条件的标的。':
        '暂无接近触发的标的。可查看上方各步剩余数量。';
    }
    el('Warm').onclick=()=>{active='warm';drawRows();};
    el('Near').onclick=()=>{active='near';drawRows();};
    function ranking(rows) {
      el('Radar').hidden=false;
      el('Diagnostics').hidden=el('Early').hidden=true;
      rankList(top(rows));
    }
    function rankList(list) {
      el('Rank').innerHTML=list.map((q,i)=>'<li><span>'+(i+1)+'</span><b>'+esc(q.name)+'</b><small>'+
        esc(q.stage)+(q.flag?' · '+esc(q.flag):'')+'</small><meter min="0" max="100" value="'+Number(q.score)+
        '"></meter><strong class="'+(q.score>=75?'rx-pass':q.score>=60?'rx-wait':'')+'">'+Number(q.score)+'</strong></li>').join('');
    }
    function display(data) {
      current=data;
      el('Radar').hidden=el('Diagnostics').hidden=el('Early').hidden=false;
      rankList(data.top);
      el('Steps').innerHTML=data.steps.map(([label,n,unit])=>'<li><span>'+esc(label)+'</span><b>'+Number(n)+
        (unit?' <small>'+esc(unit)+'</small>':' 只')+'</b></li>').join('');
      el('Decision').textContent='E9 观察 '+data.watch+' 只 · 盘中或暂评 '+data.pending+' 只'+
        (data.failed?' · '+data.failed+' 只日线缺失，结果不全':'');
      active=data.warm.length || !data.near.length?'warm':'near';
      drawRows();
    }
    function drawTrack() {
      const date=el('TrackDate').value;
      const day=records.find(x=>x.date===date);
      const group=el('TrackKind').value;
      const items=day?.items.filter(q=>!group || q.labels.some(t=>t.startsWith(group)))||[];
      el('TrackInfo').textContent=(day?day.source+(day.partial?' · 数据不全':'')+' · '+items.length+' 只（已去重）':'该日没有可核实的记录')+
        (storageOK?'':' · 浏览器存储不可用，本次仅在内存中展示');
      el('TrackRows').innerHTML=items.map(q=>{
        const v=q.performance;
        const numbers=v?.returns?v.returns.map((r,i)=>'<span>'+[1,3,5][i]+'天 '+
          (Number.isFinite(r)?income(r):r==='缺价'?'缺价':'待到期')+'</span>').join(''):'';
        return '<article><div class="rx-head"><div>'+stock(q)+'</div><small>'+esc(v?.status||
          (v?.buy?v.buy+' 开盘 '+Number(v.open).toFixed(2)+' 元':'待更新'))+'</small></div><div>'+
          esc(q.labels.join(' · '))+'</div><div class="rad-returns">'+numbers+'</div></article>';
      }).join('');
      el('TrackRows').scrollTop=0;
    }
    el('TrackDate').onchange=()=>{datePicked=true;drawTrack();};
    el('TrackKind').onchange=drawTrack;
    function datesView(keep=true) {
      el('Track').hidden=false;
      const picker=el('TrackDate'),selected=picker.value;
      picker.innerHTML=days.slice().reverse().map(date=>{
        const day=records.find(x=>x.date===date);
        return '<option value="'+date+'">'+date+' · '+(day?day.items.length+' 只'+(day.partial?' *':''):'无记录')+'</option>';
      }).join('');
      if (keep && datePicked && days.includes(selected)) picker.value=selected;
      else picker.value=records.slice().reverse().find(d=>d.items.length)?.date||days.at(-1);
      drawTrack();
    }
    function read(calendar,ongoing,force) {
      datePicked=false;
      days=(ongoing?calendar.slice(0,-1):calendar).slice(-10);
      try {
        const saved=JSON.parse(localStorage.getItem(archiveKey)||'[]');
        records=merge(saved.filter(d=>Array.isArray(d.items) && d.items.every(q=>/^\d{6}$/.test(q.code) &&
          typeof q.name==='string' && Array.isArray(q.labels) && q.labels.every(s=>typeof s==='string') &&
          (!q.performance?.returns || Array.isArray(q.performance.returns)))),days,[]);
      } catch {storageOK=false;records=merge(records,days,[]);}
      if (typeof sectorRecent!=='undefined') {
        // Only past sessions inside this exact window, never today's picks.
        const samples=sectorRecent.filter(d=>d.date<calendar.at(-1) && days.includes(d.date) &&
          !records.some(saved=>saved.date===d.date));
        records=merge(records,days,JSON.parse(JSON.stringify(samples)));
      }
      datesView(false);
      el('TrackProgress').textContent=coverage()+(records.length<days.length?' · 缺失可重新筛选':'');
      return days.some(date=>date<calendar.at(-1) && !records.some(r=>r.date===date && (!force || !r.partial || r.source==='本机收盘')));
    }
    function coverage() {
      const partial=records.filter(r=>r.partial).length;
      return '已记录 '+records.length+' / '+days.length+' 个交易日'+(partial?' · '+partial+' 日数据不全':'');
    }
    function persist() {
      try {localStorage.setItem(archiveKey,JSON.stringify(records));storageOK=true;} catch {storageOK=false;}
      datesView();
    }
    function save(day) {
      records=merge(records,days,[day]);
      el('TrackProgress').textContent=coverage();
      persist();
    }
    async function track(options) {
      const {batch,signal,getBars}=options;
      const progress=el('TrackProgress');
      progress.textContent='正在补齐历史名单和后续表现…';
      let error=false;
      try {await backfill({...options,records,days,save});}
      catch {signal.throwIfAborted();error=true;}
      const codes=new Set();
      for (const day of records) if (day.date!==days.at(-1)) for (const q of day.items) {
        if (q.asOf!==days.at(-1) || !q.performance) codes.add(q.code);
      }
      let missed=0;
      await batch([...codes],signal,async code=>{
        try {
          const bars=await getBars(code);
          for (const day of records) {
            const q=day.items.find(item=>item.code===code);
            if (q) {
              q.performance=performance(code,bars,days,days.indexOf(day.date));
              if (bars.some(b=>b.date===days.at(-1))) q.asOf=days.at(-1);
            }
          }
        } catch {signal.throwIfAborted();missed++;}
      },'更新历史表现');
      signal.throwIfAborted();
      for (const q of records.find(r=>r.date===days.at(-1))?.items||[]) q.performance={status:'待开盘'};
      persist();
      progress.textContent=coverage()+
        (records.length<days.length?' · 未取得完整历史数据的日期不按零命中处理':'')+
        (error?' · 补算中断':'')+(missed?' · '+missed+' 只报价更新失败':'');
      return !error && !missed;
    }
    return {display,ranking,reset,read,save,track,archive:()=>records,snapshot:()=>current,hasClose:date=>records.some(r=>r.date===date)};
  }
  return {adjustSina,fallback,create,top,assess,performance,merge,entry,plan,summarize,backfill};
})();
if (typeof module!=='undefined') module.exports=sectorRadar;
