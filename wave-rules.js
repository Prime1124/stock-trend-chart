'use strict';

// Daily bars in ascending order, all prices on the same adjustment basis.
const waveRules = (() => {
  const ratios = [23.6,30,38.2,50,61.8,70,78.6];
  const eps = 1e-9;
  const target = (bar,ratio) => Math.floor((bar.c-(bar.c-bar.o)*ratio/100)*100+eps)/100;

  // Use a small margin for source rounding (shares vs lots). Full check still requires 2x.
  function mayLaunch(recent,volume) {
    const v=[...recent,volume];
    if (v.length!==9 || v.some(n=>!Number.isFinite(n) || n<=0)) return true;
    for (let i=5;i<9;i++) {
      const sum=v.slice(i-5,i).reduce((a,b)=>a+b,0);
      if (v[i]+2>=1.98*sum/5) return true;
    }
    return false;
  }

  function market(index) {
    if (index.length<45 || index.some((b,i)=>!Number.isFinite(b.c) || b.c<=0 ||
      !/^\d{4}-\d\d-\d\d$/.test(b.d) || (i && index[i-1].d>=b.d))) {
      throw new Error('上证指数日线不足或日期异常');
    }
    const sessions=new Map();
    let sum=0, prev;
    index.forEach(({d,c},i)=>{
      sum+=c;
      if (i>=20) sum-=index[i-20].c;
      const ma=sum/20;
      if (i>=20) sessions.set(d,{d,c,ma,prev,pass:c>ma+eps && ma>prev+eps,
        prior:index[i-1].d,age:index.length-1-i});
      prev=ma;
    });
    return sessions;
  }

  function crosses(bars) {
    let fast=bars[0].c, slow=fast, dif=0, dea=0, last=-1;
    return bars.map(({c},i)=>{
      const below=dif<=dea;
      fast+=(c-fast)*2/13;
      slow+=(c-slow)*2/27;
      dif=fast-slow;
      dea+=(dif-dea)*.2;
      if (below && dif>dea) last=i;
      return last;
    });
  }

  function mean(bars,start,end) {
    let sum=0;
    for (let i=start;i<=end;i++) sum+=bars[i].v;
    return sum/(end-start+1);
  }

  function reversal(x,y,afterLow) {
    const hammer=x.h>x.l+eps && Math.min(x.c,x.o)-x.l+eps>=2*Math.abs(x.c-x.o) &&
      x.c>=x.l+(x.h-x.l)*2/3-eps;
    const engulf=y.c<y.o-eps && x.c>x.o+eps && x.o<=y.c+eps && x.c>=y.o-eps;
    const held=afterLow && x.l>y.l+eps && x.c>y.c+eps && x.c>x.o+eps;
    return hammer || engulf || held;
  }

  // Only data through i may contribute to a launch. Keep the latest tied peak.
  function detect(bars,i,session,cross) {
    if (!session?.pass) return '启动日上证指数未同时站上 MA20 且均线向上';
    if (i<125 || bars[i-1].d!==session.prior) return '历史不足或启动日前一交易日缺失';
    const t=bars[i];
    if (t.c<=t.o+eps || t.c<=bars[i-1].c+eps) return '未收阳并高于昨收';
    const multiple=t.v/mean(bars,i-5,i-1);
    if (multiple+eps<2) return '成交量不足前 5 日均量的 2 倍';
    const position=(t.c-t.l)/(t.h-t.l);
    if (position+eps<.9) return '收盘位置未进入全天振幅顶部 10%';
    let b=i-1;
    for (let j=i-2;j>=i-20;j--) if (bars[j].h>bars[b].h+eps) b=j;
    if (i-b<4) return '前高后调整不足 3 根日线';
    let a=b-1;
    for (let j=b-2;j>=b-60;j--) if (bars[j].l<bars[a].l-eps) a=j;
    const top=bars[b].h, low=bars[a].l;
    if (b-a<5 || b-a>30 || top+eps<1.15*low) return '第 1 浪时长或涨幅不符';
    for (let j=a;j<b;j++) if (bars[j].h>=top-eps) return '第 1 浪高点不成立';
    const volume=mean(bars,a+1,b), shrink=mean(bars,b+1,i-1)/volume;
    if (volume/mean(bars,a-19,a)+eps<1.3 || shrink>.8+eps) return '第 1 浪放量或第 2 浪缩量不符';
    let c=b+1, slope=-Infinity;
    for (let j=b+1;j<i;j++) {
      if (bars[j].l<bars[c].l-eps) c=j;
      slope=Math.max(slope,(bars[j].h-top)/(j-b));
    }
    const depth=(top-bars[c].l)/(top-low);
    if (depth<.5-eps || depth>.618+eps || t.l<bars[c].l-eps) return '第 2 浪回撤不在 50%～61.8% 或再创新低';
    const pressure=top+slope*(i-b);
    if (slope>=-eps || t.c<=pressure+eps) return '尚未突破第 2 浪下降趋势线';
    let k=c;
    while (k<i && !reversal(bars[k],bars[k-1],k>c)) k++;
    if (k===i) return '启动前未出现止跌形态';
    if (cross<c) return '第 2 浪低点以来没有 MACD 金叉';
    return {a,b,c,i,k,cross,session,t,depth,pressure,multiple,position,shrink};
  }

  function analyze(bars,sessions) {
    if (bars.length<126) return {hits:[],reason:'不足 126 根有效日线'};
    const last=bars.length-1, seen=new Set(), hits=[], cross=crosses(bars);
    let reason='';
    // A prior launch on the same wave can predate the visible four sessions.
    for (let i=Math.max(125,last-23);i<=last;i++) {
      const session=sessions.get(bars[i].d);
      const hit=detect(bars,i,session,cross[i]);
      if (typeof hit==='string') {
        if (i===last) reason=hit;
        continue;
      }
      if (seen.has(hit.b)) {
        if (i===last) reason='同一第 1 浪高点已记录首次信号';
        continue;
      }
      seen.add(hit.b);
      if (session.age<=3) hits.push(hit);
    }
    return {hits,reason};
  }

  function follow(bars,hit,sessions,ratio,wait,closed) {
    const price=target(hit.t,ratio);
    const {age}=hit.session;
    const state={price,age};
    if (!age) return {...state,stage:closed?'启动确认':'盘中试算'};
    for (let i=hit.i+1;i<bars.length;i++) {
      const bar=bars[i], session=sessions.get(bar.d);
      if (!session) throw new Error('个股交易日与上证指数不一致');
      const elapsed=age-session.age;
      if (elapsed>wait) break;
      // Touching a limit is insufficient. A gap through it gets the lower open.
      if (bar.l<price-eps) return {...state,stage:'已回踩',first:bar,elapsed,fill:Math.min(bar.o,price)};
      if (Math.abs(bar.l-price)<eps) state.touch=true;
    }
    return {...state,stage:age>wait || (age===wait && closed)?'已到期':'等待中'};
  }
  return {ratios,target,market,analyze,follow,mayLaunch};
})();
if (typeof module!=='undefined') module.exports=waveRules;
