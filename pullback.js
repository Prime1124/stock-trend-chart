'use strict';

function createPullbackScreen(sources) {
  const {stockClock,stockMarketOpen,stockButton,tone,pct,esc}=sources;
  const el=k=>document.getElementById('pb'+k);
  const status=s=>{el('Status').textContent=s;};
  const {scan,evaluate,time}=createBaseVolumeData(sources,status,pullbackRules);
  const query=new URLSearchParams(location.search);
  const parse=s=>[...new Set(s.trim().split(/[，,、\s]+/).filter(Boolean))];
  const valid=list=>list.length<=100 && list.every(c=>/^[036]\d{5}$/.test(c));
  const fmt=n=>n.toFixed(2);
  const vol=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 手';
  const models=Object.keys(pullbackRules.labels);
  const tail=()=>el('Tail').value==='22';
  let codes=parse(query.get('codes')||'');
  if (!valid(codes)) codes=[];
  el('Codes').value=codes.join(',');
  if (query.get('tail')==='any') el('Tail').value='any';
  let active=false,task,lastCheck=0,snapshot,shown=[];
  let stage=models.includes(query.get('model'))?query.get('model'):'all';

  // Fixed historical cohorts. Live stock filters never change their sample sizes.
  const history={
    '22':[[2054,961,962,928],[1368,653,628,629],[428,194,205,198]],
    any:[[66569,31077,30340,29206],[45161,21004,20503,19835],[13865,6246,6084,5866]]
  };
  function renderHistory() {
    el('HistoryScope').textContent=tail()?'要求 .22 尾数':'不限尾数';
    el('History').tBodies[0].innerHTML=history[el('Tail').value].map(([n,...wins],i)=>
      '<tr data-model="'+models[i]+'"><th>'+models[i]+'</th><td>'+n.toLocaleString('zh-CN')+'</td>'+
      wins.map(k=>'<td>'+fmt(100*k/n)+'%</td>').join('')+'</tr>').join('');
  }
  for (const key of ['all',...models]) {
    const btn=document.createElement('button');
    btn.value=key;
    btn.innerHTML='<span>'+(key==='all'?'全部':key)+'</span><b>—</b><small>'+
      esc(pullbackRules.labels[key]||'三个模型合计')+'</small>';
    btn.onclick=()=>{stage=key;render();};
    el('Tabs').append(btn);
  }
  function card({q,h}) {
    const {model,anchor,t,y,hits,days,ratio}=h;
    const tag=hits.length?hits.join(' · '):'无 .22 尾数';
    const metric=(label,value)=>'<span>'+label+'<b>'+value+'</b></span>';
    return '<div class="pb-hit" data-model="'+model+'"><div>'+
      stockButton(q.symbol,q.name)+'　<small>'+q.symbol.slice(2)+'</small>'+
      '<p class="'+tone(q.changePercent)+'">'+fmt(t.c)+'　'+pct(q.changePercent)+'</p><small>'+tag+'</small></div>'+
      '<div><strong>'+model+'　'+fmt(ratio)+'%</strong><p>'+anchor.d+' 涨停</p><small>涨停后第 '+days+' 天 · '+time(q)+'</small></div>'+
      '<div class="pb-nums">'+metric('涨停价',fmt(anchor.c))+metric('涨停日最低',fmt(anchor.l))+metric('昨收',fmt(y.c))+
      metric('涨停日量',vol(anchor.v))+metric('今日量',vol(t.v))+metric('距最低价',fmt(t.c-anchor.l)+' 元')+'</div></div>';
  }

  function render() {
    const s=snapshot;
    const {rows,misses,failed,short}=s?evaluate(s):{rows:[],misses:[]};
    for (const b of el('Tabs').children) {
      b.setAttribute('aria-pressed',String(b.value===stage));
      b.querySelector('b').textContent=s?rows.filter(r=>b.value==='all'||r.h.model===b.value).length:'—';
    }
    for (const tr of el('History').tBodies[0].rows) tr.classList.toggle('pb-selected',tr.dataset.model===stage);
    shown=rows.filter(r=>stage==='all'||r.h.model===stage);
    el('Export').disabled=!s?.done||!!task||!shown.length;
    const box=el('Results');
    if (!s) {
      el('Coverage').textContent='输入代码可核对指定股票。不限尾数扫描需要加载更多日线。';
      box.textContent='';
      return;
    }
    const {excluded,missing,late}=s.counts;
    el('Coverage').textContent=s.date+(s.closed?' 收盘快照':' 盘中试算，待收盘确认')+' · '+(s.custom?'指定股票':'沪深 A 股')+
      ' '+s.total+' · 初筛排除 '+s.filtered+' · 已核对 '+(s.ready.length-failed-short)+' · 日线缺失 '+failed+
      ' · 历史不足 '+short+' · 报价缺失或延迟 '+(missing+late)+' · 排除 '+excluded;
    const reasons=stage==='all'?misses.map(({q,reason})=>'<p class="pb-miss">'+stockButton(q.symbol,q.name)+
      ' '+q.symbol.slice(2)+'　'+esc(reason)+'</p>').join(''):'';
    const msg=!s.done?(task?'正在核对日线…':'扫描未完成。'):stage!=='all'?'当前模型暂无匹配，可切换至全部。':
      tail()?'暂无符合 .22 条件的股票，可切换至不限尾数查看其他回踩。':'已核对股票中暂无符合条件的回踩。';
    box.innerHTML=shown.map(card).join('')+reasons+(!shown.length&&!reasons?'<p class="pb-miss">'+msg+'</p>':'');
  }
  function pause() {
    task?.abort();
    task=null;
    if (snapshot) snapshot.done=false;
    el('Meter').hidden=el('Stop').hidden=true;
    status('已暂停 · 下方仅保留已核对结果');
    render();
  }
  async function refresh() {
    if (!active || task || document.hidden) return;
    const run=new AbortController();
    task=run;
    el('Stop').hidden=false;
    el('Export').disabled=true;
    el('Issue').textContent='';
    status(snapshot?'正在更新 · 下方为上次快照':'核对交易日…');
    try {
      const s=await scan(codes,run.signal,result=>{
        if (task!==run) return;
        snapshot=result;
        const meter=el('Meter');
        meter.max=Math.max(1,result.usable.length);
        meter.value=result.ready.length;
        meter.hidden=false;
        render();
      },tail());
      run.signal.throwIfAborted();
      const report=evaluate(s);
      const issues=[];
      if (s.counts.missing+s.counts.late+report.failed>0) issues.push('部分覆盖，缺失数据未参与判断');
      if (s.counts.excluded && s.custom) issues.push('已排除 ST、退市整理或无成交股票');
      if (s.date!==stockClock().slice(0,10)) issues.push('显示最近可用交易日');
      el('Issue').textContent=issues.join(' · ');
      status('已完成 · '+(s.closed?'收盘快照':'盘中试算')+' · 指数时间 '+stockClock(s.indexAt).slice(11,19)+' 北京时间');
    } catch (e) {
      if (run.signal.aborted) return;
      run.abort();
      if (snapshot) snapshot.done=false;
      status(snapshot?'扫描未完成 · 仅显示上次快照或部分结果':'暂无有效快照');
      el('Issue').textContent=(e.message==='Failed to fetch'?'行情连接失败':e.message)+'。请重试或查指定股票。';
    } finally {
      if (task===run) {
        task=null;
        el('Stop').hidden=el('Meter').hidden=true;
        lastCheck=Date.now();
        render();
      }
    }
  }
  function start(list,model='all') {
    pause();
    codes=list;
    el('Codes').value=codes.join(',');
    snapshot=null;
    stage=model;
    render();
    refresh();
  }
  el('Scope').onsubmit=e=>{
    e.preventDefault();
    const list=parse(el('Codes').value);
    if (!list.length || !valid(list)) {
      el('Issue').textContent='请输入 1～100 个沪深 A 股六位代码，用逗号或空格分隔。';
      return;
    }
    start(list);
  };
  el('Tail').onchange=()=>{
    renderHistory();
    start(codes,stage);
  };
  el('All').onclick=()=>start([]);
  el('Stop').onclick=()=>{el('Auto').checked=false;pause();};
  el('Copy').onclick=async()=>{
    const url=new URL('?view=pullback',location.href);
    if (!tail()) url.searchParams.set('tail','any');
    if (stage!=='all') url.searchParams.set('model',stage);
    if (codes.length) url.searchParams.set('codes',codes.join(','));
    try {
      await navigator.clipboard.writeText(url.href);
      el('Copy').textContent='网址已复制';
      setTimeout(()=>{el('Copy').textContent='复制网址';},2000);
    } catch {window.prompt('复制当前条件和扫描范围的网址',url.href);}
  };
  el('Export').onclick=()=>{
    if (task || !snapshot?.done || !shown.length) return;
    const lines=[['交易日','时间','状态','代码','名称','模型','尾数命中','现价','昨收','涨停日','间隔天数','涨停价','涨停日最低','涨停日量(手)','今日量(手)','今日量占比(%)']];
    for (const {q,h} of shown) lines.push([snapshot.date,time(q),snapshot.closed?'收盘':'盘中试算',q.symbol.slice(2),q.name,
      h.model,h.hits.join(' '),h.t.c,h.y.c,h.anchor.d,h.days,h.anchor.c,h.anchor.l,h.anchor.v,h.t.v,h.ratio.toFixed(4)]);
    const cell=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download='涨停回踩-'+snapshot.date+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  el('Auto').onchange=()=>{if (el('Auto').checked) refresh();};
  document.addEventListener('visibilitychange',()=>{
    if (!active || !el('Auto').checked) return;
    if (document.hidden && task) pause();
    else if (!document.hidden) refresh();
  });
  setInterval(()=>{
    if (!active || !el('Auto').checked || Date.now()-lastCheck<30000) return;
    const now=stockClock(),clock=now.slice(11,16);
    if (stockMarketOpen(now) || (clock>='15:00' && clock<='15:10' && !snapshot?.closed)) refresh();
  },3000);
  return {
    open() {
      active=true;
      renderHistory();
      document.querySelector('[data-open-view="pullback"]').scrollIntoView({block:'nearest',inline:'nearest'});
      render();
      refresh();
    },
    leave(){active=false;if(task) pause();}
  };
}
