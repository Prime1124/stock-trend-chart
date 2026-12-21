'use strict';

// Only the final bar may be a live quote. Baselines always end before the volume spike.
const flowRules=(()=>{
  const names={M1:'半分位洗盘',M2:'强势横盘突破',M3:'双试盘承接',M4:'二次建仓'};
  const defaults={low:30,volume:2,body:5,days:7,shrink:70,band:10,wick:1.5,drop:3,recover:70,minutes:30};
  const eps=1e-8;
  const mean=bars=>bars.reduce((s,b)=>s+b.v,0)/bars.length;
  const high=bars=>Math.max(...bars.map(b=>b.h));
  const low=bars=>Math.min(...bars.map(b=>b.l));
  const midpoint=b=>(b.o+b.c)/2;
  function analyze(bars,options={}) {
    const p={...defaults,...options},last=bars.length-1,t=bars[last],hits=[];
    if (last<61) return {hits,short:true,reason:'需要至少 61 个历史交易日'};
    const spikes=[],anchors=[];
    for(let i=Math.max(60,last-2*p.days-1);i<last;i++) {
      const a=bars[i],multiple=a.v/mean(bars.slice(i-5,i));
      if(multiple+eps<p.volume) continue;
      const range=bars.slice(i-60,i),floor=low(range),top=high(range);
      const position=top===floor?0:100*(bars[i-1].c-floor)/(top-floor);
      const spike={i,d:a.d,multiple,position,mid:midpoint(a),v:a.v};
      spikes.push(spike);
      if(position<=p.low+eps && a.c>a.o && 100*(a.c/a.o-1)+eps>=p.body) anchors.push(spike);
    }
    const holds=(part,a)=>part.every(b=>b.c+eps>=a.mid);
    const shrinking=(part,a)=>100*mean(part)<=a.v*p.shrink+eps;
    // Keep the newest valid setup independently for each model.
    const found=id=>hits.some(h=>h.id===id);
    for(const a of anchors.reverse()) {
      const days=last-a.i;
      if(days<=p.days) {
        const part=bars.slice(a.i+1);
        if (!found('M1') && t.c<bars[a.i].c && holds(part,a) && 100*t.v<=p.shrink*a.v+eps) {
          hits.push({id:'M1',a,days,ratio:100*t.v/a.v,level:a.mid});
        }
        if (!found('M2') && days>=2) {
          const platform=part.slice(0,-1);
          const band=100*(high(platform)/low(platform)-1);
          const level=Math.max(bars[a.i].h,high(platform));
          if(holds(platform,a) && band<=p.band+eps && t.c>level && t.c>t.o) {
            hits.push({id:'M2',a,days,band,level});
          }
        }
      }
      if (!found('M4')) {
        for (let j=spikes.length-1;j>=0;j--) {
          const b=spikes[j],second=bars[b.i];
          if(b.i-a.i<2 || b.i-a.i>p.days+1 || last-b.i>p.days || b.mid<=a.mid+eps ||
              second.c<=second.o || 100*(second.c/second.o-1)+eps<p.body) continue;
          const firstWash=bars.slice(a.i+1,b.i),secondWash=bars.slice(b.i+1);
          if(holds(firstWash,a) && holds(secondWash,b) && shrinking(firstWash,a) && shrinking(secondWash,b)) {
            hits.push({id:'M4',a,b,days:last-b.i,firstRatio:100*mean(firstWash)/a.v,
              ratio:100*mean(secondWash)/b.v,level:b.mid});
            break;
          }
        }
      }
    }
    // Two distinct completed probe sessions must precede today's intraday recovery.
    let candidate;
    for(const a of spikes.slice().reverse()) {
      if(last-a.i>p.days || a.position>p.low+eps) continue;
      const pile=spikes.find(b=>b.i>a.i && b.i<=a.i+4);
      if (!pile) continue;
      const probes=[];
      for(let i=a.i;i<last;i++) {
        const b=bars[i],wick=b.h-Math.max(b.o,b.c);
        if(wick+eps>=p.wick*Math.max(.01,Math.abs(b.c-b.o)) && b.h+eps>=1.03*bars[i-1].c)
          probes.push(b.d);
      }
      if (probes.length>=2) {
        candidate={id:'M3',a,b:pile,days:last-a.i,probes:probes.slice(-2)};
        break;
      }
    }
    const reason=hits.length || candidate?'':!spikes.length?'近期未达到放量门槛':
      !anchors.length?'未满足低位放量阳线或双试盘条件':'有低位放量阳线，后续调整或突破未达标';
    return {hits,candidate,reason};
  }
  // Inputs are consecutive one-minute closing prices in fen. Never infer the
  // order of the high and low from a daily candle.
  function rebound(points,previous,options={}) {
    const p={...defaults,...options};
    if (!points?.length || !(previous>0) || points.some(row=>!(row[0]>0))) return null;
    const prices=[Math.round(previous*100),...points.map(row=>row[0])];
    for(let i=1;i<prices.length-1;i++) {
      const peak=Math.max(...prices.slice(Math.max(0,i-p.minutes),i));
      const trough=prices[i],drop=100*(1-trough/peak);
      if(drop+eps<p.drop) continue;
      for(let j=i+1;j<prices.length && j<=i+p.minutes;j++) {
        if(prices[j]<trough) break;
        const recover=100*(prices[j]-trough)/(peak-trough);
        if(recover+eps>=p.recover) return {drop,recover,from:i,to:j,peak:peak/100,trough:trough/100};
      }
    }
    return null;
  }
  return {names,defaults,analyze,rebound};
})();
if(typeof module!=='undefined') module.exports=flowRules;
