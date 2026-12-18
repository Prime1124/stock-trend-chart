'use strict';

function createBaseVolumeScreen(sources) {
  const {stockClock,stockMarketOpen,stockButton,tone,pct,esc}=sources;
  const {levels,filters}=baseVolumeRules;
  const el=k=>document.getElementById('bv'+k);
  const status=s=>{el('Status').textContent=s;};
  const {scan,evaluate,time}=createBaseVolumeData(sources,status);
  const query=new URLSearchParams(location.search);
  const parse=s=>[...new Set(s.trim().split(/[，,、\s]+/).filter(Boolean))];
  const valid=list=>list.length<=100 && list.every(c=>/^[034689]\d{5}$/.test(c));
  const fmt=n=>n.toFixed(2);
  // Avoid displaying 2.00 for a ratio still short of a trigger.
  const ratioText=n=>[1.5,1.8,2].some(k=>n<k && +fmt(n)>=k)?'< '+fmt(Math.ceil(100*n)/100):fmt(n);
  const vol=n=>n>=10000?fmt(n/10000)+' 万手':Number(n.toFixed(2)).toLocaleString('zh-CN')+' 手';
  let codes=parse(query.get('codes') || '');
  if (!valid(codes)) codes=[];
  el('Codes').value=codes.join(',');
  let active=false,task,lastCheck=0,snapshot,stage=-1,shown=[];

  for (const key of ['Min','Max']) {
    for (let i=3;i<=20;i++) el(key).add(new Option(i,i));
  }
  for (const [key,label] of Object.entries(filters)) {
    const item=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';
    check.value=key;
    item.append(check,' '+label);
    el('Options').append(item);
  }
  function settings(params) {
    const min=+params.get('min'), max=+params.get('max');
    el('Min').value=Number.isInteger(min) && min>=3 && min<=20?min:3;
    el('Max').value=Number.isInteger(max) && max>=+el('Min').value && max<=20?max:20;
    el('Support').value=['close','recover'].includes(params.get('support'))?params.get('support'):'low';
    const enabled=parse(params.get('filters')||'');
    for (const node of el('Options').querySelectorAll('input')) node.checked=enabled.includes(node.value);
  }
  settings(query);
  const options=()=>({min:+el('Min').value,max:+el('Max').value,support:el('Support').value});
  const extras=()=>Array.from(el('Options').querySelectorAll(':checked'),n=>n.value);
  ['全部匹配',...levels].forEach((label,i)=>{
    const btn=document.createElement('button');
    btn.type='button';
    btn.value=i-1;
    btn.innerHTML=label+'<b>—</b>';
    btn.onclick=()=>{stage=i-1;render();};
    el('Tabs').append(btn);
  });

  function chart({q,h,bars}) {
    const series=bars.slice(h.i-1);
    const hi=Math.max(...series.map(b=>b.h)), lo=Math.min(...series.map(b=>b.l));
    const volume=Math.max(...series.map(b=>b.v));
    const y=n=>24+94*(hi-n)/Math.max(.01,hi-lo);
    const z=n=>216-n/volume*61;
    const step=454/series.length, width=Math.min(15,step*.58);
    let svg='<svg viewBox="0 0 564 245" role="img" aria-label="日线和成交量，虚线标出涨停价和基准量">';
    series.forEach((b,i)=>{
      const x=step*(i+.5)+5;
      const color=b.c>=b.o?'#fa8590':'#5bd1ba';
      svg+='<g stroke="'+color+'"><title>'+b.d+'　收 '+fmt(b.c)+'　量 '+vol(b.v)+'</title>'+
        '<path d="M'+x+' '+y(b.h)+'V'+y(b.l)+'"/><path stroke-width="'+width+'" d="M'+x+' '+y(Math.max(b.o,b.c))+
        'v'+Math.max(1,Math.abs(y(b.o)-y(b.c)))+' M'+x+' 216V'+z(b.v)+'"/></g>';
      if (i===0 || i===1 || i===series.length-1) {
        svg+='<text x="'+Math.max(20,x)+'" y="'+(i===1?14:235)+'" fill="#dae8ff" text-anchor="middle">'+
          (i===1?'涨停':i===0?'基准':'今日')+'</text>';
      }
    });
    for (const [value,label,color] of [[y(h.price),'涨停 '+fmt(h.price),'#fac67c'],[z(h.base.v),'基准量','#92bbff']]) {
      svg+='<path d="M4 '+value+'H461" stroke="'+color+'" stroke-dasharray="5 4"/>'+
        '<text x="468" y="'+(value+4)+'" fill="'+color+'">'+label+'</text>';
    }
    return '<details data-code="'+q.symbol+'"><summary>查看价量图</summary>'+svg+'</svg>'+
      '<small>不复权 · '+h.base.d+' 至 '+h.t.d+' · 虚线为涨停价和涨停前一日成交量</small></details>';
  }

  function card(row) {
    const {q,h,am}=row;
    const number=(label,b)=>'<span>'+label+' '+b.d.slice(5)+'<b>'+vol(b.v)+'</b></span>';
    const remaining=h.remaining>0?(snapshot.closed?'距倍量差 ':'距倍量还差 ')+vol(h.remaining):
      h.t.v===2*h.y.v?'刚好达到倍量':'超过倍量 '+vol(h.t.v-2*h.y.v);
    const morning=am==null?(h.stage===3?'上午量待核对':''):'上午 '+fmt(am/h.y.v)+' 倍';
    return '<div class="bv-hit" data-stage="'+h.stage+'" data-adjustment="0"><div>'+
      stockButton(q.symbol,q.name)+' <small>'+q.symbol.slice(2)+'</small>'+
      '<p class="'+tone(q.changePercent)+'">'+fmt(q.price)+'　'+pct(q.changePercent)+'</p>'+
      '<small>'+h.anchor.d+' 涨停 · 整理 '+h.days+' 天</small><p>涨停价 <b>'+fmt(h.price)+'</b>　昨低 <b>'+fmt(h.y.l)+'</b></p></div>'+
      '<div class="bv-metric"><strong>'+h.label+'</strong><p><b>'+esc(ratioText(h.ratio))+'</b> 倍昨量</p>'+
      '<div class="bv-bar"><i style="width:'+Math.min(100,h.ratio*50)+'%"></i></div>'+
      '<small>'+remaining+'</small></div><div>'+
      '<p><b>'+(snapshot.closed?'收盘阳包阴':'盘中阳包阴，待收盘确认')+'</b>　昨日 '+fmt(h.y.o)+' → '+fmt(h.y.c)+
      '　今日 '+fmt(h.t.o)+' → '+fmt(h.t.c)+'</p><div class="bv-vols">'+
      number('基准',h.base)+number('前天',h.p)+number('昨天',h.y)+number('今日',h.t)+'</div>'+
      '<small>昨量占基准 '+fmt(100*h.y.v/h.base.v)+'%　'+morning+'　报价 '+time(q)+'</small>'+chart(row)+'</div></div>';
  }

  function render() {
    const selected=extras(),s=snapshot;
    el('Selected').textContent=selected.length?'已选 '+selected.length+' 项':'未启用';
    const report=s?evaluate(s,options()):{rows:[],misses:[]};
    const rows=report.rows.filter(r=>selected.every(k=>r.flags[k]));
    for (const b of el('Tabs').children) {
      b.setAttribute('aria-pressed',String(+b.value===stage));
      b.querySelector('b').textContent=s?rows.filter(r=>+b.value<0 || r.h.stage===+b.value).length:'—';
    }
    shown=rows.filter(r=>stage<0 || r.h.stage===stage);
    el('Export').disabled=!s?.done || !!task || !shown.length;
    const box=el('Results');
    if (!s) {
      el('Coverage').textContent='首次扫描需要加载日线。输入股票代码可直接核对单只股票。';
      box.textContent='';
      return;
    }
    const {excluded,missing,late}=s.counts;
    const amMissing=selected.includes('morning')?report.rows.filter(r=>r.h.stage===3 && r.am==null).length:0;
    el('Coverage').textContent=s.date+(s.closed?' 收盘快照':' 盘中试算')+' · '+(s.custom?'指定股票':'沪深京 A 股')+
      ' '+s.total+' · 已核对 '+(s.ready.length-report.failed-report.short)+' · 日线缺失 '+report.failed+
      ' · 历史不足 '+report.short+' · 报价缺失或延迟 '+(missing+late)+' · 排除 '+excluded+
      (selected.length?' · 增强条件过滤 '+(report.rows.length-rows.length):'')+
      (amMissing?' · 上午量待核对 '+amMissing:'');
    if (s.custom && stage<0) {
      for (const r of report.rows) {
        const absent=selected.filter(k=>!r.flags[k]);
        if (absent.length) report.misses.push({q:r.q,reason:'未通过增强条件 · '+absent.map(k=>filters[k]).join('、')});
      }
    }
    const misses=stage<0?report.misses.map(({q,reason})=>'<p class="bv-miss" data-adjustment="0">'+
      stockButton(q.symbol,q.name)+' '+q.symbol.slice(2)+'　'+esc(reason)+'</p>').join(''):'';
    const opened=new Set(Array.from(box.querySelectorAll('details[open]'),d=>d.dataset.code));
    const empty=!s.done?(task?'正在扫描，匹配后将在这里显示。':'扫描未完成。'):
      (stage>=0?'当前阶段暂无匹配。':selected.length?'当前条件下暂无匹配，可取消部分增强条件。':'已核对的股票中暂无符合条件的标的。');
    box.innerHTML=shown.map(card).join('')+misses+(!shown.length && !misses?'<p class="bv-miss">'+empty+'</p>':'');
    for (const d of box.querySelectorAll('details')) d.open=opened.has(d.dataset.code);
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
        meter.max=result.usable.length;
        meter.value=result.ready.length;
        meter.hidden=false;
        render();
      });
      run.signal.throwIfAborted();
      const report=evaluate(s,options());
      const issues=[];
      if (s.counts.missing+s.counts.late+report.failed>0) issues.push('部分覆盖，缺失数据未参与判断');
      if (s.counts.excluded && s.custom) issues.push('已排除 ST、退市整理或无成交股票');
      if (s.date!==stockClock().slice(0,10)) issues.push('显示最近可用交易日');
      el('Issue').textContent=issues.join(' · ');
      status('已完成 · 最新报价 '+stockClock(Math.max(...s.ready.map(q=>q.at))).slice(11,19)+' 北京时间');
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
  function start(list) {
    pause();
    codes=list;
    el('Codes').value=codes.join(',');
    snapshot=null;
    stage=-1;
    render();
    refresh();
  }
  el('Scope').onsubmit=e=>{
    e.preventDefault();
    const list=parse(el('Codes').value);
    if (!list.length || !valid(list)) {
      el('Issue').textContent='请输入 1～100 个沪深京 A 股六位代码，用逗号或空格分隔。';
      return;
    }
    start(list);
  };
  el('All').onclick=()=>start([]);
  el('Stop').onclick=()=>{el('Auto').checked=false;pause();};
  el('Params').onchange=e=>{
    if (+el('Min').value>+el('Max').value) el(e.target===el('Min')?'Max':'Min').value=e.target.value;
    render();
  };
  el('Options').onchange=render;
  el('Reset').onclick=()=>{settings(new URLSearchParams());stage=-1;render();};
  el('Copy').onclick=async()=>{
    const url=new URL('?view=base-volume',location.href);
    for (const [k,v] of Object.entries(options())) url.searchParams.set(k,v);
    if (codes.length) url.searchParams.set('codes',codes.join(','));
    if (extras().length) url.searchParams.set('filters',extras().join(','));
    try {
      await navigator.clipboard.writeText(url.href);
      el('Copy').textContent='网址已复制';
      setTimeout(()=>{el('Copy').textContent='复制网址';},2000);
    } catch {window.prompt('复制当前条件和扫描范围的网址',url.href);}
  };
  el('Export').onclick=()=>{
    if (task || !snapshot?.done || !shown.length) return;
    const lines=[['交易日','报价时间','代码','股票','最新价','阶段','涨停日','涨停价','昨日最低价','整理天数','支撑要求','基准日','基准量(手)','前天量(手)','昨量(手)','今日量(手)','今日/昨量','上午量(手)','增强条件','阳包阴状态','昨开','昨收','今开']];
    for (const {q,h,am} of shown) lines.push([snapshot.date,time(q),q.symbol.slice(2),q.name,q.price,h.label,
      h.anchor.d,h.price,h.y.l,h.days,el('Support').selectedOptions[0].textContent,h.base.d,h.base.v,h.p.v,h.y.v,h.t.v,
      h.ratio.toFixed(4),am,extras().map(k=>filters[k]).join('、'),snapshot.closed?'收盘确认':'盘中试算',h.y.o,h.y.c,h.t.o]);
    const cell=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download='涨停基准量-'+snapshot.date+'.csv';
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
      document.querySelector('[data-open-view="base-volume"]').scrollIntoView({block:'nearest',inline:'nearest'});
      render();
      refresh();
    },
    leave(){active=false;if(task) pause();}
  };
}
