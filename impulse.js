'use strict';

// The chart studies price pivots only. It does not apply the wave screen's entry filters.
const impulse = (() => {
  const eps = 1e-8;
  function trace(bars, side, start) {
    // Mirror a downtrend so all rules can operate on a rising impulse.
    const high = i => side === 1 ? bars[i].high : -bars[i].low;
    const low = i => side === 1 ? bars[i].low : -bars[i].high;
    const last = bars.length - 1;
    const nodes = [{i:start,v:low(start)}];
    const finish = (reason='',edge=null) => ({
      side,reason,edge:edge && {i:edge.i,value:side*edge.v},
      nodes:nodes.map(({i,v},n)=>({i,value:v*side,n,date:bars[i].date}))
    });
    if (last-start<4) return finish('起点之后还没有 4 根日 K，等待首段走势。');
    const noise=Math.max(bars[start].atr || 0,Math.abs(low(start))*.01);
    for(let n=1;n<=5;n++) {
      const prev=nodes[n-1], up=n%2===1;
      const length=nodes[1]?.v-nodes[0].v;
      const level=up?high:low, opposite=up?low:high, dir=up?1:-1;
      const threshold=n===1?Math.max(Math.abs(prev.v)*.05,noise*2):Math.max(length*.236,noise*.75);
      const bound=n===2?nodes[0].v:n===4?nodes[1].v:null;
      let edge=null, reversal=0, locked=false;
      for(let i=prev.i+1;i<=last;i++) {
        if (bound!==null && low(i)<=bound+eps)
          return finish(n===2?'第 2 浪回到起点，原计数失效。':'第 4 浪进入第 1 浪价格区间，普通推动浪假设失效。');
        if (up && n>1 && low(i)<prev.v-eps)
          return finish('价格越过第 '+(n-1)+' 浪转折点，原计数失效。');
        if (!up && high(i)>prev.v+eps)
          return finish('前一浪仍在延伸，等待新的转折点。');
        if(!edge || dir*(level(i)-edge.v)>eps) {
          edge={i,v:level(i)};
          reversal=0;
          continue;
        }
        reversal=Math.max(reversal,dir*(edge.v-opposite(i)));
        const span=dir*(edge.v-prev.v);
        if (span+eps<threshold || i-edge.i<2 || (n===1 && edge.i-start<4)) continue;
        if (n===3 && (edge.v<=nodes[1].v+eps || span+eps<length*.618)) continue;
        if (n===5 && edge.v<=nodes[3].v+eps) continue;
        if (!up && reversal+eps<Math.max(noise*.75,length*.236)) continue;
        if (up && reversal+eps<Math.max(noise*.75,span*.236)) continue;
        if (n===5 && nodes[3].v-nodes[2].v+eps<Math.min(length,span))
          return finish('第 3 浪最短，不符合普通推动浪规则。');
        nodes.push(edge);
        locked=true;
        break;
      }
      if (!locked && n===1 && edge && edge.i-start>=4 && edge.v-prev.v+eps>=threshold) {
        // A fresh high/low has not yet been confirmed as a pivot.
        nodes.push(edge);
        return {...finish(),tentative:true};
      }
      if (!locked) return finish(n===1?'未找到足够显著且已转折的第 1 浪。':'',edge);
    }
    return finish();
  }

  function detect(bars,lookback=60,direction=0) {
    const data=bars.slice(-lookback);
    if (data.length<7 || data.some(b=>![b.open,b.high,b.low,b.close].every(Number.isFinite) ||
        b.low<=0 || b.high<Math.max(b.open,b.close) || b.low>Math.min(b.open,b.close))) {
      return {bars:data,nodes:[],reason:'可用日线不足 7 根或价格异常，暂不数浪。'};
    }
    const choices=[];
    for(const side of direction?[direction]:[1,-1]){
      const value=i=>side===1?data[i].low:-data[i].high;
      let base=0;
      for(let i=1;i<data.length;i++)if(value(i)<value(base))base=i;
      const primary=trace(data,side,base);
      choices.push(primary);
      if(!primary.reason && !primary.tentative && primary.nodes.length<6)continue;
      // If a larger structure has broken down, try a more recent, unbroken local pivot.
      const floor=primary.nodes.length===6?primary.nodes[5].i:base+1;
      for(let i=data.length-5;i>=Math.max(floor,4);i--){
        if(data.slice(i-4).some((_,j)=>value(i-4+j)<value(i)))continue;
        const sub=trace(data,side,i);
        if(!sub.reason)choices.push({...sub,local:true});
      }
    }
    // Prefer a confirmed swing. A newer structure supersedes an older one.
    const rank=r=>r.reason?0:r.nodes.length===6?1:r.tentative?2:r.nodes.length>=3?4:3;
    choices.sort((a,b)=>rank(b)-rank(a)||b.nodes[0].i-a.nodes[0].i);
    return {bars:data,...choices[0]};
  }

  function project(model,mode) {
    const {bars,nodes,side,reason,edge}=model;
    const future=[], n=nodes.length;
    const stop=message=>({future:[],message});
    if (reason) return stop(reason);
    if(n===6) return stop('五浪候选已走完。等待新结构，不继续外推。');
    const close=side*bars.at(-1).close;
    const p=nodes.map(x=>side*x.value), size=p[1]-p[0];
    const limit=n===2?p[0]:n===3?p[2]:n===4?p[1]:p[4];
    const invalid=side*limit;
    const ref=n<=3?p[1]:p[3];
    const seen=edge?.value*side;
    const failed=mode==='fail';
    if(failed) {
      const distance=close-limit;
      if(distance<=eps) return stop('已触及失效位，等待新的转折确认。');
      const first=limit+distance*.38, retest=Math.min(close-distance*.08,Math.max(first+distance*.18,ref-size*.04));
      for(const [label,value] of [['回撤',first],['反抽',retest],['失效',limit]]) future.push({label,value:value*side});
      return {future,invalid,failed,ref:ref*side,message:'若反抽受阻并越过失效位，取消当前数浪，等待重新识别。'};
    }
    const hints=[];
    if(model.tentative)hints.push('第 1 浪尚未确认，后续路径假设它在当前极值处结束。');
    const factor=mode==='extended'?1.618:1;
    const add=(i,v)=>{
      if(i===n && Number.isFinite(seen) && (i%2?seen>=v:seen<=v)) {
        hints.push('第 '+i+' 浪已触及或越过比例位，以实际极值暂代。');
        v=seen;
      }
      p[i]=v;
      future.push({n:i,label:i+'浪',value:v*side,observed:i===n && v===seen});
    };
    if(n<=2) add(2,p[1]-size*.5);
    if(n<=3) add(3,p[2]+size*factor);
    if(n<=4) add(4,p[3]-(p[3]-p[2])*.382);
    if(n<=5) add(5,p[4]+size);
    // Preserve earlier valid legs, but never extend past a broken constraint.
    for(const [j,pt] of future.entries()){
      const i=pt.n;
      let issue;
      if(pt.value<=0)issue='价格超出有效范围';
      else if(i===2 && p[2]<=p[0]+eps)issue='第 2 浪回到起点';
      else if(i===3 && p[3]<=p[1]+eps)issue='第 3 浪未越过第 1 浪极值';
      else if(i===4 && p[4]<=p[1]+eps)issue='第 4 浪会进入第 1 浪区间';
      else if(i===5 && p[5]<=p[3]+eps)issue='第 5 浪无法超过第 3 浪极值';
      else if(i===5 && p[3]-p[2]+eps<Math.min(size,p[5]-p[4]))issue='第 3 浪将成为最短推动浪';
      if(issue){
        hints.push(issue+'，不推演第 '+i+' 浪及以后。');
        future.length=j;
        break;
      }
    }
    return {future,invalid,ref:side*ref,message:hints.join('')};
  }
  return {detect,project};
})();
if(typeof module!=='undefined') module.exports=impulse;
