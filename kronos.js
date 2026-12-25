'use strict';

const kronosTools=(()=>{
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  function prepare(bars,now,limit=400){
    const today=now.slice(0,10);
    const provisional=bars.at(-1)?.date===today && now.slice(11,16)<'15:00';
    const history=(provisional?bars.slice(0,-1):bars).filter(b=>b.vol>0).slice(-limit)
      .map(b=>[b.date,b.open,b.high,b.low,b.close,b.vol*100]);
    return {history,provisional};
  }
  function summarize(result,input){
    const {paths}=result;
    if((input.temperature!=null&&result.temperature!==input.temperature)||result.engine!=='Kronos-base'||result.symbol!==input.symbol||result.asof!==input.bars.at(-1)[0]||
        !Array.isArray(paths)||paths.length!==input.samples||paths.some(path=>!Array.isArray(path)||
          path.length!==input.days||path.some(c=>!Array.isArray(c)||c.length!==4||!c.every(v=>Number.isFinite(v)&&v>0)||
            c[1]<Math.max(...c)||c[2]>Math.min(...c))))throw Error('模型返回数据与当前日线不匹配，请重试。');
    const avg=paths[0].map((c,i)=>c.map((_,k)=>mean(paths.map(p=>p[i][k]))));
    const spread=avg.map((_,i)=>{
      const ends=paths.map(p=>p[i][3]);
      return [Math.min(...ends),Math.max(...ends)];
    });
    return {paths,avg,spread};
  }
  function extreme(paths,close,limit){
    return paths.filter(path=>path.some((b,i)=>{
      const previous=i?path[i-1][3]:close;
      return b[1]>previous*(1+limit)+.005||b[2]<previous*(1-limit)-.005;
    })).length;
  }
  return {prepare,summarize,extreme};
})();
if(typeof module!=='undefined')module.exports=kronosTools;

