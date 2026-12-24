'use strict';

// Identical forecast dates across histories. Leave at least 20 unscored bars
// between the two sets so that all tuning labels predate validation inputs.
const kronosGrid = (() => {
  const days = [5, 10, 20], histories = [60, 120, 240, 400], counts = [1, 3, 5];
  const combos = n => Array.from({length: 31}, (_,i) => countsOf(i + 1)).filter(c => c.length === n);
  function countsOf(mask) {
    return [0,1,2,3,4].filter(i => mask & (1 << i));
  }
  const subsets = counts.map(combos);

  function plan(bars) {
    const last = bars.length - 21;
    const afterRelease = bars.findIndex(row => row[0] >= '2025-09-10');
    if (afterRelease < 0) return null;
    for (const history of [...histories].reverse()) {
      for (let stride=5; stride>=1; stride--) {
        const gap = Math.ceil(20 / stride);
        const first = last - (54 + gap) * stride;
        if (first < history-1 || first < afterRelease) continue;
        const train = Array.from({length:30}, (_,i) => first + i * stride);
        const test = Array.from({length:25}, (_,i) => last - (24-i) * stride);
        const lengths = histories.filter(h => h <= history);
        return {train, test, lengths, stride, first, last};
      }
    }
    return null;
  }

  function batches(plan) {
    const tasks = [];
    for (const history of plan.lengths) {
      for (const dates of [plan.train, plan.test]) {
        for (let i=0; i<dates.length; i+=6) {
          const origins=dates.slice(i,i+6);
          tasks.push({history, origins, from:origins[0]-history+1, to:origins.at(-1)+1});
        }
      }
    }
    return tasks;
  }

  function validate(reply, symbol, task, bars) {
    const valid = reply?.engine === 'Kronos-base' && reply.symbol === symbol &&
      reply.history === task.history && Array.isArray(reply.dates) && Array.isArray(reply.closes) &&
      reply.dates.length === task.origins.length && reply.closes.length === task.origins.length &&
      task.origins.every((origin,i) => {
        const paths=reply.closes[i];
        return reply.dates[i] === bars[origin][0] && Array.isArray(paths) && paths.length === 5 &&
          paths.every(p => Array.isArray(p) && p.length===3 && p.every(Number.isFinite));
      });
    if (!valid) throw Error('回测返回的数据与当前股票或日期不符，请重新回测。');
    return reply.closes;
  }

  // Each origin has equal weight. Subsets estimate the expected performance of
  // sampling 1 or 3 paths, never multiplying the number of independent dates.
  function score(bars, map, origins, di, si) {
    const groups = subsets[si];
    let up=0, down=0, upHit=0, downHit=0, actualUp=0, valid=0, flat=0, err=0, naive=0;
    for (const i of origins) {
      const current=bars[i][4], target=bars[i+days[di]][4];
      const paths=map.get(i);
      if (!paths || paths.some(p=>p[di]<=0)) continue;
      valid++;
      naive+=Math.abs(current/target-1);
      if (target===current) flat++;
      else if (target>current) actualUp++;
      for (const indices of groups) {
        const predicted=indices.reduce((sum,j)=>sum+paths[j][di],0)/indices.length;
        err+=Math.abs(predicted/target-1)/groups.length;
        if (target===current) continue;
        if (predicted>current) {up++; if (target>current) upHit++;}
        if (predicted<current) {down++; if (target<current) downHit++;}
      }
    }
    const n=valid-flat;
    return {
      n, flat, skipped:origins.length-valid, hits:(upHit+downHit)/groups.length,
      accuracy:n?(upHit+downHit)/groups.length/n:null,
      bull:up?upHit/up:null, bear:down?downHit/down:null,
      up:up/groups.length, down:down/groups.length, actualUp,
      baseline:n?Math.max(actualUp,n-actualUp)/n:null,
      mape:valid?err/valid:null, naive:valid?naive/valid:null
    };
  }

  function compare(a,b) {
    // Validation results must never enter the sort, including tie breakers.
    const eligible = r => r.train.n>=20 && r.train.skipped===0;
    return Number(eligible(b))-Number(eligible(a)) ||
      ((b.train.accuracy??-1)-(a.train.accuracy??-1)) ||
      ((a.train.mape??Infinity)-(b.train.mape??Infinity)) ||
      b.samples-a.samples || a.history-b.history || a.days-b.days;
  }

  function rank(bars, plan, forecasts) {
    const rows=[];
    for (const history of plan.lengths) {
      const map=forecasts.get(history);
      for (let di=0;di<days.length;di++) {
        for (let si=0;si<counts.length;si++) {
          rows.push({history, days:days[di], samples:counts[si],
            train:score(bars,map,plan.train,di,si), test:score(bars,map,plan.test,di,si)});
        }
      }
    }
    rows.sort(compare);
    const picks=days.map(d=>rows.find(r=>r.days===d && r.train.n>=20 && !r.train.skipped)).filter(Boolean);
    return {rows, picks, best:rows.find(r=>picks.includes(r))};
  }
  return {plan,batches,rank,validate,score};
})();
if(typeof module!=='undefined') module.exports=kronosGrid;

