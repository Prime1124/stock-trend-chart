'use strict';

const baseVolumeRules = (() => {
  const levels=['缩量观察','1.5 倍预警','1.8 倍预警','倍量触发'];
  const filters={
    narrow:'整理振幅 ≤ 12%', descending:'昨量低于前天', deep:'昨量 ≤ 基准量的 70%',
    restored:'今日量 ≥ 基准量', morning:'上午已达 2 倍',
    near:'现价距涨停价 ≤ 5%', index:'上证站上上行 MA20', surge:'涨停日量 ≥ 基准量的 1.5 倍',
    breakout:'突破整理区间最高价'
  };
  const fen=n=>Math.round(n*100);
  const rate=code=>/^[489]/.test(code)?30:/^(30|68)/.test(code)?20:10;
  // Tencent STAR Market volumes may be in shares. Sina input is already in lots.
  function quoteDivisor(q) {
    if (q.amount>0 && q.price>0 && q.volume>0) return q.amount/q.volume/q.price<10?100:1;
    return q.symbol.startsWith('1.68')?100:1;
  }
  function morningLots(points,currentLots) {
    if (points.length<120 || !(currentLots>0)) return null;
    const total=points.reduce((a,b)=>a+b[1],0);
    const divisor=total>currentLots*10?100:1;
    const fraction=total/divisor/currentLots;
    if (!Number.isFinite(fraction) || fraction<.85 || fraction>1.03) return null;
    const am=points.slice(0,120).reduce((s,b)=>s+b[1],0)/divisor;
    return am>=0 && am<=currentLots*1.01?am:null;
  }
  function sealed(bars,i,code,reference) {
    // Use unadjusted prices and integer fen for tick rounding. Skip IPO exemptions.
    if (i< (rate(code)===30?1:5)) return false;
    const previous=fen(reference??bars[i-1].c);
    const limit=Math.floor((previous*(100+rate(code))+50)/100);
    return limit>previous && fen(bars[i].h)===limit && fen(bars[i].c)===limit;
  }
  function analyze(code,bars,{min=3,max=20,support='low',closed=true}={}) {
    const end=bars.length-1;
    if (end<min+2) return {reason:'有效日线不足'};
    const t=bars[end], y=bars[end-1], p=bars[end-2];
    // Exclude today's bar from both the anchor search and the two shrink days.
    let i=end-1;
    for (;i>=Math.max(1,end-max-1);i--) if (sealed(bars,i,code)) break;
    if (i<Math.max(1,end-max-1)) return {reason:'回看窗口内未识别到收盘涨停'};
    const anchor=bars[i], base=bars[i-1], days=end-i-1;
    if (days<min) return {reason:anchor.d+' 涨停后仅整理 '+days+' 天'};
    const zone=bars.slice(i+1,end), price=anchor.h;
    const breach=b=>fen(support==='low'?b.l:b.c)<fen(price) ||
      (support==='recover' && fen(b.l)*100<fen(price)*97);
    const bad=zone.find(breach);
    if (bad) return {reason:bad.d+' 跌破支撑条件，涨停价 '+price.toFixed(2)};
    if (breach(t)) return {reason:!closed && support!=='low' && (support==='close' || fen(t.l)*100>=fen(price)*97)
      ?'最新价低于涨停价，待收盘复核':'今日跌破支撑条件，涨停价 '+price.toFixed(2)};
    if (p.v>=base.v || y.v>=base.v) return {reason:'前天、昨天未连续低于 '+base.d+' 的基准量'};
    // Require body coverage in every volume tier. Wicks are irrelevant.
    if (fen(y.c)>=fen(y.o)) return {reason:'未形成阳包阴，昨日未收阴'};
    if (fen(t.o)>fen(y.c)) return {reason:'未形成阳包阴，今开高于昨收 '+y.c.toFixed(2)};
    if (fen(t.c)<fen(y.o)) return {reason:(closed?'未形成阳包阴，今收':'暂未形成阳包阴，最新价')+
      '低于昨开 '+y.o.toFixed(2)};
    const ratio=t.v/y.v;
    const stage=ratio>=2?3:ratio>=1.8?2:ratio>=1.5?1:0;
    const high=Math.max(...zone.map(b=>b.h)), low=Math.min(...zone.map(b=>b.l));
    return {i,days,anchor,base,t,y,p,price,ratio,stage,high,low,
      label:stage===3?(closed?'收盘倍量确认':'盘中倍量触发'):levels[stage],
      remaining:Math.max(0,2*y.v-t.v)};
  }
  function flags(h,market,morningVolume) {
    return {narrow:h.high<=h.low*1.12+1e-8,descending:h.y.v<h.p.v,deep:h.y.v*10<=h.base.v*7,
      restored:h.t.v>=h.base.v,
      morning:morningVolume!=null && morningVolume>=2*h.y.v,
      near:Math.abs(h.t.c/h.price-1)<=.05+1e-9,index:market,
      surge:h.anchor.v>=1.5*h.base.v,breakout:h.t.c>h.high};
  }
  function market(index) {
    if (index.length<21 || index.slice(-21).some(b=>!(b.c>0))) return null;
    const ma=index.slice(-20).reduce((sum,b)=>sum+b.c,0)/20;
    return index.at(-1).c>ma+1e-9 && index.at(-1).c>index.at(-21).c;
  }
  return {analyze,flags,levels,filters,market,sealed,quoteDivisor,morningLots};
})();
if (typeof module!=='undefined') module.exports=baseVolumeRules;