function createKronosPanel({$,stockClock,price,indexInstrument,fetchStockHistory,onSignals}){
  const api='http://127.0.0.1:17635', local=location.origin===api;
  const el=id=>$('kn'+id), host=el('Chart'), run=el('Run'), inputs=['History','Days','Samples','Temp','Cut','Gate'].map(el);
  const help='首次使用请下载并解压启动包，双击 Start-Kronos.cmd，等待显示已就绪。';
  let applied, context, key, active, output, choice, pointer, checking=false;
  const msg=(s,error=false)=>{el('Message').textContent=s;el('Message').dataset.error=error?'1':'0'};
  const status=(s,ok=false)=>{el('State').textContent=s;el('State').dataset.ok=ok?'1':'0'};
  const localLink=()=>{
    const params=new URLSearchParams({view:'stock',symbol:context?.symbol||'0.001696',kronos:'1',adjust:context?.adjust||'0'});
    el('Local').href=api+'/?'+params;
  };
  if(local){
    el('Local').hidden=el('Zip').hidden=true;
    status('本机 CPU · 已就绪',true);
  }else{
    msg(help);
    if(location.origin!=='https://prime1124.github.io')el('Zip').href='https://prime1124.github.io/stock-trend-chart/Kronos-Base-Windows-x64.zip';
  }
  async function indexHistory(cancel){
    try{
      const signal=AbortSignal.any([cancel,AbortSignal.timeout(11000)]);
      const {bars}=await fetchStockHistory('1.000001','0',720,signal);
      const now=stockClock();
      return kronosGrid.market(bars.filter(b=>b.close>0 && (b.date<now.slice(0,10) ||
        (b.date===now.slice(0,10) && now.slice(11,16)>='15:00'))));
    }catch{return new Map();}
  }
  const tuner=createKronosTuner({$,api,ping,stockClock,fetchStockHistory,indexHistory,manual:()=>!!active||checking,
    apply:(r,regime)=>{
      applied={regime};
      [r.history,r.days,r.samples,r.temperature,r.cut,Number(r.gate)].forEach((v,i)=>inputs[i].value=String(v));
      reset();
      msg('已应用 '+r.history+' 根历史 · 未来 '+r.days+' 天 · '+r.samples+' 条路径 · T='+r.temperature+(r.cut?' · 幅度 ≥'+r.cut+'%':'')+(r.gate?' · '+context.gateName:'')+'。点击开始 AI 推演。');
    }
  });
  function controls(){
    const live=!!active;
    run.disabled=live||checking||!context?.ready;
    run.textContent=live?'正在计算…':output?(applied?'重新推演':'重新采样'):'开始 AI 推演';
    el('Test').disabled=live||checking;
    el('Stop').hidden=!live;
    for(const item of inputs)item.disabled=live;
    tuner.stateButton();
  }
  function cancel(){
    if(!active)return;
    active.controller.abort();
    clearInterval(active.timer);
    active=null;
  }
  function reset(){
    cancel();
    output=pointer=null;
    el('Output').hidden=true;
    host.replaceChildren();
    el('Paths').replaceChildren();
    el('Stats').replaceChildren();
    el('Read').textContent=el('Warning').textContent='';
    controls();
  }
  function update(state){
    const {history:bars,provisional}=kronosTools.prepare(state.allBars,stockClock(),720);
    const history=bars.slice(-400);
    const symbol=state.loadedSymbol,adjust=state.loadedAdjustment;
    const next=JSON.stringify([symbol,adjust,bars]);
    if(key===next)return;
    const isIndex=!!indexInstrument(symbol);
    const gateName=isIndex?'本指数 MA20':'上证 MA20';
    if(!context||context.isIndex!==isIndex){
      el('Cut').replaceChildren(...kronosGrid.cuts(isIndex).map(n=>new Option(n?n+'%':'不限',String(n))));
      el('Gate').options[1].textContent=gateName;
      el('Gate').value='0';
      el('GateLabel').textContent=isIndex?'趋势过滤':'大盘过滤';
      $('ktMode').options[3].textContent=isIndex?'指数趋势':'大盘共振';
      $('ktRules').textContent=isIndex?
        '指数按原始点位推演。A6 比较不限、0.5%、1%、1.5%、2%、3%、5%。A7 以所选指数自己的 MA20 为准，最多比较 2,016 组。':
        '个股 A6 比较不限、2%、3%、5%。A7 使用同期上证指数 MA20，最多比较 1,152 组。';
    }
    if(applied){
      el('Temp').value='1';el('Cut').value='0';el('Gate').value='0';
      el('Samples').value='5';
    }
    applied=null;
    const changed=!!key;
    key=next;
    const ready=history.length>=60 && history.every(row=>row.slice(1).every(v=>v>0));
    context={symbol,adjust,history,ready,name:state.name,isIndex,gateName,onSignals};
    localLink();
    reset();
    tuner.update(context,bars);
    const select=el('History');
    for(const opt of select.options)opt.disabled=Number(opt.value)>history.length;
    if(Number(select.value)>history.length)select.value=[...select.options].filter(o=>!o.disabled).at(-1)?.value||'60';
    el('Source').textContent=state.name+' · '+(isIndex?'指数 / 点':adjust==='1'?'前复权':'不复权')+' · 截至 '+(history.at(-1)?.[0]||'—')+
      (provisional?' · 已排除盘中日 K':'')+' · 最近 '+history.length+' 根可用';
    if(!ready)msg('请选择至少有 60 根有效正价日 K 的股票或指数。',true);
    else if(changed)msg('标的或日线已更新，请重新推演。');
    else if(local)msg('模型已载入。选择周期后点击开始 AI 推演。');
  }
  for(const item of inputs)item.onchange=()=>{applied=null;tuner.clearSelection();reset();msg('设置已更新，点击开始 AI 推演。')};
  const offline='无法连接本机助手。请确认启动窗口已就绪，检查浏览器的本地网络权限，或在同一电脑上打开本机页面。';
  async function ping(){
    const res=await fetch(api+'/health',{cache:'no-store',signal:AbortSignal.timeout(7000)});
    const health=await res.json();
    if(!res.ok||health.engine!=='Kronos-base'||![1,2,3].includes(health.version))throw new TypeError(offline);
    if(el('Message').textContent===help || el('Message').textContent===offline)msg('');
    status(health.busy?'本机 CPU · 忙碌':'本机 CPU · 已就绪',true);
    return health;
  }
  el('Test').onclick=async()=>{
    checking=true;controls();msg('正在检查本机助手…');
    try{const h=await ping();tuner.connected(h);msg(h.busy?'本机正在计算，请稍后重试。':'连接成功，Kronos-base 已载入。')}
    catch{status('本机 CPU · 未连接');msg(offline,true)}
    finally{checking=false;controls()}
  };
  el('Stop').onclick=()=>{cancel();controls();msg('已停止等待。本机当前计算会继续至结束。')};
  run.onclick=async()=>{
    if(active||!context?.ready)return;
    reset();
    const [limit,days,samples,temperature,cut,gate]=inputs.map(item=>+item.value);
    const input={symbol:context.symbol,days,samples,temperature,repeatable:!!applied,bars:context.history.slice(-limit)};
    const task={controller:new AbortController(),start:Date.now()};
    active=task;controls();msg('正在连接本机 Kronos-base…');
    const report=()=>msg('正在本机计算 '+samples+' 条路径 · 已等待 '+Math.floor((Date.now()-task.start)/1000)+' 秒');
    try{
      msg('正在等待本机助手，回测将在本批结束后让出计算资源…');
      await tuner.waitForBatch();
      if(active!==task)return;
      const health=await ping();
      if(active!==task)return;
      if(health.busy)throw Error('本机正在计算其他任务，请稍后重试。');
      if(health.version<3){
        if(temperature!==1||samples>5||applied)throw Error('此参数需要 Windows 助手 v3，请退出旧窗口后升级。');
        delete input.temperature;delete input.repeatable;
      }
      let regime=applied?.regime;
      if(gate && regime==null){
        const series=context.isIndex?kronosGrid.market(context.history.map(([date,,,,close])=>({date,close}))):await indexHistory(task.controller.signal);
        regime=series.get(input.bars.at(-1)[0]);
      }
      if(active!==task)return;
      task.timer=setInterval(report,1000);report();
      const res=await fetch(api+'/predict',{method:'POST',headers:{'Content-Type':'application/json','X-Kronos':'1'},
        body:JSON.stringify(input),signal:AbortSignal.any([task.controller.signal,AbortSignal.timeout(600000)])});
      const raw=await res.json();
      if(active!==task)return;
      if(!res.ok)throw Error(raw.error||'推演未完成，请查看启动窗口。');
      const result=kronosTools.summarize(raw,input);
      const decision=kronosGrid.signal(input.bars.at(-1)[4],result.avg.at(-1)[3],cut,gate,regime);
      output={...result,input,decision,cut,gate};choice=samples===1?0:-1;
      el('Paths').replaceChildren();
      for(let i=choice;i<samples;i++){
        const b=document.createElement('button');b.type='button';b.textContent=i<0?'路径均值':'路径 '+(i+1);
        b.dataset.path=i;b.onclick=()=>{choice=i;draw()};el('Paths').append(b);
      }
      el('Output').hidden=false;
      draw();
      msg('计算完成 · '+limit+' 根历史日 K · '+days+' 根模拟日 K · '+samples+' 条路径 · '+((Date.now()-task.start)/1000).toFixed(1)+' 秒');
    }catch(err){
      if(active!==task)return;
      if(err instanceof TypeError||err.name==='TimeoutError'||err instanceof SyntaxError){
        status('本机 CPU · 连接中断');msg(err.name==='TimeoutError'?'等待超时，请检查启动窗口或减少采样数。':offline,true);
      }else msg(err.message,true);
    }finally{if(active===task){clearInterval(task.timer);active=null;controls()}}
  };
  const percent=(p,base)=>((p>=base?'+':'')+((p/base-1)*100).toFixed(2)+'%');
  function draw(){
    if(!output||!el('Panel').open||!host.clientWidth)return;
    const {input,avg,paths,spread}=output, {days,symbol}=input;
    const next=choice<0?avg:paths[choice],base=input.bars.at(-1)[4],end=next.at(-1)[3];
    for(const b of el('Paths').children)b.setAttribute('aria-pressed',String(+b.dataset.path===choice));
    const metric=(label,v)=>'<span>'+label+'<strong class="mono">'+v+'</strong></span>';
    const decision=output.decision;
    el('Stats').innerHTML='<span data-sign="'+decision.sign+'">均值信号<strong>'+
      (decision.sign?decision.reason:'观望 · '+decision.reason)+'</strong></span>'+metric(context.isIndex?'基准点位':'基准收盘',price(base))+metric('T+'+days+' 模拟收盘',price(end))+
      metric('模拟变化',percent(end,base))+(paths.length>1?metric('末日样本范围',spread.at(-1).map(price).join(' – ')):'');
    const code=symbol.slice(2),limit=/^[489]/.test(code)?.30:/^(30|68)/.test(code)?.20:/ST/i.test(context.name)?.05:.1;
    const bad=context.isIndex?0:kronosTools.extreme(paths,base,limit);
    el('Warning').textContent=(bad?bad+' 条路径超出参考涨跌幅 ±'+Math.round(limit*100)+'%，保留模型原值。':'')+
      (choice<0?'阴影为各日样本收盘范围。':'')+(context.isIndex?'指数以点计，模拟路径不代表真实概率。':'模拟未约束涨跌停，不代表可成交价格或真实概率。');
    const w=Math.floor(host.clientWidth),narrow=w<550,h=narrow?258:305;
    const history=input.bars.slice(narrow?-14:-28),m=history.length;
    const points=history.map(r=>r.slice(1,5)).concat(next);
    const vals=points.flat().concat(choice<0?spread.flat():[]);
    const hi=Math.max(...vals),lo=Math.min(...vals),pad=Math.max(.01,(hi-lo)*.12);
    const left=6,right=w-12-Math.max(5,price(hi+pad).length)*7,top=31,bottom=h-27;
    const step=(right-left)/points.length;
    const x=i=>left+step*(i+.5),y=v=>top+(hi+pad-v)/(hi-lo+2*pad)*(bottom-top),split=x(m-.5);
    let s='';
    const line=(x1,y1,x2,y2,c,dash='',stroke=1)=>{s+='<line x1="'+x1+'" x2="'+x2+'" y1="'+y1+'" y2="'+y2+'" stroke="'+c+'" stroke-width="'+stroke+'" stroke-dasharray="'+dash+'"/>'};
    const label=(u,v,str,c='#a9bcd5',anchor='start')=>{s+='<text x="'+u+'" y="'+v+'" fill="'+c+'" text-anchor="'+anchor+'" font-size="11.5">'+str+'</text>'};
    const rect=(u,v,width,height,c)=>{s+='<rect x="'+u+'" y="'+v+'" width="'+width+'" height="'+height+'" fill="'+c+'"/>'};
    rect(split,top,right-split,bottom-top,'#86bdff0f');
    for(let i=0;i<=4;i++){
      const value=hi+pad-i*(hi-lo+2*pad)/4,yp=y(value);
      line(left,yp,right,yp,'#25374d');label(right+5,yp+4,price(value));
    }
    label(left,18,'历史日 K');
    label(right,18,'AI 模拟 · T+'+days,'#96c7ff','end');
    line(split,top,split,bottom,'#8293b4','4 4');
    line(left,y(base),right,y(base),'#a4b7d399','2 4');
    if(choice<0){
      const topPts=spread.map((a,i)=>x(i+m)+','+y(a[1]));
      const lowPts=spread.map((a,i)=>x(i+m)+','+y(a[0])).reverse();
      s+='<polygon fill="#7cb8ff34" points="'+topPts.concat(lowPts).join(' ')+'"/>';
    }
    const cw=Math.max(2,Math.min(16,step*.58));
    points.forEach(([o,high,low,c],i)=>{
      const col=c>=o?'#ff7279':'#4ed1b2';
      line(x(i),y(high),x(i),y(low),col);
      rect(x(i)-cw/2,y(Math.max(o,c)),cw,Math.max(1.4,Math.abs(y(c)-y(o))),col);
      if(i>=m)line(x(i-1),y(points[i-1][3]),x(i),y(c),'#d0e5ff','3 3',1.3);
    });
    label(left,h-7,history[0][0].slice(5));
    label(split-3,h-7,history.at(-1)[0].slice(5),'#b2c5dd','end');
    label(right,h-7,'T+'+days,'#96c7ff','end');
    host.innerHTML='<svg role="img" aria-label="历史与模拟日线，虚线连接模拟收盘价" width="'+w+'" height="'+h+'">'+s+
      '<line id="knGuide" y1="'+top+'" y2="'+bottom+'" stroke="#ccddff" stroke-dasharray="2 5"/></svg>';
    pointer={x,step,points,history,m};
    inspect(points.length-1);
  }
  function inspect(i){
    if(!pointer)return;
    const {points,x,m,history}=pointer;
    i=Math.max(0,Math.min(points.length-1,i));pointer.index=i;
    const guide=el('Guide');
    guide.setAttribute('x1',x(i));guide.setAttribute('x2',x(i));
    el('Read').textContent=(i<m?history[i][0]:'模拟 T+'+(i-m+1))+'　'+points[i].map((v,k)=>'开高低收'[k]+' '+price(v)).join('　');
  }
  host.onpointerdown=host.onpointermove=e=>{if(pointer)inspect(Math.floor((e.clientX-host.getBoundingClientRect().left-6)/pointer.step))};
  host.onkeydown=e=>{
    if(pointer&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();inspect(pointer.index+(e.key==='ArrowRight'?1:-1));
    }
  };
  el('Export').onclick=()=>{
    if(!output)return;
    const {paths,input,avg}=output;
    const rows=['代码,数据截至,复权,历史根数,模型,路径,未来步,模拟开,模拟高,模拟低,模拟收,温度,幅度门槛%,大盘过滤,均值方向'];
    const add=(path,name)=>path.forEach((r,i)=>rows.push([input.symbol,input.bars.at(-1)[0],context.adjust==='1'?'前复权':'不复权',
      input.bars.length,'Kronos-base',name,i+1,...r.map(price),input.temperature??1,output.cut,output.gate?context.gateName:'关闭',output.decision.sign?output.decision.reason:'观望'].join(',')));
    if(paths.length>1)add(avg,'均值');
    paths.forEach((p,j)=>add(p,j+1));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.download='Kronos-'+(context.isIndex?context.name:input.symbol.slice(2))+'-'+input.bars.at(-1)[0]+'.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };
  el('Panel').addEventListener('toggle',draw);
  new ResizeObserver(draw).observe(host);
  return {update};
}