function createKronosTuner({$, api, ping, fetchStockHistory, stockClock, manual, apply}) {
  const el = id => $('kt'+id), auto = el('Auto'), action = el('Action');
  const pct = n => n == null ? '—' : (100*n).toFixed(1)+'%';
  const label = (text, error=false) => {
    el('Status').textContent=text;
    el('Status').dataset.error=error?'1':'0';
  };
  const pref='kronos.auto.v2', prefix='kronos.grid.2.';
  try {auto.checked=localStorage.getItem(pref)!=='off';} catch {}
  let ctx, current, pending, report, timer, paused=false;
  function save(key, entry) {
    try {
      // Keep only this module's recent stocks. Never evict unrelated storage.
      const own=Object.keys(localStorage).filter(k=>k.startsWith(prefix) && k!==key);
      if(own.length>=12) {
        own.sort((a,b)=>JSON.parse(localStorage[a]).time-JSON.parse(localStorage[b]).time);
        own.slice(0,own.length-11).forEach(k=>localStorage.removeItem(k));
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
    paused=false;
    report=null;
    el('Results').hidden=el('Progress').hidden=true;
    el('All').open=false;
    el('Rows').replaceChildren();
    el('Cards').replaceChildren();
    stateButton();
    if(!ctx.ready) return label('参数回测仅适用于有足够日线的个股。');
    if(!auto.checked)return label('自动回测已关闭，可手动开始。');
    label('正在准备 '+ctx.name+' 的历史回测…');
    timer=setTimeout(()=>start(),750);
  }
  function connected(health) {
    if(health.backtest!==1) {
      if(!current)label('检测到旧版助手。请退出原窗口，下载并启动 v2 后再检查连接。',true);
    } else {
      if(ctx?.ready && !paused && auto.checked && !current && (!report||report.partial))start();
    }
  }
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
  async function request(task, body) {
    for (let i=0; i<240; i++) {
      if(current!==task)return;
      if(manual() || pending){
        el('Time').textContent='等待本机空闲';
        await wait(800);
        continue;
      }
      // Only one short batch at a time. Leave the engine available to a
      // manual forecast between batches, even after a switch or cancellation.
      const post=fetch(api+'/backtest',{method:'POST',headers:{'Content-Type':'application/json','X-Kronos':'1'},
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
    report=null;paused=false;
    el('Results').hidden=el('Progress').hidden=true;
    stateButton();
    label('正在连接本机助手…');
    try {
      const health=await ping();
      if(current!==task)return;
      if(health.backtest!==1)throw Error('旧版助手仅支持推演。请退出原窗口，下载并启动 v2 后再检查连接。');
      let bars=stock.bars;
      if(bars.length<710){
        label('正在补取历史日线…');
        try {
          const signal=AbortSignal.any([task.controller.signal,AbortSignal.timeout(11000)]);
          const more=await fetchStockHistory(stock.symbol,stock.adjust,720,signal);
          const full=kronosTools.prepare(more.bars,stockClock(),720).history;
          const end=bars.at(-1), tail=full.at(-1);
          if(full.length>bars.length && tail[0]===end[0] && tail[4]===end[4])bars=full;
        } catch {} // Keep the chart's verified history if this source has a cap.
      }
      if(current!==task)return;
      const firstPositive=bars.findLastIndex(row=>row.slice(1).some(v=>!Number.isFinite(v)||v<=0));
      bars=bars.slice(firstPositive+1);
      const plan=kronosGrid.plan(bars);
      if(!plan)throw Error('可用日线不足。至少需要 154 根连续有效日 K，且 2025-09-10 起至少有 95 根。');
      plan.lengths=plan.lengths.filter(h=>h<=stock.history.length);
      const tasks=kronosGrid.batches(plan);
      const key=prefix+stock.symbol+'.'+stock.adjust;
      const hash=await fingerprint([bars,plan.lengths]);
      if(current!==task)return;
      let cache={hash,time:Date.now(),items:[]};
      if(!force && hash){
        try{
          const old=JSON.parse(localStorage.getItem(key));
          if(old?.hash===hash && Array.isArray(old.items))cache=old;
        }catch{}
      }
      const forecasts=new Map(plan.lengths.map(h=>[h,new Map()]));
      const progress=el('Progress');
      progress.max=plan.lengths.length*55;
      progress.value=0;progress.hidden=false;
      let computed=0,done=0;
      const started=Date.now();
      el('Order').value='train';
      el('All').open=false;
      for(const [i,chunk] of tasks.entries()){
        if(current!==task)return;
        let result;
        if(cache.items[i]){
          try {result=kronosGrid.validate(cache.items[i],stock.symbol,chunk,bars);}catch{}
        }
        if(!result){
          label(stock.name+' · '+(plan.lengths.length*9)+' 组参数 · 正在回测 '+chunk.history+' 根历史日 K');
          el('Time').textContent=done+' / '+progress.max+' 个窗口 · '+(computed?
            '预计还需 '+Math.max(1,Math.ceil((Date.now()-started)/computed*(progress.max-done)/60000))+' 分钟':'首次运行可能需要数分钟');
          const raw=await request(task,{symbol:stock.symbol, history:chunk.history,
            stride:plan.stride, bars:bars.slice(chunk.from,chunk.to)});
          if(current!==task)return;
          result=kronosGrid.validate(raw,stock.symbol,chunk,bars);
          cache.items[i]=raw;cache.time=Date.now();
          if(hash)save(key,cache);
          computed+=chunk.origins.length;
        }
        chunk.origins.forEach((pos,j)=>forecasts.get(chunk.history).set(pos,result[j]));
        done+=chunk.origins.length;
        progress.value=done;
        if(done<progress.max && done%55===0 && current===task){
          const complete=plan.lengths.slice(0,done/55);
          report={...kronosGrid.rank(bars,{...plan,lengths:complete},forecasts),bars,plan,stock,partial:true};
          render();
        }
      }
      const answer=kronosGrid.rank(bars,plan,forecasts);
      report={...answer,bars,plan,stock};
      label(stock.name+' · '+(stock.adjust==='1'?'前复权':'不复权')+' · '+answer.rows.length+' 组'+
        (computed?'回测完成':'已从本机缓存恢复')+' · 截至 '+bars.at(-1)[0]);
      progress.hidden=true;
      el('Time').textContent=computed?'本次用时 '+Math.round((Date.now()-started)/1000)+' 秒':'';
      render();
    } catch(e) {
      if(current!==task)return;
      el('Time').textContent='';
      el('Progress').hidden=true;
      if(report?.partial)paused=true;
      label(e instanceof TypeError||e.name==='TimeoutError'||e.name==='SyntaxError'?
        '未能连接本机助手。请启动 Windows 助手 v2 后检查连接，或使用助手打开的本机页面。':e.message,true);
    } finally {
      if(current===task){current=null;stateButton();}
    }
  }
  function applyButton(r) {
    return '<button type="button" class="kt-apply" data-kt-apply="'+report.rows.indexOf(r)+'">应用参数</button>';
  }
  function render() {
    const {plan,bars,picks,best}=report;
    const span=indices=>bars[indices[0]][0]+' 至 '+bars[indices.at(-1)][0];
    el('Periods').textContent=(report.partial?'阶段结果，仅含已完成的 '+report.rows.length+' 组 · ':'')+'选参 '+span(plan.train)+'（30 次） · 验证 '+span(plan.test)+
      '（25 次） · 每 '+plan.stride+' 个交易日一次'+(plan.lengths.length<4?' · 日线较短，仅测 '+plan.lengths.join('/')+' 根历史':'');
    el('Cards').innerHTML=picks.map(r=>{
      const t=r.test;
      const usable=t.n>=20 && !t.skipped;
      const delta=Math.round((t.accuracy-t.baseline)*1000)/10;
      const note=!usable?'有效样本不足':delta>0?'高于固定方向 '+delta.toFixed(1)+' 个百分点':'未超过固定方向基准';
      const fixed=t.n?(t.actualUp>=t.n/2?'固定看涨':'固定看跌'):'固定方向';
      return '<div class="kt-card'+(r===best?' kt-first':'')+'">'+
        '<div class="kt-caption"><strong>未来 '+r.days+' 天</strong><span>'+(r===best?(report.partial?'阶段首选':'选参首选'):'期限候选')+'</span></div>'+
        '<div class="kt-param">历史 '+r.history+' 根 · '+r.samples+' 条路径'+applyButton(r)+'</div>'+
        '<div class="kt-metrics"><span>验证 <b>'+pct(t.accuracy)+'</b></span><span>选参 '+pct(r.train.accuracy)+'</span></div>'+
        '<div>看涨命中 '+pct(t.bull)+'　看跌命中 '+pct(t.bear)+'</div>'+
        '<div>'+fixed+' '+pct(t.baseline)+'　验证 '+t.n+' 个日期</div>'+
        '<div class="kt-foot '+(usable && delta>0?'kt-ok':'kt-warn')+'">'+note+'</div></div>';
    }).join('') || '有效行情样本不足，暂不推荐。';
    el('Summary').textContent=(report.partial?'查看已完成的 ':'查看全部 ')+report.rows.length+' 组参数与验证明细';
    el('Results').hidden=false;
    renderTable();
  }
  function renderTable() {
    if(!report)return;
    const rows=[...report.rows], order=el('Order').value;
    if(order==='test')rows.sort((a,b)=>(b.test.accuracy??-1)-(a.test.accuracy??-1));
    if(order==='error')rows.sort((a,b)=>(a.test.mape??Infinity)-(b.test.mape??Infinity));
    el('Rows').innerHTML=rows.map(r=>{
      const t=r.test;
      const cells=[r.history,r.days,r.samples,pct(r.train.accuracy),pct(t.accuracy),t.n,
        pct(t.bull),pct(t.bear),pct(t.baseline),pct(t.mape),applyButton(r)];
      return '<tr class="'+(report.picks.includes(r)?'kt-pick':'')+'">'+cells.map(s=>'<td>'+s+'</td>').join('')+'</tr>';
    }).join('');
    stateButton();
  }
  el('Order').onchange=renderTable;
  el('Results').onclick=event=>{
    const b=event.target.closest('[data-kt-apply]');
    if(!b || !report || report.stock!==ctx || manual())return;
    const r=report.rows[Number(b.dataset.ktApply)];
    if(!r)return;
    apply(r);
    el('Panel').querySelectorAll('[data-kt-apply]').forEach(node=>{
      node.textContent=node.dataset.ktApply===b.dataset.ktApply?'已应用':'应用参数';
    });
    $('knRun').focus({preventScroll:true});
    $('knRun').scrollIntoView({block:'nearest'});
  };
  el('Csv').onclick=()=>{
    if(!report)return;
    const {stock,plan,bars,rows,picks}=report;
    const fields=['代码','复权','数据截至','间隔','选参首日','选参末日','验证首日','验证末日','候选','历史','未来','路径',
      '选参日期数','选参命中率','验证日期数','验证命中率','验证看涨命中率','验证看跌命中率','验证平均看涨次数','验证平均看跌次数','实际上涨次数','实际下跌次数','固定方向基准','验证价格误差','不变基准误差','收平数','无效数'];
    const lines=rows.map(r=>{
      const t=r.test;
      return [stock.symbol,stock.adjust==='1'?'前复权':'不复权',bars.at(-1)[0],plan.stride,
        ...[plan.train[0],plan.train.at(-1),plan.test[0],plan.test.at(-1)].map(i=>bars[i][0]),
        picks.includes(r)?'是':'否',r.history,r.days,r.samples,r.train.n,pct(r.train.accuracy),t.n,pct(t.accuracy),
        pct(t.bull),pct(t.bear),t.up,t.down,t.actualUp,t.n-t.actualUp,pct(t.baseline),pct(t.mape),pct(t.naive),t.flat,t.skipped];
    });
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff'+[fields,...lines].map(row=>row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.download='Kronos-回测-'+stock.symbol.slice(2)+'-'+bars.at(-1)[0]+'.csv';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };
  return {
    update, connected, stateButton,
    async waitForBatch(){if(pending)await pending.catch(()=>{});},
    clearSelection(){el('Panel').querySelectorAll('[data-kt-apply]').forEach(b=>b.textContent='应用参数');}
  };
}
