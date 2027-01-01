'use strict';

// All dates are exchange dates. Only rows through the requested close are supplied.
const singleRules = (() => {
  const versions = ['V4.4-A','V5.1-A','V5.1-B','V4.4-B'];
  const main = code => /^(00[0-3]|60[0-5])\d{3}$/.test(code);
  function mean(a,i,n) {
    if (i<n-1) return NaN;
    let s=0;
    for(let j=i-n+1;j<=i;j++) s+=a[j];
    return Math.round(s/n*1e10)/1e10;
  }
  function trend(index) {
    const c=index.map(t=>t.c), i=c.length-1, ma=mean(c,i,60), prior=mean(c,i-5,60);
    if (!Number.isFinite(prior) || !Number.isFinite(ma)) throw Error('上证指数不足 65 日');
    return {close:c[i],ma,prior,up:c[i]>ma && ma>prior};
  }
  function pick(rows) {
    const base=rows.filter(r=>r.hot<=.25 && r.rsrank<=.20 && r.br>=.30 && r.br<=.70 &&
      r.b3>0 && r.low5<=.005+1e-10 && r.loc>=.5);
    const preferred=r=>+(r.turn>=3 && r.turn<=10);
    const top=base.sort((a,b)=>preferred(b)-preferred(a)||b.adv-a.adv||a.code.localeCompare(b.code))[0];
    if(top) return {...top,path:'V4.2 优先'};
    const extra=rows.filter(r=>r.hot<=.20 && r.rsrank<=.15 && r.br>.50)
      .sort((a,b)=>a.rsrank-b.rsrank || a.code.localeCompare(b.code))[0];
    return extra ? {...extra,path:'V4.3 补选'} : null;
  }
  function excluded(row,version) {
    if (!row) return '';
    if (version.endsWith('A')) return row.gap>=.02-1e-12?'信号日高开达到 2%':'';
    return row.decay<=.25 && row.r20>=.08-1e-12 && row.hot<=.1?'绿柱比、20 日涨幅和行业排名同时触发过热条件':'';
  }
  function decide(v,first,restart) {
    if (first && !excluded(first,v)) return first;
    return v.startsWith('V5.') && restart?.up ? restart : null;
  }
  function observe(bars,code,name,industry,start) {
    const close=bars.map(b=>b.c), tp=bars.map(b=>(b.h+b.l+b.c)/3);
    const sma=n=>close.map((_,i)=>mean(close,i,n));
    const [m3,m5,m10,m20]=[3,5,10,20].map(sma);
    const bbi=close.map((_,i)=>(m3[i]+mean(close,i,6)+mean(close,i,12)+mean(close,i,24))/4);
    function spread(i) {
      const mid=mean(bbi,i,11);
      let sum=0;
      for(let j=i-10;j<=i;j++) sum+=(bbi[j]-mid)**2;
      return sum;
    }
    const isMain=main(code), days=[], last={};
    let fast=close[0],slow=fast,dea=0,wave=null,watch=null,flower=false,lastCross=-100,positive=false;
    for(let i=0;i<bars.length;i++) {
      const {d,o,c,h,l}=bars[i];
      let technical;
      if(isMain) {
        fast+=(c-fast)*2/13; slow+=(c-slow)*2/27;
        const dif=fast-slow;
        dea+=(dif-dea)*.2;
        const hist=2*(dif-dea), sign=Math.sign(hist), price=sign>0?h:l;
        const water=sign*dif>0 && sign*dea>0;
        if (sign && wave?.sign!==sign) {
          if(wave) {
            const prev=last[wave.sign];
            if(prev?.water && wave.water && (wave.price-prev.price)*wave.sign>0 &&
                wave.peak<=prev.peak*.8*(1+1e-12)) {
              const gap=wave.at-prev.at;
              watch=wave.sign<0 && i>=83 && gap>=10 && gap<=30 ?
                {i,floor:wave.price,decay:wave.peak/prev.peak,setup:d,interval:gap}:null;
            }
            last[wave.sign]=wave;
          }
          wave={sign,price,at:i,water,peak:Math.abs(hist)};
        } else if(sign) {
          wave.peak=Math.max(wave.peak,Math.abs(hist));
          if((price-wave.price)*sign>0) Object.assign(wave,{price,at:i,water});
        }
        const next=m5[i]>m10[i] && m10[i]>m20[i] && m5[i]>m5[i-1] && m10[i]>m10[i-1] &&
          m20[i]>m20[i-1] && m5[i]-m20[i]>m5[i-1]-m20[i-1]+1e-10;
        const pos=tp[i]-mean(tp,i,84)>1e-10;
        if(pos && !positive && i>=84) lastCross=i;
        positive=pos;
        if(watch && (i-watch.i>10 || l<watch.floor)) watch=null;
        if(watch && next && !flower) {
          if(d>=start && c>m5[i] && c<1.08*m5[i] && m3[i]>m3[i-1] && positive && i-lastCross<10 &&
              c>bbi[i] && bbi[i]>bbi[i-1] && spread(i)>spread(i-1)) {
            technical={...watch,gap:o/close[i-1]-1,low5:l/m5[i]-1,loc:h>l?(c-l)/(h-l):.5};
          }
          watch=null;
        }
        flower=next;
      }
      if(i>=19 && d>=start) days.push({code,name,industry,isMain,date:d,c,l,h,above:c>m20[i],
        m10:m10[i],m20:m20[i],r5:c/close[i-5]-1,r20:i>=20?c/close[i-20]-1:null,
        ranked:i>=59,technical,turn:bars[i].turn,adv:bars[i].adv});
    }
    return days;
  }
  function rank(a,field,key) {
    a.sort((x,y)=>y[field]-x[field]);
    for(let i=0,j;i<a.length;i=j) {
      j=i+1;
      while(j<a.length && a[j][field]===a[i][field]) j++;
      for(let k=i;k<j;k++) a[k][key]=(i+1+j)/(2*a.length);
    }
  }
  function cross(rows,prior) {
    const board=rows.filter(r=>r.isMain);
    const br=board.length?board.filter(r=>r.above).length/board.length:NaN;
    rank(board.filter(r=>r.ranked),'r20','rs');
    const groups=new Map();
    for(const r of rows) if(r.industry) {
      if(!groups.has(r.industry)) groups.set(r.industry,[]);
      groups.get(r.industry).push(r);
    }
    const valid=[];
    for(const g of groups.values()) if(g.length>=10) {
      rank(g,'r5','rsrank');
      const m=g.length>>1;
      valid.push({g,median:(g[m].r5+g[(g.length-1)>>1].r5)/2});
    }
    rank(valid,'median','hot');
    const pool=[];
    for(const {g,hot} of valid) for(const r of g) {
      if(!r.technical || !r.isMain || !(r.adv>0 && r.turn>=0 && r.turn<=20) ||
         hot>.50 || r.rsrank>1/3) continue;
      pool.push({...r,...r.technical,br,b3:br-prior,hot});
    }
    return {br,first:pick(pool),pool,groups:valid.length,board:board.length};
  }

  // Find the first valid recovery for each original V4.3 pick before applying the index filter.
  function restart(series,dates,seeds,up) {
    const used=new Set(), picks=[];
    for(const [code,seedDates] of seeds) {
      const a=series.get(code);
      if(!a) continue;
      for(let b=21;b<a.length-1;b++) {
        const pre=a[b-1], start=a[b];
        if(!start || !pre?.ranked || !(pre.c>pre.m10 && start.c<start.m10 && pre.m10>pre.m20 &&
            pre.m10>a[b-2]?.m10 && pre.m20>a[b-6]?.m20)) continue;
        if(a.slice(b-10,b).filter(t=>t && t.c>=t.m10).length<7) continue;
        const s=seedDates.filter(i=>b-i>=5 && b-i<=40).at(-1);
        if(s==null || used.has(code+':'+s) || !a[s]) continue;
        const gain=Math.max(...a.slice(s+1,b).filter(Boolean).map(t=>t.c))/a[s].c-1;
        if(gain<.1-1e-10) continue;
        let j=b+1;
        while(j<a.length && a[j] && a[j].c<=a[j].m10) j++;
        const r=a[j];
        if(!r || j-b>8 || a.slice(b-21,j+1).includes(undefined) || !(r.c>r.m20 && r.c>a[j-1].c &&
            r.m20>a[j-5].m20 && r.turn>=0 && r.turn<=20 && r.adv>0)) continue;
        const pull=a.slice(b,j);
        if(pull.some(t=>t.l<.96*t.m20 || t.c<.98*t.m20)) continue;
        const hit=pull.findIndex(t=>Math.abs(t.l/t.m20-1)<=.0200000001);
        if(hit<0 || !pull.slice(hit).some(t=>t.c>=t.m20 && t.c>=(t.h+t.l)/2)) continue;
        const floor=Math.min(...pull.map(t=>t.l));
        if(r.l<floor) continue;
        used.add(code+':'+s);
        if(j===dates.length-1) picks.push({...r,restart:true,up,seed:dates[s],setup:dates[b],
          touch:pull[hit].date,gain,floor,rs:pre.rs,path:'二次启动 M'});
      }
    }
    return picks.sort((a,b)=>a.rs-b.rs || b.adv-a.adv || a.code.localeCompare(b.code));
  }
  function evaluate(universe,index,archive) {
    const dates=index.map(r=>r.d), last=dates.length-1, t=trend(index);
    const sessions=new Map(dates.map(d=>[d,[]]));
    for(const days of universe.values()) for(const r of days) sessions.get(r.date)?.push(r);
    const seeds=new Map(),breadth=[];
    let today;
    for(let i=0;i<=last;i++) {
      const date=dates[i];
      today=cross(sessions.get(date),breadth[i-3]);
      breadth.push(today.br);
      if(last-i>48 || last-i<6) continue;
      const seed=date<=archive.asof?archive.history.find(r=>r.date===date && !r.restart):today.first;
      if(!seed) continue;
      if(!seeds.has(seed.code)) seeds.set(seed.code,[]);
      seeds.get(seed.code).push(i);
    }
    const series=new Map();
    for(const code of seeds.keys()) {
      const map=new Map((universe.get(code)||[]).map(r=>[r.date,r]));
      series.set(code,dates.map(d=>map.get(d)));
    }
    const restarts=restart(series,dates,seeds,t.up);
    return {...today,date:dates[last],trend:t,restarts,seedCount:seeds.size};
  }
  return {versions,main,pick,excluded,decide,trend,observe,cross,restart,evaluate};
})();
if (typeof module!=='undefined') module.exports=singleRules;
