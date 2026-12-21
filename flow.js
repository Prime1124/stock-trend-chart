'use strict';

function createFlowScreen(sources) {
  const {stockClock,stockMarketOpen,stockButton,tone,pct,esc}=sources;
  const {names,defaults}=flowRules;
  const el=key=>document.getElementById('mf'+key);
  const status=text=>{el('Status').textContent=text;};
  const {scan,time}=createFlowData(sources,status);
  const query=new URLSearchParams(location.search);
  const parse=text=>[...new Set(text.trim().split(/[，,、\s]+/).filter(Boolean))];
  const valid=list=>list.length<=100 && list.every(c=>/^[036]\d{5}$/.test(c));
  const fmt=x=>x.toFixed(2);
  const price=x=>Number(x.toFixed(3)).toFixed(Math.abs(x*100-Math.round(x*100))>1e-6?3:2);
  const ids=Object.keys(names);
  let codes=parse(query.get('codes')||'');
  if(!valid(codes)) codes=[];
  el('Codes').value=codes.join(',');
  let model=ids.includes(query.get('model'))?query.get('model'):'all';
  let active=false,task,lastCheck=0,snapshot,shown=[],limit=40;
  const options={
    low:['低位上限','%',[20,30,40,50,60]],
    volume:['放量倍数','倍',[1.5,2,2.5,3,4]],
    body:['阳线实体下限','%',[1,2,3,4,5,6,7]],
    days:['调整期限','日',[3,5,7,10,13]],
    shrink:['缩量上限','%',[40,50,60,70,80,90]],
    band:['M2 平台振幅','%',[5,8,10,12,15,20]],
    wick:['M3 上影 / 实体','倍',[1,1.5,2,2.5,3]],
    drop:['M3 下杀幅度','%',[2,3,4,5,6,7]],
    recover:['M3 收回跌幅','%',[50,60,70,80,90,100]],
    minutes:['M3 分时窗口','分钟',[10,15,20,30,45,60]]
  };
  const params={...defaults};
  for(const [key,[label,unit,values]] of Object.entries(options)) {
    const field=document.createElement('label'),select=document.createElement('select');
    select.name=key;
    for(const v of values) select.add(new Option(v+' '+unit,v));
    if(values.includes(+query.get(key))) params[key]=+query.get(key);
    select.value=params[key];
    field.append(label,select);
    el('Params').append(field);
  }
  for(const key of ['all',...ids]) {
    const b=document.createElement('button');
    b.type='button';b.value=key;
    b.innerHTML='<span>'+(key==='all'?'全部':key)+'</span><b>—</b><small>'+(names[key]||'按股票去重')+'</small>';
    b.onclick=()=>{model=key;limit=40;render();};
    el('Tabs').append(b);
  }
  const clock=i=>{
    const m=i+(i<=120?570:660);
    return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  };
  function explain(h) {
    if(h.id==='M1') return '实体中点 '+price(h.level)+' 元 · 今日量为放量日的 '+fmt(h.ratio)+'%';
    if(h.id==='M2') return '平台振幅 '+fmt(h.band)+'% · 突破 '+price(h.level)+' 元';
    if(h.id==='M3') return '再次放量 '+h.b.d+' · 上影试盘 '+h.probes.join('、')+' · '+
      clock(h.bounce.from)+' 下探至 '+fmt(h.bounce.trough)+' 元（下跌 '+fmt(h.bounce.drop)+'%），'+
      clock(h.bounce.to)+' 已收回跌幅的 '+fmt(h.bounce.recover)+'%';
    return h.b.d+' 再放量 '+fmt(h.b.multiple)+' 倍 · 中点 '+price(h.a.mid)+' → '+price(h.b.mid)+
      ' 元 · 两段均量占各自放量日的 '+fmt(h.firstRatio)+'%、'+fmt(h.ratio)+'%';
  }
  function chart(bars,h) {
    const part=bars.slice(Math.max(0,h.a.i-5)), step=560/part.length;
    const top=Math.max(...part.map(b=>b.h)),bottom=Math.min(...part.map(b=>b.l));
    const y=x=>24+132*(top-x)/Math.max(.01,top-bottom);
    const volume=Math.max(...part.map(b=>b.v));
    let svg='<svg viewBox="0 0 560 228" role="img" aria-label="放量起点至今日的日线和成交量">';
    part.forEach((b,i)=>{
      const x=(i+.5)*step,col=b.c>=b.o?'#ff868e':'#5bd1ba',width=Math.min(18,step*.62);
      svg+='<g stroke="'+col+'"><title>'+b.d+'　开 '+fmt(b.o)+'　收 '+fmt(b.c)+'</title>'+
        '<path d="M'+x+' '+y(b.h)+'V'+y(b.l)+'"/><path stroke-width="'+width+'" d="M'+x+' '+y(Math.max(b.c,b.o))+
        'v'+Math.max(1,Math.abs(y(b.o)-y(b.c)))+' M'+x+' 220v-'+(b.v/volume*47)+'"/></g>';
      if (b.d===h.a.d || b.d===h.b?.d || h.probes?.includes(b.d)) svg+='<circle cx="'+x+'" cy="11" r="5" fill="'+
        (h.probes?.includes(b.d)?'#b6a2ff':'#f1c171')+'"/>';
    });
    if(h.level) svg+='<path d="M0 '+y(h.level)+'H560" stroke="#ffd782" stroke-dasharray="6 5"/>';
    return svg+'</svg><small>'+part[0].d+' 至 '+part.at(-1).d+' · 金点为放量日'+
      (h.probes?'，紫点为试盘日':'，虚线为'+(h.id==='M2'?'突破价':'支撑中点')+' '+price(h.level))+'</small>';
  }
  function hits(row) {return row.hits.filter(h=>model==='all'||model===h.id);}
  function card(row) {
    const {q,fallback,bars}=row;
    return '<div class="mf-hit" data-adjustment="'+(fallback?'0':'1')+'"><div>'+
      stockButton(q.symbol,q.name)+' <small>'+q.symbol.slice(2)+'</small><p class="'+tone(q.changePercent)+'">'+
      fmt(q.price)+'　'+pct(q.changePercent)+'</p><small>'+time(q)+' · '+(fallback?'不复权':'前复权')+'</small></div><div>'+
      hits(row).map(h=>'<div class="mf-signal" data-model="'+h.id+'"><strong>'+h.id+' '+names[h.id]+'</strong>　'+
        '<small>'+h.a.d+' 首次放量 '+fmt(h.a.multiple)+' 倍 · 60 日位置 '+fmt(h.a.position)+'% · '+
        (h.id==='M4'?'二次放量后':'放量后')+'第 '+h.days+' 天</small><p>'+explain(h)+'</p>'+
        '<details data-key="'+q.symbol+h.id+'"><summary>核对日线与成交量</summary>'+chart(bars,h)+'</details></div>').join('')+
      '</div></div>';
  }
  function render() {
    const s=snapshot;
    el('Summary').textContent='低位 ≤ '+params.low+'% · 放量 ≥ '+params.volume+' 倍 · '+params.days+' 日内';
    for (const b of el('Tabs').children) {
      b.setAttribute('aria-pressed',String(b.value===model));
      b.querySelector('b').textContent=s?s.rows.filter(r=>b.value==='all'||r.hits.some(h=>h.id===b.value)).length:'—';
    }
    shown=s?s.rows.filter(r=>hits(r).length).sort((a,b)=>a.q.symbol.localeCompare(b.q.symbol)):[];
    el('Export').disabled=!!task || !s?.done || !shown.length;
    el('More').hidden=shown.length<=limit;
    el('Pending').hidden=!s?.pending.length || !['all','M3'].includes(model);
    const box=el('Results');
    if(!s) {
      el('Coverage').textContent='首次扫描需要加载日线，结果会分批显示。也可输入股票代码单独核对。';
      box.replaceChildren();
      return;
    }
    const {excluded,missing,late}=s.counts;
    el('Coverage').textContent=s.date+(s.closed?' 收盘快照':' 盘中试算，待收盘确认')+' · '+(s.custom?'指定股票':'沪深 A 股')+
      ' '+s.total+' · 已核对 '+s.checked+' · 备用日线 '+s.fallback+' · 日线缺失或中断 '+s.failed+
      ' · 历史不足 '+s.short+' · 报价缺失或延迟 '+(missing+late)+' · 排除 '+excluded;
    const miss=({q,reason,fallback})=>'<p class="mf-miss" data-adjustment="'+(fallback?'0':'1')+'">'+
      stockButton(q.symbol,q.name)+' '+q.symbol.slice(2)+'　'+esc(reason)+'</p>';
    const reasons=model==='all'?s.misses.map(miss).join(''):'';
    el('Pending').querySelector('summary').textContent='M3 分时待核对 · '+s.pending.length+' 只，未计入 M3';
    el('Pending').querySelector('div').innerHTML=s.pending.map(r=>miss({...r,reason:'两次试盘 '+r.candidate.probes.join('、')})).join('');
    const opened=new Set([...box.querySelectorAll('details[open]')].map(d=>d.dataset.key));
    const empty=!s.done?(task?'正在核对，结果将分批显示。':'扫描未完成。'):
      model==='all'?'已核对股票中暂无符合条件的标的。':'该模型暂无命中，可切换到全部。';
    box.innerHTML=shown.slice(0,limit).map(card).join('')+reasons+(!shown.length&&!reasons?'<p class="mf-miss">'+empty+'</p>':'');
    for(const d of box.querySelectorAll('details')) d.open=opened.has(d.dataset.key);
  }
  function cancel() {
    task?.abort();
    task=null;
    el('Stop').hidden=el('Meter').hidden=true;
    if(snapshot) snapshot.done=false;
  }
  function pause() {
    cancel();
    status('已暂停 · 仅保留已核对结果');
    render();
  }
  async function refresh() {
    if(!active || document.hidden || task) return;
    const run=new AbortController();
    task=run;
    el('Stop').hidden=false;
    el('Export').disabled=true;
    el('Issue').textContent='';
    status(snapshot?'正在更新 · 下方为上次快照':'核对交易日…');
    try {
      const s=await scan(codes,{...params},run.signal,result=>{
        if(task!==run) return;
        snapshot=result;
        const meter=el('Meter');
        meter.max=Math.max(1,result.usable.length);
        meter.value=result.checked+result.failed+result.short;
        meter.hidden=false;
        render();
      });
      run.signal.throwIfAborted();
      const issues=[];
      if(s.counts.missing+s.counts.late+s.failed) issues.push('部分覆盖，缺失数据已跳过');
      if(s.custom && s.counts.excluded) issues.push('已排除 ST、退市整理或无成交股票');
      if(s.date!==stockClock().slice(0,10)) issues.push('显示最近可用交易日');
      if(s.pending.length) issues.push('部分 M3 候选分时不完整');
      el('Issue').textContent=issues.join(' · ');
      status('已完成 · 指数时间 '+stockClock(s.indexAt).slice(11,19)+' 北京时间');
    } catch(error) {
      if(run.signal.aborted) return;
      run.abort();
      if(snapshot) snapshot.done=false;
      status(snapshot?'未完成 · 仅显示旧快照或部分结果':'暂无有效快照');
      el('Issue').textContent=(error.message==='Failed to fetch'?'无法连接行情接口':error.message)+'。请重试或查指定股票。';
    } finally {
      if(task===run) {
        task=null;
        el('Stop').hidden=el('Meter').hidden=true;
        lastCheck=Date.now();
        render();
      }
    }
  }
  function start(list) {
    cancel();
    codes=list;
    el('Codes').value=codes.join(',');
    snapshot=null;
    limit=40;
    render();
    refresh();
  }
  el('Scope').onsubmit=e=>{
    e.preventDefault();
    const list=parse(el('Codes').value);
    if(!list.length || !valid(list)) {
      el('Issue').textContent='请输入 1–100 个沪深 A 股六位代码，用逗号或空格分隔。';
      return;
    }
    start(list);
  };
  el('All').onclick=()=>start([]);
  el('Stop').onclick=()=>{el('Auto').checked=false;pause();};
  el('Params').onchange=e=>{
    params[e.target.name]=+e.target.value;
    start(codes);
  };
  el('Reset').onclick=()=>{
    Object.assign(params,defaults);
    for(const control of el('Params').querySelectorAll('select')) control.value=params[control.name];
    model='all';
    start(codes);
  };
  el('More').onclick=()=>{limit+=40;render();};
  el('Copy').onclick=async()=>{
    const url=new URL('?view=flow',location.href);
    if(model!=='all') url.searchParams.set('model',model);
    if(codes.length) url.searchParams.set('codes',codes.join(','));
    for(const [key,v] of Object.entries(params)) if(v!==defaults[key]) url.searchParams.set(key,v);
    try {
      await navigator.clipboard.writeText(url.href);
      el('Copy').textContent='网址已复制';
      setTimeout(()=>{el('Copy').textContent='复制网址';},2000);
    } catch {window.prompt('复制筛选网址',url.href);}
  };
  el('Export').onclick=()=>{
    if(task||!snapshot?.done||!shown.length) return;
    const lines=[['交易日','时间','状态','代码','股票','当前价','日线','模型','首次放量','倍数','60日位置(%)','调整天数','判定依据','参数']];
    const settings=Object.entries(options).map(([key,[label,unit]])=>label+params[key]+unit).join(' · ');
    for(const r of shown) for(const h of hits(r)) lines.push([snapshot.date,time(r.q),snapshot.closed?'收盘':'盘中试算',
      r.q.symbol.slice(2),r.q.name,r.q.price,r.fallback?'不复权':'前复权',h.id+' '+names[h.id],h.a.d,fmt(h.a.multiple),
      fmt(h.a.position),h.days,explain(h),settings]);
    const cell=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download='资金痕迹-'+snapshot.date+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  el('Auto').onchange=()=>{if(el('Auto').checked) refresh();};
  document.addEventListener('visibilitychange',()=>{
    if(!active || !el('Auto').checked) return;
    if(document.hidden && task) pause();
    else if(!document.hidden) refresh();
  });
  setInterval(()=>{
    if(!active || !el('Auto').checked || Date.now()-lastCheck<30000) return;
    const now=stockClock(),clock=now.slice(11,16);
    if(stockMarketOpen(now) || (clock>='15:00' && clock<='15:10' && !snapshot?.closed)) refresh();
  },3000);
  return {
    open() {
      active=true;
      document.querySelector('[data-open-view="flow"]').scrollIntoView({block:'nearest',inline:'nearest'});
      render();
      refresh();
    },
    leave(){active=false;if(task) pause();}
  };
}
