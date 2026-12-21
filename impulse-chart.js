'use strict';

function createImpulseChart({$,price,stockClock,indexInstrument}) {
  const panel=$('impulsePanel'), host=$('ipSvg'), range=$('ipRange'), dir=$('ipDir');
  const buttons=[...$('ipModes').querySelectorAll('button')], query=new URLSearchParams(location.search);
  const modes=buttons.map(b=>b.dataset.mode);
  let mode=modes.includes(query.get('impulse'))?query.get('impulse'):'equal';
  let data, model, plan, pointer, selected, timer;
  for(const [input,key] of [[range,'period'],[dir,'direction']]){
    if([...input.options].some(o=>o.value===query.get(key)))input.value=query.get(key);
    input.onchange=()=>recount();
  }
  if(query.has('impulse') && query.get('adjust')==='1') $('adjust').value='1';
  function recount(){
    if(!data)return;
    model=impulse.detect(data.bars,+range.value,+dir.value);
    const {side,nodes,reason,bars}=model;
    const stage=reason?'等待新结构':model.tentative?'第 1 浪暂定':nodes.length===6?'五浪候选完成':'第 '+nodes.length+' 浪候选';
    $('ipPhase').textContent=(side && !reason?(side===1?'上行':'下行')+' · ':'')+stage;
    $('ipDate').textContent=data.name+'  '+bars.at(-1).date+' · '+(data.adjustment==='1'?'前复权':'不复权')+
      ' · '+(indexInstrument(data.symbol)?'点':'元')+(bars.at(-1).date===stockClock().slice(0,10)&&stockClock().slice(11,16)<'15:00'?' · 盘中试算':'');
    selected=bars.length-1;
    render();
  }
  function render(){
    const {nodes,bars,side,reason}=model;
    const n=nodes.length, ready=!reason && n<6;
    if(n>3 && mode==='extended')mode='equal';
    buttons[0].textContent=n>3?'延续推演':'等长 1 倍';
    buttons[1].hidden=n>3;
    for(const b of buttons){
      b.disabled=!ready;
      b.setAttribute('aria-pressed',String(b.dataset.mode===mode && ready));
    }
    plan=impulse.project(model,mode);
    const {future,invalid,message,failed}=plan;
    const row=(title,mid,value,style='')=>'<div class="ip-row '+style+'"><span>'+title+'</span><small>'+mid+'</small><b class="mono">'+price(value)+'</b></div>';
    let html='<h3>历史拐点</h3>';
    if(n>1) for(const pt of nodes) html+=row(pt.n?(model.tentative?'第 1 浪暂定':'第 '+pt.n+' 浪'):'起点',pt.date.slice(5),pt.value);
    if(model.local)html+='<p>按区间内较近的局部转折起算</p>';
    if(n>=3)html+='<p>第 2 浪回撤 '+(100*(nodes[1].value-nodes[2].value)/(nodes[1].value-nodes[0].value)).toFixed(2)+'%</p>';
    if(future.length){
      html+='<h3>'+(failed?'失效情景':'假设浪位')+'</h3>';
      if(!failed)for(const p of future) {
        const title='第 '+p.n+' 浪';
        const desc=p.observed?'已触及 · 暂定':({2:'回撤 50%',3:mode==='equal'?'与 1 浪等长':'1 浪 × 1.618',4:'回撤 38.2%',5:'与 1 浪等长'})[p.n];
        html+=row(title,desc,p.value,'ip-future');
      }
    }
    if(message)html+='<p>'+message+'</p>';
    if(invalid!==undefined)html+=row('失效参考',side===1?'下破':'上破',invalid,'ip-stop');
    $('ipList').innerHTML=html;
    $('ipNote').textContent=reason?'可更改取样区间或方向。未形成有效结构时不画未来路径。':
      '以最新日 K 为界。实线连接候选拐点，虚线仅示意先后顺序，不预测日期或收益。';
    draw();
  }
  function draw(){
    const width=Math.floor(host.clientWidth);
    if(!model || !width || !panel.open)return;
    const {bars,nodes,side,edge,reason}=model;
    const {future,invalid,ref,failed}=plan;
    const actual=nodes.length>1?nodes.slice():[];
    if(future[0]?.observed)actual.push({...future[0],i:edge.i});
    const estimates=future.filter(pt=>!pt.observed);
    const mobile=width<520,last=bars.length-1,cur=bars[last].close;
    const start=actual.length?Math.max(0,actual[0].i-2):0;
    const axisWidth=Math.max(price(Math.max(...bars.map(b=>b.high))).length,price(Math.max(0,...future.map(p=>p.value))).length)*7+9;
    const showAxis=!mobile || !actual.length;
    const h=mobile?346:380,L=showAxis?axisWidth:7,R=width-(mobile?7:15),T=34,B=h-31;
    const now=estimates.length?L+(R-L)*(mobile?.50:.55):R-9;
    const step=(now-L-6)/Math.max(1,last-start);
    const x=i=>now-step*(last-i);
    const hist='#87ccff',fwd='#ffce7d',muted='#a6b7cd',danger='#ff968f',ground='#0e1623';
    const prices=bars.slice(start).flatMap(b=>[b.low,b.high]).concat(estimates.map(p=>p.value));
    const lo=Math.min(...prices),hi=Math.max(...prices),spread=Math.max(hi-lo,.01,hi*.01);
    const top=hi+spread*.14,bottom=lo-spread*.13;
    const y=v=>B-(B-T)*(v-bottom)/(top-bottom);
    const fs=mobile?11:12.5;
    let svg='';
    const line=(x1,y1,x2,y2,c,w=1,dash='')=>{svg+='<line x1="'+x1+'" x2="'+x2+'" y1="'+y1+'" y2="'+y2+'" stroke="'+c+'" stroke-width="'+w+'" stroke-dasharray="'+dash+'"/>'};
    const txt=(px,py,str,color,align='middle',font=fs)=>{svg+='<text x="'+px+'" y="'+py+'" text-anchor="'+align+'" fill="'+color+'" font-size="'+font+'">'+str+'</text>'};
    const rect=(px,py,w,h,fill,r=0)=>{svg+='<rect x="'+px+'" y="'+py+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'"/>'};
    const circle=(px,py,color,fill)=>{svg+='<circle cx="'+px+'" cy="'+py+'" r="3.7" stroke="'+color+'" stroke-width="1.8" fill="'+fill+'"/>'};
    const right=R-5;
    if(estimates.length)rect(now,T,R-now,B-T,'#ffcc7208');
    for(let i=0;i<=4;i++){
      const yp=T+(B-T)*i/4;
      line(L,yp,R,yp,'#223149');
      if(showAxis)txt(L-6,yp+4,price(top-(top-bottom)*i/4),muted,'end',11);
    }
    line(now,T,now,B,'#7789a5',1,'3 4');
    txt(L,20,bars[start].date.slice(5).replace('-','/')+' 起',muted,'start');
    txt(now,20,bars[last].date.slice(5).replace('-','/')+'  '+price(cur),hist,estimates.length?'middle':'end',fs+1);
    if(estimates.length){
      txt(R,20,'情景',fwd,'end');
      txt((now+R)/2,h-9,'先后顺序 →',muted);
    }
    if(ref!==undefined)line(x(nodes.length<=3?nodes[1].i:nodes[3].i),y(ref),R,y(ref),'#7fb1de80',1,'3 4');
    if(invalid!==undefined)line(x(nodes.at(-1).i),y(invalid),R,y(invalid),danger,1,'4 4');
    const cw=Math.min(14,Math.max(1.1,step*.61));
    for(let i=start;i<=last;i++){
      const b=bars[i],c=b.close>=b.open?'#ff727bcc':'#42cfb8c9';
      line(x(i),y(b.high),x(i),y(b.low),c,1);
      rect(x(i)-cw/2,y(Math.max(b.close,b.open)),cw,Math.max(1,Math.abs(y(b.close)-y(b.open))),c);
    }
    const points=actual.map(p=>({px:x(p.i),py:y(p.value),s:(p.observed?'暂定':p.n?p.n+'浪':'起点')+' '+price(p.value),
      sign:(p.n%2?-1:1)*side,c:hist}));
    const pending=estimates.map((p,j)=>({
      px:now+(right-now)*(j+1)/estimates.length,py:y(p.value),
      s:failed?(j===2?'失效 '+price(p.value):p.label):p.label+' '+price(p.value),
      sign:(failed?(j===1?-1:1):p.n%2?-1:1)*side,c:fwd
    }));
    const latest={px:now,py:y(cur)};
    const connect=(pts,col,dash)=>{
      for(let j=1;j<pts.length;j++)line(pts[j-1].px,pts[j-1].py,pts[j].px,pts[j].py,col,2.3,dash);
    };
    connect([...points,latest],hist,'');
    connect([latest,...pending],fwd,'6 4');
    for(const p of points)circle(p.px,p.py,ground,hist);
    for(const p of pending)circle(p.px,p.py,fwd,ground);
    circle(now,y(cur),ground,hist);
    // Keep tags apart even when successive turning points are only one day apart.
    const used=[],all=[...points,...pending,latest];
    function tag(p){
      const w=Array.from(p.s).reduce((v,ch)=>v+(ch.charCodeAt(0)>255?1:.61)*fs,10);
      const px=Math.min(R-w/2,Math.max(L+w/2,p.px));
      for(const delta of [17,38,-17,-38,59,-59,80,-80,101,-101]){
        const py=p.py+delta*p.sign;
        if(py<T+7||py>B-7||used.some(q=>Math.abs(px-q.x)<(w+q.w)/2+2 && Math.abs(py-q.y)<21) ||
           all.some(q=>Math.abs(px-q.px)<w/2+3&&Math.abs(py-q.py)<13))continue;
        if(Math.abs(delta)>20)line(p.px,p.py,px,py,p.c+'83',1,'2 3');
        used.push({x:px,y:py,w});
        rect(px-w/2,py-9.5,w,19,'#111e30ef',4);
        txt(px,py+4,p.s,p.c);
        return;
      }
    }
    for(const p of [...pending,...points])tag(p);
    if(invalid!==undefined && !failed)tag({px:R-36,py:y(invalid),s:'失效 '+price(invalid),c:danger,sign:side});
    const count=Math.max(1,Math.floor((now-L)/85));
    for(let j=0;j<Math.min(count,last-start);j++){
      const i=start+Math.round((last-start)*j/count);
      txt(j?x(i):L,h-9,bars[i].date.slice(5).replace('-','/'),muted,j?'middle':'start',11);
    }
    if(!estimates.length && last>start)txt(R,h-9,bars[last].date.slice(5).replace('-','/'),muted,'end',11);
    host.innerHTML='<svg role="img" aria-label="日线及波浪路径，候选浪位见图旁明细" width="'+width+'" height="'+h+'">'+svg+
      '<line id="ipGuide" stroke="#a4c2ee" stroke-dasharray="3 4" y1="'+T+'" y2="'+B+'" opacity="0"/></svg>';
    pointer={start,last,step,now,x};
    inspect(selected);
  }
  function inspect(i){
    if(!pointer)return;
    selected=Math.max(pointer.start,Math.min(pointer.last,i));
    const b=model.bars[selected],g=$('ipGuide');
    if(!b||!g)return;
    const xp=pointer.x(selected);
    g.setAttribute('x1',xp);g.setAttribute('x2',xp);
    g.setAttribute('opacity',selected===pointer.last?'0':'.7');
    $('ipRead').textContent=b.date+'　开 '+price(b.open)+'　高 '+price(b.high)+'　低 '+price(b.low)+'　收 '+price(b.close);
  }
  host.onpointermove=host.onpointerdown=e=>{
    if(pointer)inspect(pointer.last+Math.round((e.clientX-host.getBoundingClientRect().left-pointer.now)/pointer.step));
  };
  host.onpointerleave=()=>{if(pointer)inspect(pointer.last)};
  host.onkeydown=e=>{
    if(pointer && ['ArrowRight','ArrowLeft','Escape'].includes(e.key)){
      e.preventDefault();
      inspect(e.key==='Escape'?pointer.last:selected+(e.key==='ArrowRight'?1:-1));
    }
  };
  for(const b of buttons)b.onclick=()=>{mode=b.dataset.mode;render()};
  $('ipCopy').onclick=async()=>{
    const url=new URL(location.href);
    url.hash='';
    url.search=new URLSearchParams({view:'stock',symbol:data.symbol,impulse:mode,period:range.value,direction:dir.value,adjust:data.adjustment});
    try{
      await navigator.clipboard.writeText(url.href);
      $('ipCopy').textContent='网址已复制';
      clearTimeout(timer);
      timer=setTimeout(()=>$('ipCopy').textContent='复制推演网址',1800);
    }catch{window.prompt('复制网址 · 打开时按最新日线重算',url.href)}
  };
  panel.addEventListener('toggle',draw);
  new ResizeObserver(draw).observe(host);
  return {update(state){
    data={bars:state.bars,name:state.name,symbol:state.loadedSymbol,adjustment:state.loadedAdjustment};
    panel.hidden=false;
    recount();
  }};
}
