'use strict';

const indexStudy=(()=>{
  // Exchange-qualified codes take precedence over six-digit aliases.
  function qualified(q){
    const v=q.toUpperCase().replace(/\s/g,'');
    const a=v.match(/^(SH|SZ|BJ)\.?(\d{6})$/), b=v.match(/^(\d{6})\.(SH|SZ|BJ)$/);
    const ex=a?.[1]||b?.[2], code=a?.[2]||b?.[1];
    if(!ex)return null;
    if(ex==='SH' && !/^(000|6)/.test(code))return null;
    if(ex==='SZ' && !/^(00|30|399)/.test(code))return null;
    if(ex==='BJ' && !/^(920|4|8)/.test(code))return null;
    return (ex==='SH'?'1.':'0.')+code;
  }
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const sign=(x,y)=>Math.sign(x-y);
  function indicators(bars){
    let fast,slow,dea=0,gain=0,loss=0,k=50,d=50;
    const out=[];
    for(let i=0;i<bars.length;i++){
      const {date,close,vol}=bars[i], change=close-(bars[i-1]?.close??close);
      fast=i?fast+2/13*(close-fast):close;
      slow=i?slow+2/27*(close-slow):close;
      const dif=fast-slow;
      dea+=(dif-dea)/5;
      if(i<=14){gain+=Math.max(change,0)/14;loss+=Math.max(-change,0)/14;}
      else {gain=(13*gain+Math.max(change,0))/14;loss=(13*loss+Math.max(-change,0))/14;}
      const rsi=gain+loss===0?50:100*gain/(gain+loss);
      const nine=bars.slice(Math.max(0,i-8),i+1);
      const high=Math.max(...nine.map(b=>b.high)),low=Math.min(...nine.map(b=>b.low));
      if(i>=8){
        k=(2*k+(high===low?50:100*(close-low)/(high-low)))/3;
        d=(2*d+k)/3;
      }
      if(i<59)continue;
      const c=bars.slice(i-59,i+1).map(b=>b.close);
      const [ma5,ma10,ma20,ma60]=[5,10,20,60].map(n=>mean(c.slice(-n)));
      const width=2*Math.sqrt(mean(c.slice(-20).map(x=>(x-ma20)**2)));
      const prevVol=mean(bars.slice(i-5,i).map(b=>b.vol));
      const ratio=prevVol>0?vol/prevVol:null;
      const trend=close>ma5&&ma5>ma20&&ma20>ma60?1:close<ma5&&ma5<ma20&&ma20<ma60?-1:0;
      const band=close>ma20+width?1:close<ma20-width?-1:0;
      const features=[sign(close,ma20),sign(dif,dea),rsi>=60?1:rsi<=40?-1:0,band,ratio>=1.2?1:ratio!=null&&ratio<=.8?-1:0];
      out.push({date,close,ma5,ma10,ma20,ma60,width,band,trend,features,ratio,change,rsi,k,d,j:3*k-2*d,dif,dea,hist:2*(dif-dea)});
    }
    return out;
  }
  function similar(series,days){
    const last=series.at(-1), returns=[];
    // Only completed outcomes; retain the latest of overlapping windows.
    for(let i=series.length-1-days;i>=0;i--){
      const r=series[i];
      if(r.trend!==last.trend || r.features.filter((v,j)=>v===last.features[j]).length<4)continue;
      returns.push(series[i+days].close/r.close-1);
      i-=days-1;
    }
    return {days,n:returns.length,up:returns.filter(r=>r>0).length,avg:returns.length?mean(returns):null};
  }
  function divergence(series){
    const a=series.slice(-60),events=[];
    for(const side of [1,-1]){
      const pts=[];
      for(let i=2;i<a.length-2;i++){
        if(a.slice(i-2,i+3).every((x,j)=>j===2||side*(a[i].close-x.close)>0))pts.push(i);
      }
      const j=pts.pop();
      if(j==null||j<a.length-11)continue;
      const i=pts.reverse().find(x=>j-x>=5);
      if(i!=null && side*(a[j].close-a[i].close)>0 && side*(a[j].dif-a[i].dif)<0)
        events.push({j,text:(side>0?'顶':'底')+'背离候选 '+a[i].date.slice(5)+' → '+a[j].date.slice(5)});
    }
    return events.sort((a,b)=>b.j-a.j)[0]?.text||'未见近期背离';
  }
  function levels(bars,last,fib){
    const recent=bars.slice(-20);
    const candidates=[
      ...fib.map(p=>({value:p.value,label:'回撤 '+p.label})),
      ...[5,10,20,60].map(n=>({value:last['ma'+n],label:'MA'+n})),
      {value:Math.min(...recent.map(b=>b.low)),label:'20 日低点'},
      {value:Math.max(...recent.map(b=>b.high)),label:'20 日高点'},
      {value:last.ma20-last.width,label:'布林下轨'},{value:last.ma20+last.width,label:'布林上轨'}
    ];
    function nearest(side){
      const sorted=candidates.filter(p=>side*(p.value-last.close)>.005).sort((a,b)=>side*(a.value-b.value));
      return sorted.filter((p,i)=>!i || Math.abs(p.value-sorted[0].value)>last.close*.002).slice(0,2);
    }
    return {support:nearest(-1),resistance:nearest(1)};
  }
  function breadth(data){
    const rows=[...data.shares.values()].filter(b=>Number.isFinite(b.f3));
    return {up:rows.filter(b=>b.f3>0).length,down:rows.filter(b=>b.f3<0).length,
      flat:rows.filter(b=>b.f3===0).length,n:rows.length,partial:!data.complete};
  }
  return {qualified,indicators,similar,divergence,levels,breadth};
})();
if(typeof module!=='undefined')module.exports=indexStudy;

