'use strict';

const kronosGrid = (() => {
  const days=[5,10,20], histories=[60,120,240,400];
  const temperatures=[1,0.8,0.5,1.2], counts=[5,10,20], cuts=index=>index?[0,0.5,1,1.5,2,3,5]:[0,2,3,5];

  function plan(bars, deep=false) {
    const last=bars.length-21, release=bars.findIndex(r=>r[0]>='2025-09-10');
    if(release<0)return null;
    const trainN=deep?60:30, testN=deep?60:25;
    for(const history of [...histories].reverse()){
      for(let stride=5;stride>=1;stride--){
        const first=last-(trainN+testN-1+Math.ceil(20/stride))*stride;
        if(first<history-1||first<release)continue;
        const train=Array.from({length:trainN},(_,i)=>first+i*stride);
        const test=Array.from({length:testN},(_,i)=>last-(testN-1-i)*stride);
        return {train,test,lengths:histories.filter(h=>h<=history),stride,first,last};
      }
    }
    return null;
  }

  function batches(plan) {
    const tasks=[];
    for(const history of plan.lengths)for(const temperature of temperatures){
      for(const dates of [plan.train,plan.test]){
        for(let i=0;i<dates.length;i+=6){
          const origins=dates.slice(i,i+6);
          tasks.push({history,temperature,origins,from:origins[0]-history+1,to:origins.at(-1)+1});
        }
      }
    }
    return tasks;
  }

  // Store only the three nested path means, not the 20 raw paths, per date.
  function validate(reply,symbol,task,bars,cached=false){
    const matches=reply?.engine==='Kronos-base' && reply.symbol===symbol &&
      reply.history===task.history && reply.temperature===task.temperature &&
      Array.isArray(reply.dates)&&Array.isArray(reply.closes)&&
      reply.dates.length===task.origins.length && reply.closes.length===task.origins.length &&
      task.origins.every((origin,i)=>{
        const paths=reply.closes[i];
        return reply.dates[i]===bars[origin][0] && Array.isArray(paths) && paths.length===(cached?3:20) &&
          paths.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite));
      });
    if(!matches)throw Error('回测结果与股票、日期或采样参数不符，请检查助手版本。');
    if(cached)return reply;
    const closes=reply.closes.map(paths=>counts.map(n=>days.map((_,di)=>{
      const values=paths.slice(0,n).map(p=>p[di]);
      return values.every(v=>v>0)?values.reduce((a,b)=>a+b,0)/n:0;
    })));
    return {...reply,closes};
  }

  function market(rows){
    const byDate=new Map();
    for(let i=19;i<rows.length;i++){
      const sum=rows.slice(i-19,i+1).reduce((s,b)=>s+Math.round(b.close*10000),0);
      byDate.set(rows[i].date,Math.sign(Math.round(rows[i].close*10000)*20-sum));
    }
    return byDate;
  }
  function signal(current,price,cut,gate,regime){
    const delta=price-current, direction=Math.sign(delta);
    if(!direction)return {sign:0,reason:'预测持平'};
    if(Math.abs(delta)*100+1e-10<cut*current)return {sign:0,reason:'未达到 '+cut+'% 门槛'};
    if(gate && regime==null)return {sign:0,reason:'缺少同日趋势数据'};
    if(gate && direction!==regime)return {sign:0,reason:regime?'与均线方向不符':'收盘位于均线'};
    return {sign:direction,reason:direction>0?'看涨':'看跌'};
  }
  function score(bars,map,origins,r,regimes){
    let up=0,down=0,upHit=0,downHit=0,actualUp=0,flat=0,skipped=0,err=0,naive=0;
    let nonN=0,nonHits=0,until=-1,baseN=0,baseHits=0,sameHits=0,sameN=0,abstain=0;
    const di=days.indexOf(r.days),si=counts.indexOf(r.samples);
    for(const i of origins){
      const start=bars[i][4],target=bars[i+r.days][4],truth=Math.sign(target-start);
      const pred=map.get(i)?.[si][di], reference=r.base.get(i)?.[0][di];
      if(!truth){flat++;continue;}
      const validBase=reference>0 && reference!==start;
      const correctBase=Number(Math.sign(reference-start)===truth);
      if(validBase){baseN++;baseHits+=correctBase;}
      const regime=regimes.get(bars[i][0]);
      if(!(pred>0) || (r.gate && regime==null)){skipped++;continue;}
      const {sign}=signal(start,pred,r.cut,r.gate,regime);
      if(!sign){abstain++;continue;}
      const hit=Number(sign===truth);
      if(sign>0){up++;upHit+=hit;}else{down++;downHit+=hit;}
      if(truth>0)actualUp++;
      if(validBase){sameN++;sameHits+=correctBase;}
      if(i>=until){nonN++;nonHits+=hit;until=i+r.days;}
      err+=Math.abs(pred/target-1);
      naive+=Math.abs(start/target-1);
    }
    const n=up+down,hits=upHit+downHit,total=origins.length;
    return {n,total,hits,up,down,upHit,downHit,actualUp,flat,skipped,abstain,
      accuracy:n?hits/n:null,bull:up?upHit/up:null,bear:down?downHit/down:null,
      coverage:n/total,baseline:n?Math.max(actualUp,n-actualUp)/n:null,
      original:baseN?baseHits/baseN:null,matched:sameN?sameHits/sameN:null,sameN,
      nonN,nonHits,nonAcc:nonN?nonHits/nonN:null,
      mape:n?err/n:null,naive:n?naive/n:null,
      // Center on 50%, award partial credit for abstention, shrink sparse results.
      merit:(hits-n/2)/Math.sqrt((n+10)*total)};
  }
  const eligible=t=>!t.skipped && t.n>=Math.ceil(t.total/3);
  function compare(a,b){
    return Number(eligible(b.train))-Number(eligible(a.train)) ||
      b.train.merit-a.train.merit || b.train.n-a.train.n ||
      (a.train.mape??Infinity)-(b.train.mape??Infinity) ||
      a.samples-b.samples || a.history-b.history || a.days-b.days;
  }
  const key=(h,t)=>h+'@'+t;
  function rank(bars,plan,forecasts,regimes){
    const rows=[];
    for(const history of plan.lengths)for(const temperature of temperatures){
      const map=forecasts.get(key(history,temperature));
      if(!map || !map.has(plan.last))continue;
      const base=forecasts.get(key(history,1));
      for(const d of days)for(const samples of counts)for(const cut of cuts(plan.isIndex))for(const gate of (regimes.size?[false,true]:[false])){
        const config={history,days:d,samples,temperature,cut,gate};
        const run=indices=>score(bars,map,indices,{...config,base},regimes);
        rows.push({...config,train:run(plan.train),test:run(plan.test)});
      }
    }
    rows.sort(compare);
    const picks=days.map(d=>rows.find(r=>r.days===d && eligible(r.train))).filter(Boolean);
    return {rows,picks,best:rows.find(r=>picks.includes(r))};
  }
  return {cuts,plan,batches,rank,validate,score,market,signal,key,temperatures};
})();
if(typeof module!=='undefined') module.exports=kronosGrid;

