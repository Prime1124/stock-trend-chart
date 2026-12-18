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
  return {reference,accepts,tails,labels,bucket,eligible,analyze};
})();
if (typeof module!=='undefined') module.exports=pullbackRules;