function createIndexAnalysis({$,stockClock,getBreadth,getLimits}){
  const el=id=>$('ix'+id), fmt=x=>Number.isFinite(x)?x.toFixed(2):'—';
  const pct=x=>x==null?'—':(x>0?'+':'')+fmt(x*100)+'%';
  let ticker,latest,request,signals=[],breadthCache,poolCache;
  const badge=(text,n)=>'<b class="ix-tone" data-dir="'+Math.sign(n)+'">'+text+'</b>';
  const field=(label,number,desc='')=>'<div class="ix-field"><small>'+label+'</small><strong>'+number+'</strong><span>'+desc+'</span></div>';
  function spark(series){
    const rows=series.slice(-40);
    const all=rows.flatMap(b=>[b.close,b.ma20]);
    const lo=Math.min(...all),range=Math.max(...all)-lo||1;
    const path=key=>rows.map((v,i)=>(i?'L':'M')+(4+292*i/Math.max(1,rows.length-1)).toFixed(1)+' '+(64-59*(v[key]-lo)/range).toFixed(1)).join(' ');
    return '<svg viewBox="0 0 300 70" role="img" aria-label="最近 '+rows.length+' 日收盘与 MA20">'+
      [10,35,60].map(y=>'<path d="M0 '+y+'h300" stroke="#304056" stroke-dasharray="3 4"/>').join('')+
      '<path d="'+path('ma20')+'" fill="none" stroke="#ffbd69" stroke-width="1.6"/>'+
      '<path d="'+path('close')+'" fill="none" stroke="#8ebdff" stroke-width="2.1" stroke-linejoin="round"/></svg>';
  }
  function showSignals(rows){
    signals=rows;
    if(!ticker)return;
    el('Signals').innerHTML=rows.length?rows.map(r=>{
      const live=r.live;
      const dir=live?.sign??0;
      return '<span>'+r.days+' 天 '+badge(live?.change==null?'未生成':dir?live.reason:'观望',dir)+' '+pct(live?.change)+'</span>';
    }).join(''):'连接助手并完成参数回测后显示 5 / 10 / 20 天信号';
  }
  async function mood(force=false){
    if(!ticker)return;
    const id=request={},date=latest;
    el('Refresh').disabled=true;
    el('Coverage').textContent='';
    el('Breadth').textContent='正在统计全 A 涨跌…';
    el('Pools').textContent='正在核对涨跌停…';
    const fresh=entry=>!force&&entry&&entry.date===date&&Date.now()-entry.time<180000;
    if(!fresh(breadthCache))breadthCache={date,time:Date.now(),value:getBreadth()};
    if(!fresh(poolCache))poolCache={date,time:Date.now(),value:getLimits(date)};
    await Promise.allSettled([
      breadthCache.value.then(data=>{
        if(id!==request)return;
        const {up,flat,down,n,partial}=indexStudy.breadth(data);
        if(!n)throw Error();
        el('Breadth').innerHTML=badge('涨 '+up,1)+'　平 '+flat+'　'+badge('跌 '+down,-1)+
          '<span class="ix-bar"><i style="width:'+100*up/n+'%"></i><i style="width:'+100*down/n+'%"></i></span>';
        el('Coverage').textContent=data.source+' · '+(partial?'部分样本 ':'')+n+' 只 · '+stockClock(breadthCache.time).slice(11,16)+' 读取';
      }).catch(()=>{if(id===request){el('Coverage').textContent='';el('Breadth').textContent='涨跌家数暂不可用';breadthCache=null;}}),
      poolCache.value.then(p=>{
        if(id!==request)return;
        if(!p.up&&!p.down)throw Error();
        el('Pools').textContent='涨停 '+(p.up?.tc??'—')+'　跌停 '+(p.down?.tc??'—')+' · '+date.slice(5)+(p.up&&p.down?'':' · 股池数据不全');
      }).catch(()=>{if(id===request){poolCache=null;el('Pools').textContent='涨跌停股池暂不可用';}})
    ]);
    if(id===request)el('Refresh').disabled=false;
  }
  el('Refresh').onclick=()=>mood(true);
  for(const b of el('Panel').querySelectorAll('[data-ix-go]'))b.onclick=()=>{
    const node=$(b.dataset.ixGo);
    if(node.tagName==='DETAILS')node.open=true;
    if(node.id==='fibToggle')$('fibFollow').click();
    node.scrollIntoView({block:'start'});
  };
  function update(state,index){
    const panel=el('Panel');
    panel.hidden=!index;
    if(!index){ticker=request=null;signals=[];return;}
    const bars=state.allBars,now=stockClock();
    const provisional=bars.at(-1).date===now.slice(0,10)&&now.slice(11,16)<'15:00';
    const done=(provisional?bars.slice(0,-1):bars).filter(b=>b.vol>0&&b.low>0);
    if(ticker!==index.QuoteID||latest!==bars.at(-1).date)signals=[];
    ticker=index.QuoteID;latest=bars.at(-1).date;
    el('Date').textContent=index.Name+' · '+(done.at(-1)?.date||'—')+' 收盘'+(provisional?' · 盘中 K 线未计入':'');
    el('Main').hidden=done.length<60;
    el('Thin').hidden=done.length>=60;
    if(done.length<60)return;
    const series=indexStudy.indicators(done),last=series.at(-1),prev=series.at(-2);
    const {trend,close,ma5,ma10,ma20,ma60,ratio,rsi,k,d,j,dif,dea,hist,width,band,change}=last;
    const swing=fibonacciSwing(done,findPivots(done));
    const fib=swing.points.length===2?fibonacciLevels(...swing.points.map(v=>v.value)):[];
    const {support,resistance}=indexStudy.levels(done,last,fib);
    const level=p=>p?fmt(p.value)+' · '+p.label:'暂无第二参考位';
    const trendName=trend>0?'多头排列':trend<0?'空头排列':close>ma20?'震荡偏强':close<ma20?'震荡偏弱':'均线附近';
    const volume=ratio==null?'量能不足':(ratio>=1.2?'放量':ratio<=.8?'缩量':'平量')+(change>0?'上涨':change<0?'下跌':'持平');
    const bandName=band>0?'上轨外':band<0?'下轨外':close>=ma20?'上半区':'下半区';
    const cross=prev&&dif>dea&&prev.dif<=prev.dea?'金叉':prev&&dif<dea&&prev.dif>=prev.dea?'死叉':dif>dea?'DIF 在上':dif<dea?'DIF 在下':'两线重合';
    el('Trend').innerHTML=badge(trendName,trend||Math.sign(close-ma20))+'　'+fmt(close)+' 点';
    el('Read').textContent='距 MA20 '+pct(close/ma20-1)+' · '+volume+' · '+(band<0?'跌破下轨，关注能否收回':band>0?'突破上轨，关注能否守住':cross);
    el('Spark').innerHTML=spark(series);
    el('Levels').innerHTML=[['支撑',support],['压力',resistance]].map(([title,arr])=>field(title,arr.length?fmt(arr[0].value):'—',arr.length?arr[0].label+'<br>'+level(arr[1]):'区间内暂无参考位')).join('');
    el('Indicators').innerHTML=
      field('均线 · MA5 / MA10',fmt(ma5)+' / '+fmt(ma10),'MA20 '+fmt(ma20)+' · MA60 '+fmt(ma60))+
      field('MACD · '+cross,fmt(hist),'DIF '+fmt(dif)+' · DEA '+fmt(dea)+'<br>'+indexStudy.divergence(series))+
      field('RSI 14 · '+(rsi>=70?'超买':rsi<=30?'超卖':rsi>50?'偏强':'偏弱'),fmt(rsi),'K '+fmt(k)+' · D '+fmt(d)+' · J '+fmt(j)+'<br>KDJ '+(k>=80&&d>=80?'高位':k<=20&&d<=20?'低位':'中间区'))+
      field('布林带 · '+bandName,fmt(ma20-width)+' – '+fmt(ma20+width),'中轨 '+fmt(ma20))+
      field('量价 · '+volume,ratio==null?'—':fmt(ratio)+' 倍','对比此前 5 日均量');
    const model=impulse.detect(done,60,0),proj=impulse.project(model,'equal');
    const phase=model.reason?'等待新结构':(model.side===1?'上行':'下行')+' · '+(model.tentative?'第 1 浪暂定':model.nodes.length===6?'五浪候选完成':'第 '+model.nodes.length+' 浪候选');
    el('Wave').innerHTML='<b>'+phase+'</b><br>'+(proj.future.length?proj.future.slice(0,2).map(p=>p.label+' '+fmt(p.value)).join('　'):model.reason||proj.message||'等待新拐点');
    el('Fib').innerHTML=fib.length?'<b>'+swing.points.map(p=>fmt(p.value)).join(' → ')+'</b><br>'+fib.filter(p=>p.key||p.label==='50%').map(p=>p.label+' '+fmt(p.value)).join('　'):'暂未识别有效波段';
    el('History').innerHTML=[5,10,20].map(n=>{
      const a=indexStudy.similar(series,n);
      return '<tr><td>'+n+' 天</td><td>'+a.up+'/'+a.n+'</td><td>'+(a.n?fmt(a.up/a.n*100)+'%':'—')+'</td><td>'+pct(a.avg)+'</td><td>'+(a.n<10?'样本少':'')+'</td></tr>';
    }).join('');
    el('Count').textContent='取最近 '+done.length+' 根已收盘日 K';
    showSignals(signals);
    mood();
  }
  return {update,showSignals};
}