function createKronosTuner({$, api, ping, fetchStockHistory, stockClock, manual, apply, indexHistory}) {
  const el = id => $('kt'+id), auto = el('Auto'), action = el('Action');
  const pct = n => n == null ? '—' : (100*n).toFixed(1)+'%';
  const label = (text, error=false) => {
    el('Status').textContent=text;
    el('Status').dataset.error=error?'1':'0';
  };
  const pref='kronos.auto.v2', prefix='kronos.grid.3.';
  try {auto.checked=localStorage.getItem(pref)!=='off';} catch {}
  let ctx, current, pending, report, timer, paused=false;
  function save(key, entry) {
    try {
      // Keep only this module's recent stocks. Never evict unrelated storage.
      const own=Object.keys(localStorage).filter(k=>k.startsWith(prefix) && k!==key);
      if(own.length>=4) {
        own.sort((a,b)=>JSON.parse(localStorage[a]).time-JSON.parse(localStorage[b]).time);
        own.slice(0,own.length-3).forEach(k=>localStorage.removeItem(k));
      }
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {} // Private browsing or storage full: keep computing in memory.
  }
  async function fingerprint(bars) {
    const bytes=new TextEncoder().encode(JSON.stringify(bars));
    if(!globalThis.crypto?.subtle)return null;
    const sum=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function stop() {
    clearTimeout(timer);
    current?.controller.abort();
    current=null;
    el('Time').textContent='';
  }
  function stateButton() {
    action.disabled=!ctx?.ready;
    action.textContent=current?'暂停回测':report && !report.partial?'重新回测':paused?'继续回测':'开始回测';
    el('Panel').querySelectorAll('[data-kt-apply]').forEach(b=>b.disabled=manual());
  }
  function pause() {
    stop();paused=true;
    label('已暂停，正在计算的一小批会先结束。可继续回测。');
    stateButton();
  }
  function update(context,bars) {
    stop();
    ctx={...context,bars};
    if(ctx.isIndex)ctx.onSignals([]);
    paused=false;
    report=null;
    el('Results').hidden=el('Progress').hidden=true;
    el('All').open=false;
    el('Rows').replaceChildren();
    el('Cards').replaceChildren();
    stateButton();
    if(!ctx.ready) return label('请先加载日线充足的股票或指数。');
    if(!auto.checked)return label('自动回测已关闭，可手动开始。');
    label('正在准备 '+ctx.name+' 的历史回测…');
    timer=setTimeout(()=>start(),750);
  }
  function connected(health) {
    if(health.backtest!==2) {
      if(!current)label('检测到旧版助手。请退出原窗口，下载并启动 v3 后再检查连接。',true);
    } else {
      if(ctx?.ready && !paused && auto.checked && !current && (!report||report.partial))start();
    }
  }
  el('Depth').onchange=()=>{
    if(ctx)update(ctx,ctx.bars);
  };
  auto.onchange=()=>{
    try{localStorage.setItem(pref,auto.checked?'on':'off');}catch{}
    clearTimeout(timer);
    if(!auto.checked){
      if(current)pause();
      else if(!report) label('自动回测已关闭，可手动开始。');
    } else if(!current && (!report||report.partial))start();
  };
  action.onclick=()=>current?pause():start(!!report && !report.partial);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function request(task, body, path='/backtest') {
    for (let i=0; i<240; i++) {
      if(current!==task)return;
      if(manual() || pending){
        el('Time').textContent='等待本机空闲';
        await wait(800);
        continue;
      }
      // Only one short batch at a time. Leave the engine available to a
      // manual forecast between batches, even after a switch or cancellation.
      const post=fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json','X-Kronos':'1'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(300000)});
      pending=post;
      let res;
      try {res=await post;} finally {if(pending===post)pending=null;}
      if(res.status===409){el('Time').textContent='本机忙碌，正在等待';await wait(1500);continue;}
      if(!res.ok)throw Error('本机回测失败，请查看助手窗口后重试。');
      return res.json();
    }
    throw Error('本机持续忙碌，请稍后继续回测。');
  }

  async function start(force=false) {
    if(!ctx?.ready || current)return;
    clearTimeout(timer);
    const task={controller:new AbortController()}, stock=ctx;
    current=task;
    if(stock.isIndex)stock.onSignals([]);
    report=null;paused=false;
    el('Results').hidden=el('Progress').hidden=true;
    stateButton();
    label('正在连接本机助手…');
    try {
      const health=await ping();
      if(current!==task)return;
      if(health.backtest!==2)throw Error('检测到旧版助手。请退出原窗口，下载并启动 v3 后再检查连接。');
      let bars=stock.bars;
      if(bars.length<710){
        label('正在补取历史日线…');
        try {
          const signal=AbortSignal.any([task.controller.signal,AbortSignal.timeout(11000)]);
          const more=await fetchStockHistory(stock.symbol,stock.adjust,720,signal);
          const full=kronosTools.prepare(more.bars,stockClock(),720).history;
          const end=bars.at(-1), tail=full.at(-1);
          if(full.length>bars.length && tail[0]===end[0] && tail[4]===end[4] &&
            bars.every((b,i)=>b[0]===full[full.length-bars.length+i][0])){
            bars=full.slice(0,-bars.length).concat(bars);
          }
        } catch {} // Keep the chart's verified history if this source has a cap.
      }
      if(current!==task)return;
      const firstPositive=bars.findLastIndex(row=>row.slice(1).some(v=>!Number.isFinite(v)||v<=0));
      bars=bars.slice(firstPositive+1);
      const deep=el('Depth').value==='deep';
      const plan=kronosGrid.plan(bars,deep);
      if(!plan && deep)throw Error('深度回测需要至少 219 根有效日 K，且 2025-09-10 起至少有 160 根。请改用标准回测。');
      if(!plan)throw Error('可用日线不足。至少需要 154 根连续有效日 K，且 2025-09-10 起至少有 95 根。');
      plan.lengths=plan.lengths.filter(h=>h<=stock.history.length);
      plan.isIndex=stock.isIndex;
      label(stock.isIndex?'正在计算本指数历史 MA20…':'正在对齐上证指数与个股的交易日期…');
      let regimes=stock.isIndex?kronosGrid.market(bars.map(([date,,,,close])=>({date,close}))):await indexHistory(task.controller.signal);
      if(current!==task)return;
      const indices=plan.train.concat(plan.test);
      if(!indices.every(i=>regimes.has(bars[i][0])))regimes=new Map();
      const gateInfo=regimes.size?'已纳入'+stock.gateName:'趋势日线不完整，已跳过 A7';
      const tasks=kronosGrid.batches(plan);
      const total=plan.lengths.length*kronosGrid.temperatures.length*3*3*kronosGrid.cuts(stock.isIndex).length*(regimes.size?2:1);
      const perHistory=indices.length*kronosGrid.temperatures.length;
      const key=prefix+(stock.isIndex?'index.':'')+stock.symbol+'.'+stock.adjust+'.'+Number(deep);
      const hash=await fingerprint([bars,plan.lengths,deep]);
      if(current!==task)return;
      let cache={hash,time:Date.now(),items:[]};
      if(!force && hash){
        try{
          const old=JSON.parse(localStorage.getItem(key));
          if(old?.hash===hash && Array.isArray(old.items))cache=old;
        }catch{}
      }
      const forecasts=new Map();
      const progress=el('Progress');
      progress.max=plan.lengths.length*perHistory;
      progress.value=0;progress.hidden=false;
      let computed=0,done=0;
      const started=Date.now();
      el('Order').value='train';
      el('Term').value='0';el('Mode').value='all';
      el('All').open=false;
      for(const [i,chunk] of tasks.entries()){
        if(current!==task)return;
        let result;
        if(cache.items[i]){
          try {result=kronosGrid.validate(cache.items[i],stock.symbol,chunk,bars,true);}catch{}
        }
        if(!result){
          label(stock.name+' · '+total+' 组 · 历史 '+chunk.history+' 根 · T='+chunk.temperature+' · '+gateInfo);
          el('Time').textContent=done+' / '+progress.max+' 个窗口 · '+(computed?
            '预计还需 '+Math.max(1,Math.ceil((Date.now()-started)/computed*(progress.max-done)/60000))+' 分钟':'首次运行可能需要数十分钟');
          const raw=await request(task,{symbol:stock.symbol, history:chunk.history,
            temperature:chunk.temperature,stride:plan.stride, bars:bars.slice(chunk.from,chunk.to)});
          if(current!==task)return;
          result=kronosGrid.validate(raw,stock.symbol,chunk,bars);
          cache.items[i]=result;cache.time=Date.now();
          if(hash)save(key,cache);
          computed+=chunk.origins.length;
        }
        const k=kronosGrid.key(chunk.history,chunk.temperature);
        if(!forecasts.has(k))forecasts.set(k,new Map());
        chunk.origins.forEach((pos,j)=>forecasts.get(k).set(pos,result.closes[j]));
        done+=chunk.origins.length;
        progress.value=done;
        if(done<progress.max && (done===indices.length || done%perHistory===0)){
          report={...kronosGrid.rank(bars,plan,forecasts,regimes),bars,plan,stock,regimes,gateInfo,partial:true};
          render();
        }
      }
      const answer=kronosGrid.rank(bars,plan,forecasts,regimes);
      report={...answer,bars,plan,stock,regimes,gateInfo,partial:true};
      render();
      const latest=bars.at(-1);
      cache.live??={};
      for(const r of answer.picks){
        if(current!==task)return;
        label('正在计算 '+stock.name+' 未来 '+r.days+' 天的当前信号…');
        const input={symbol:stock.symbol,days:r.days,temperature:r.temperature,
          samples:r.samples,repeatable:true,bars:bars.slice(-r.history)};
        const id=[r.history,r.days,r.samples,r.temperature].join('-');
        const unpack=raw=>kronosTools.summarize(raw,input).avg.at(-1)[3];
        try{
          let end;
          if(cache.live[id]){try{end=unpack(cache.live[id]);}catch{}}
          if(!end){
            const raw=await request(task,input,'/predict');
            if(current!==task)return;
            end=unpack(raw);
            cache.live[id]=raw;
            if(hash)save(key,cache);
          }
          r.live={...kronosGrid.signal(latest[4],end,r.cut,r.gate,regimes.get(latest[0])),change:end/latest[4]-1};
        }catch{
          if(current!==task)return;
          r.live={sign:0,reason:'当前模拟失败，可应用参数后重试'};
        }
      }
      report.partial=false;
      if(stock.isIndex)stock.onSignals(answer.picks);
      label(stock.name+' · '+(stock.adjust==='1'?'前复权':'不复权')+' · '+answer.rows.length+' 组'+
        (computed?'回测完成':'已从本机缓存恢复')+' · 截至 '+latest[0]);
      progress.hidden=true;
      el('Time').textContent=computed?'本次用时 '+Math.round((Date.now()-started)/1000)+' 秒':'';
      render();
    } catch(e) {
      if(current!==task)return;
      el('Time').textContent='';
      el('Progress').hidden=true;
      if(report?.partial)paused=true;
      label(e instanceof TypeError||e.name==='TimeoutError'||e.name==='SyntaxError'?
        '未能连接本机助手。请启动 Windows 助手 v3 后检查连接，或使用助手打开的本机页面。':e.message,true);
    } finally {
      if(current===task){current=null;stateButton();}
    }
  }
  function applyButton(r) {
    return '<button type="button" class="kt-apply" data-kt-apply="'+report.rows.indexOf(r)+'">应用参数</button>';
  }
  const mode=r=>[r.cut?'幅度 ≥'+r.cut+'%':'',r.gate?report.stock.gateName:''].filter(Boolean).join(' ＋ ')||'普通预测';
  const rate=(h,n)=>n?pct(h/n)+' ('+h+'/'+n+')':'— (0 次)';
  function render(){
    const {plan,bars,picks,best,gateInfo,regimes}=report;
    const span=indices=>bars[indices[0]][0]+' 至 '+bars[indices.at(-1)][0];
    const now=regimes.get(bars.at(-1)[0]);
    el('Periods').textContent=(report.partial?'阶段结果 · '+report.rows.length+' 组 · ':'')+
      '选参 '+span(plan.train)+'（'+plan.train.length+' 次） · 验证 '+span(plan.test)+'（'+plan.test.length+' 次） · 每 '+plan.stride+' 个交易日一次 · '+
      gateInfo+(now==null?(regimes.size?'，最新同日指数缺失':''):now>0?'，当前在均线上方':now<0?'，当前在均线下方':'，当前位于均线');
    el('Cards').innerHTML=picks.map(r=>{
      const t=r.test,l=r.live;
      const small=t.n<20||t.nonN<10||t.up<5||t.down<5||t.skipped;
      const weak=t.n && t.accuracy<=t.baseline;
      const notes=[t.sameN!==t.n?'同日对照不完整':'',small?'样本偏少':'',weak?'未超过固定方向':'',t.sameN===t.n&&t.n&&t.accuracy<=t.matched?'同日未优于原参数':''].filter(Boolean);
      const signal=l?((l.sign?l.reason:'观望 · '+l.reason)+(l.change==null?'':'　'+(l.change>=0?'+':'')+pct(l.change))):'等待完整回测';
      const change=t.n&&t.sameN===t.n?(t.accuracy-t.matched)*100:null;
      return '<div class="kt-card'+(r===best?' kt-first':'')+'">'+
        '<div class="kt-caption"><strong>未来 '+r.days+' 天</strong><span>'+(r===best?(report.partial?'阶段首选':'选参首选'):'期限候选')+'</span></div>'+
        '<div class="kt-now" data-sign="'+(l?.sign||0)+'">'+signal+'</div>'+
        '<div class="kt-param"><span>历史 '+r.history+' 根 · T='+r.temperature+' · '+r.samples+' 条路径<br>'+mode(r)+'</span>'+applyButton(r)+'</div>'+
        '<div class="kt-metrics"><span>验证 <b>'+pct(t.accuracy)+'</b></span><span>选参 '+pct(r.train.accuracy)+'</span></div>'+
        '<div>有效信号 '+t.n+'/'+t.total+'　覆盖 '+pct(t.coverage)+'</div>'+
        '<div>看涨 '+rate(t.upHit,t.up)+'　看跌 '+rate(t.downHit,t.down)+'</div>'+
        '<div>非重叠 '+rate(t.nonHits,t.nonN)+'　固定方向 '+pct(t.baseline)+'</div>'+
        '<div>原参数同日 '+pct(t.matched)+(change==null?'':'　差值 '+(change>0?'+':'')+change.toFixed(1)+' 个百分点')+'</div>'+
        '<div class="kt-foot '+(notes.length?'kt-warn':'kt-ok')+'">'+(notes.join(' · ')||'验证高于固定方向与同日基准')+'</div></div>';
    }).join('')||'选参期有效样本不足，暂不推荐。';
    el('Summary').textContent=(report.partial?'查看已完成的 ':'查看全部 ')+report.rows.length+' 组参数与验证明细';
    el('Results').hidden=false;
    renderTable();
  }
  function renderTable(){
    if(!report)return;
    const rows=[...report.rows],order=el('Order').value;
    if(order==='test')rows.sort((a,b)=>(b.test.accuracy??-1)-(a.test.accuracy??-1));
    if(order==='error')rows.sort((a,b)=>(a.test.mape??Infinity)-(b.test.mape??Infinity));
    const filter=el('Mode').value;
    const shown=rows.filter(r=>(!+el('Term').value || r.days===+el('Term').value) &&
      (filter==='all'||filter===String(Number(!!r.cut)+2*Number(r.gate))));
    el('Rows').innerHTML=shown.map(r=>{
      const t=r.test;
      const cells=[r.history,r.days,r.temperature,r.samples,mode(r),pct(r.train.accuracy),pct(t.accuracy),t.n,pct(t.coverage),
        rate(t.upHit,t.up),rate(t.downHit,t.down),rate(t.nonHits,t.nonN),pct(t.original),pct(t.matched),pct(t.baseline),pct(t.mape),applyButton(r)];
      return '<tr class="'+(report.picks.includes(r)?'kt-pick':'')+'">'+cells.map(s=>'<td>'+s+'</td>').join('')+'</tr>';
    }).join('')||'<tr><td colspan="17">没有可用组合，请检查趋势日线。</td></tr>';
    stateButton();
  }
  el('Term').onchange=el('Mode').onchange=renderTable;
  el('Order').onchange=renderTable;
  el('Results').onclick=event=>{
    const b=event.target.closest('[data-kt-apply]');
    if(!b || !report || report.stock!==ctx || manual())return;
    const r=report.rows[Number(b.dataset.ktApply)];
    if(!r)return;
    apply(r,report.regimes.get(report.bars.at(-1)[0]));
    el('Panel').querySelectorAll('[data-kt-apply]').forEach(node=>{
      node.textContent=node.dataset.ktApply===b.dataset.ktApply?'已应用':'应用参数';
    });
    $('knRun').focus({preventScroll:true});
    $('knRun').scrollIntoView({block:'nearest'});
  };
  el('Csv').onclick=()=>{
    if(!report)return;
    const {stock,plan,bars,rows,picks}=report;
    const fields=['代码','复权','数据截至','间隔','选参首日','选参末日','验证首日','验证末日','期限候选','历史','未来','温度','路径','门槛%',stock.gateName,
      '选参信号','选参命中率','验证信号','验证总日期','覆盖率','验证命中率','看涨命中率','看跌命中率','看涨数','看涨命中','看跌数','看跌命中','固定方向基准','原参数全期','原参数同日','同日数','非重叠命中率','非重叠命中','非重叠数','价格误差','不变基准误差','收平数','无效数','观望数','候选当前方向','当前模拟变化'];
    const lines=rows.map(r=>{
      const t=r.test;
      return [stock.symbol,stock.adjust==='1'?'前复权':'不复权',bars.at(-1)[0],plan.stride,
        ...[plan.train[0],plan.train.at(-1),plan.test[0],plan.test.at(-1)].map(i=>bars[i][0]),
        picks.includes(r)?'是':'否',r.history,r.days,r.temperature,r.samples,r.cut,r.gate?'是':'否',r.train.n,pct(r.train.accuracy),
        t.n,t.total,pct(t.coverage),pct(t.accuracy),pct(t.bull),pct(t.bear),t.up,t.upHit,t.down,t.downHit,pct(t.baseline),pct(t.original),pct(t.matched),t.sameN,
        pct(t.nonAcc),t.nonHits,t.nonN,pct(t.mape),pct(t.naive),t.flat,t.skipped,t.abstain,r.live?(r.live.sign?r.live.reason:'观望'):'',pct(r.live?.change)];
    });
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff'+[fields,...lines].map(row=>row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.download='Kronos-回测-'+(stock.isIndex?stock.name:stock.symbol.slice(2))+'-'+bars.at(-1)[0]+'.csv';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };
  return {
    update, connected, stateButton,
    async waitForBatch(){if(pending)await pending.catch(()=>{});},
    clearSelection(){el('Panel').querySelectorAll('[data-kt-apply]').forEach(b=>b.textContent='应用参数');}
  };
}
