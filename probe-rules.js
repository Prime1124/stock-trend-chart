'use strict';

// Evaluate only the supplied prefix of a daily series. No future pivot confirmation.
const probeRules = (() => {
  const labels = ['洗盘候选', '二次试盘预警', '倍量突破确认'];
  const avg = (bars, fn) => bars.reduce((s,b) => s + fn(b), 0) / bars.length;
  const eps = 1e-8;
  const amount = b => b.v * (b.o + b.h + b.l + b.c) / 4;
  const ma = (t, i, n) => avg(t.slice(i-n+1,i+1), b => b.c);
  function testHigh(t, i) {
    const b = t[i], wick = b.h - Math.max(b.o,b.c);
    return wick > 0 && wick + eps >= 2 * Math.abs(b.c-b.o) &&
      b.h + eps >= t[i-1].c * 1.04;
  }
  function base(t,i) {
    if (!testHigh(t,i)) return null;
    const range = t.slice(i-119,i+1);
    const high = Math.max(...range.map(b=>b.h)), low = Math.min(...range.map(b=>b.l));
    const position = (t[i].c-low)/(high-low), drawdown = 1-t[i].c/high;
    if (position > .35+eps || drawdown < .15-eps) return null;
    const line = ma(t,i,120);
    if (Math.abs(t[i].h/line-1) > .03+eps) return null;
    return {first:t[i], position, drawdown, line};
  }
  function compact(t,i) {
    const lines = [5,14,28].map(n => ma(t,i,n));
    return Math.max(...lines)/Math.min(...lines)-1;
  }
  // Look for a new low, then a rebound and a later pullback. Do not
  // count the low and rebound on a single bar with unknown price order.
  function wash(t,i,end) {
    if (end < i+5) return null;
    let w = i+1;
    for (let k=i+2;k<=end;k++) if (t[k].l < t[w].l) w=k;
    if (w-i < 3 || w-i > 15 || w+2 > end ||
        t.slice(i-19,i+1).some(b=>b.l <= t[w].l)) return null;
    const ratio = avg(t.slice(w-2,w+1),amount) / avg(t.slice(i-4,i+1),amount);
    if (ratio > .7+eps) return null;
    let peak = w+1;
    for (let k=w+2;k<=end;k++) if (t[k].h > t[peak].h) peak=k;
    if (peak === end || t[peak].h + eps < t[w].l*1.05 ||
        t[end].c >= t[peak].c || t.slice(peak+1,end+1).some(b=>b.l < t[w].l)) return null;
    const spread = compact(t,end);
    if (spread > .03+eps) return null;
    return {bottom:t[w], rebound:t[peak], ratio, spread, ready:t[end]};
  }
  function breakout(b,y,resistance) {
    return b.c > resistance && b.c > b.o && b.c+eps >= 1.05*y.c &&
      b.c-b.o+eps >= .65*(b.h-b.l) && b.v >= 2*y.v;
  }
  function analyze(t,closed=true) {
    const n = t.length-1, today=t[n];
    if (n < 124) return {reason:'不足 125 根有效日线'};
    let found = false, candidate;
    for (let i=n-5; i>=Math.max(n-39,119); i--) {
      const start = base(t,i);
      if (!start) continue;
      found = true;
      // A warning remains actionable through the third following session.
      // Check the pre-test setup as it stood BEFORE the second test.
      for (let j=n; j>=Math.max(n-3,i+6); j--) {
        const b=t[j];
        if (!testHigh(t,j) || Math.abs(b.h/t[i].h-1) > .03+eps ||
            b.v+eps < 1.5*avg(t.slice(j-5,j),x=>x.v)) continue;
        const setup = wash(t,i,j-1);
        if (!setup || t.slice(j).some(x=>x.l < setup.bottom.l)) continue;
        const level = Math.max(t[i].h,b.h);
        if (t.slice(i+1,j).some(x=>x.c > t[i].h) ||
            t.slice(j,n).some(x=>x.c > level)) continue;
        const confirmed = n>j && breakout(today,t[n-1],level);
        if (closed && !confirmed && today.c > level) continue;
        return {...start,...setup,stage:confirmed?2:1,second:b,age:n-j,level,
          testVolume:b.v/avg(t.slice(j-5,j),x=>x.v), multiple:today.v/t[n-1].v};
      }
      if (!candidate && !t.slice(i+1).some(x=>x.c > t[i].h)) {
        const setup = wash(t,i,n);
        if (setup) candidate={...start,...setup,stage:0,level:t[i].h};
      }
    }
    return candidate || {reason:found ? '有首次试盘，后续结构暂未满足或已失效' : '近 40 日无符合低位、长上影和 MA120 条件的首次试盘'};
  }

  // Existing intraday provider returns [price in cents, volume in lots].
  function minuteSignal(points, clock, open) {
    const [hour,min]=clock.split(':').map(Number);
    const clockMin=hour*60+min;
    const elapsed = Math.max(0,Math.min(120,clockMin-570)) + Math.max(0,Math.min(120,clockMin-780));
    if (!elapsed || !points.length || !(points[0][1]>0) || points.length<elapsed) return null;
    let peak=0;
    for (let i=1;i<elapsed;i++) if (points[i][1]>points[peak][1]) peak=i;
    const at = peak+1+(peak<120 ? 570 : 660);
    return {time:String(Math.floor(at/60)).padStart(2,'0')+':'+String(at%60).padStart(2,'0'),
      ratio:points[peak][1]/points[0][1], above:points[peak][0]/100>open};
  }
  return {labels,analyze,minuteSignal};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = probeRules;
