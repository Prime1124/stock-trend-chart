'use strict';

const pullbackRules = (() => {
  const {sealed}=typeof module==='undefined'?baseVolumeRules:require('./base-volume-rules.js');
  const fen=n=>Math.round(n*100);
  const accepts=symbol=>/^(?:1\.6|0\.[03])\d{5}$/.test(symbol);
  const fields=[['o','开'],['c','收'],['h','高'],['l','低']];
  const tails=t=>fields.filter(([k])=>fen(t[k])%100===22).map(([k,label])=>label+' '+t[k].toFixed(2));
  const labels={I4:'70% ≤ 比例 ≤ 100%',I5:'100% < 比例 ≤ 150%',I6:'150% < 比例 ≤ 200%'};
  // Compare integer shares before rounding the displayed percentage.
  function bucket(today,anchor) {
    const a=Math.round(today*100), b=Math.round(anchor*100);
    if (!(a>0 && b>0) || a*10<b*7 || a>b*2) return null;
    return a<=b?'I4':a*2<=b*3?'I5':'I6';
  }
  // Tencent describes cash dividends and bonus shares per 10 existing shares.
  function reference(previous,event) {
    if (!event) return previous;
    const text=event.FHcontent||'';
    if (!/^10(?:派[\d.]+元|送[\d.]+股|转[\d.]+股)+$/.test(text)) return null;
    const cash=Number(text.match(/派([\d.]+)/)?.[1]||0);
    const shares=Array.from(text.matchAll(/[送转]([\d.]+)/g),m=>+m[1]).reduce((x,y)=>x+y,0);
    const price=(previous*10-cash)/(10+shares);
    return price>0?fen(price+1e-9)/100:null;
  }
  function eligible(q,t,tail) {
    return fen(t.c)<fen(q.previous) && (!tail || tails(t).length>0);
  }
  function analyze(code,bars,prior,tail=true) {
    const end=bars.length-1;
    if (end<20) return {reason:'不足 20 个历史交易日'};
    const t=bars[end],y=bars[end-1],hits=tails(t);
    if (tail && !hits.length) return {reason:'开、高、低、收均未出现 .22'};
    if (fen(t.c)>=fen(y.c)) return {reason:'当前价格未低于昨收 '+y.c.toFixed(2)};
    let i=end-1;
    for (;i>=end-10;i--) {
      if (bars[i].d!==prior.at(i-end)) return {reason:'回看区间存在停牌或缺失日线'};
      const ref=reference(bars[i-1].c,bars[i].event);
      if (ref===null) return {reason:'除权参考价待核实'};
      if (sealed(bars,i,code,ref)) break;
      if (bars[i].event) return {reason:'近 10 日除权后未识别到收盘涨停'};
    }
    if (i<end-10) return {reason:'此前 10 个交易日内未发现收盘涨停'};
    const anchor=bars[i],days=end-i;
    if (fen(t.c)>=fen(anchor.c)) return {reason:'当前价格未低于 '+anchor.d+' 涨停价 '+anchor.c.toFixed(2)};
    if (fen(t.c)<fen(anchor.l)) return {reason:'当前价格已低于 '+anchor.d+' 涨停日最低价 '+anchor.l.toFixed(2)};
    const model=bucket(t.v,anchor.v),ratio=100*t.v/anchor.v;
    if (!model) return {reason:'成交量为涨停日的 '+ratio.toFixed(3)+'%，超出 70% 至 200% 范围'};
    return {anchor,days,t,y,hits,model,ratio};
  }
  // The observation period starts after the signal and ends on a completed session.
  function quiet(code,bars,calendar,tracking=false) {
    const end=bars.length-1;
    const miss=reason=>({reason});
    const gap=()=>({reason:'观察区间有停牌、缺失日线或日期不一致',incomplete:true});
    if (calendar.length<14 || end<1 || bars[end].d!==calendar.at(-1)) return gap();
    let days=13;
    if (tracking) {
      for (days=1;days<=12;days++) {
        const b=bars[end-days];
        if (!b || b.d!==calendar.at(-1-days)) return gap();
        if (tails(b).length) break;
      }
      if (days>12) return miss('此前 1 至 12 个交易日未出现 .22');
    }
    const i=end-days;
    if (i<20) return {reason:'信号日前不足 20 个交易日',short:true};
    const anchor=bars[i];
    if (anchor.d!==calendar.at(-1-days)) return gap();
    const hits=tails(anchor);
    if (!hits.length) return miss(anchor.d+' 的开、高、低、收均未出现 .22');
    let peak=-Infinity,peakDay;
    for (let j=i+1;j<=end;j++) {
      const b=bars[j];
      if (b.d!==calendar.at(j-end-1)) return gap();
      const ref=b.reference??reference(bars[j-1].c,b.event);
      if (!(ref>0)) return {reason:b.d+' 除权参考价待核实',incomplete:true};
      const limit=sealed(bars,j,code,ref);
      const body=fen(b.c)*100>=fen(b.o)*105;
      if (limit || body) return miss(anchor.d+' 出现 .22，'+b.d+' 出现'+
        (limit && body?'收盘涨停和大阳线':limit?'收盘涨停':'大阳线'));
      const gain=100*(fen(b.c)-fen(b.o))/fen(b.o);
      if (gain>peak) {peak=gain;peakDay=b.d;}
    }
    return {days,anchor,hits,first:bars[i+1].d,last:bars[end].d,peak,peakDay};
  }
  return {quiet,reference,accepts,tails,labels,bucket,eligible,analyze};
})();
if (typeof module!=='undefined') module.exports=pullbackRules;
