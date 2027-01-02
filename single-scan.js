'use strict';

function createSingleScan(sources,progress) {
  const data=createPatternData(sources,progress);
  let session;
  const cache=new Map();
  function barsOf(rows,q,cal) {
    const bars=rows.filter(r=>r[0]<cal.date && +r[5]>0)
      .map(([d,o,c,h,l,v])=>({d,o:+o,c:+c,h:+h,l:+l,v:+v}));
    const last=bars.at(-1);
    if(!last || bars.some((b,i)=>!patternRules.valid(b) || (i && bars[i-1].d>=b.d)) ||
       Math.abs(last.c-q.previous)>.015) throw Error('前复权行情与昨收不符');
    bars.push({...data.quoteBar(q),turn:q.turnover});
    return bars;
  }
  async function read(q,cal,signal) {
    const code=q.symbol.slice(2);
    const n=singleRules.main(code)?320:90;
    try {
      return barsOf((await sources.publicTencentHistory(q.symbol,n,true,signal)).rows,q,cal);
    } catch(error) {
      signal.throwIfAborted();
      // Never splice unadjusted stock history into an adjusted series.
      const raw=await east(q,n,signal);
      return barsOf(raw,q,cal);
    }
  }
  async function east(q,n,signal) {
    const url=new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get');
    url.search=new URLSearchParams({secid:q.symbol,fields1:'f1,f2,f3,f4,f5,f6',
      fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',klt:101,fqt:1,end:20500101,lmt:n});
    const res=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])});
    if(!res.ok) throw Error('日线未返回');
    const body=(await res.json()).data;
    if(!body?.klines?.length || body.code!==q.symbol.slice(2)) throw Error('日线缺失');
    return body.klines.map(s=>s.split(','));
  }
  async function enrich(q,bars,days,signal) {
    const amount=new Map(),turn=new Map();
    try {
      for(const r of await east(q,100,signal)) {
        if(+r[6]>0) amount.set(r[0],+r[6]);
        if(r[10] && +r[10]>=0) turn.set(r[0],+r[10]);
      }
    } catch(error) { signal.throwIfAborted(); }
    const today=bars.at(-1);
    if(q.amount>0) amount.set(today.d,q.amount);
    if(q.turnover>=0) turn.set(today.d,q.turnover);
    const byDate=new Map(bars.map((b,i)=>[b.d,i]));
    for(const r of days) {
      const i=byDate.get(r.date);
      const window=bars.slice(i-19,i+1);
      r.estimated=window.some(t=>!amount.has(t.d)) || !turn.has(r.date);
      // Estimates are flagged in the UI and never used by the frozen research replay.
      r.adv=window.reduce((s,t)=>s+(amount.get(t.d)??t.v*t.c*100),0)/20;
      r.turn=turn.get(r.date)??(q.turnover*bars[i].v/today.v);
    }
  }

  async function scan(archive,signal) {
    progress('核对上证指数收盘时间…');
    const cal=await data.calendar(signal);
    if(!cal.closed) throw Error(cal.date+' 尚未收盘，请在沪深收盘行情确认后再扫描。');
    if(cal.indexBars.length<65 || !cal.indexBars.every((b,i,a)=>b.c>0 && (!i || b.d>a[i-1].d)))
      throw Error('指数日线不完整，请稍后重试。');
    if(cal.date<=archive.industryDate) throw Error('行情源日期过早，无法使用当前行业表。');
    if(cal.date!==session) {cache.clear();session=cal.date;}
    const industry=new Map();
    for(const [id,group] of Object.entries(archive.groups)) for(const code of group.match(/.{6}/g)) industry.set(code,id);
    const start=cal.indexBars[0].d;
    const knownSeeds=new Set(archive.history.filter(t=>!t.restart && t.date>=start).map(t=>t.code));
    let fallback=false,directory;
    try {
      directory=await data.universe(cal.date,signal);
      if(directory.length<3000) throw Error('目录不完整');
    } catch(e) {
      signal.throwIfAborted();
      fallback=true;directory=[...industry.keys()].map(data.ticker);
    }
    const symbols=directory.filter(s=>singleRules.main(s.slice(2)) || industry.has(s.slice(2)));
    const {usable,counts}=await data.quotes(symbols,cal,signal);
    const universe=new Map();
    let fail=0,consecutive=0,unmapped=0,estimated=0;
    const load=async q=>{
      const code=q.symbol.slice(2);
      if(!industry.has(code)) unmapped++;
      let days=cache.get(code);
      if(!days) {
        try {
          const bars=await read(q,cal,signal);
          signal.throwIfAborted();
          days=singleRules.observe(bars,code,q.name,industry.get(code),start);
          if(singleRules.main(code) && (days.some(t=>t.technical || t.candidate) || days.at(-1)?.waiting || knownSeeds.has(code))) {
            await enrich(q,bars,days,signal);
          }
          // Custom filters also need turnover and positive turnover value for the
          // stocks that do not need the additional history request for V4.1.
          if(singleRules.main(code)) {
            const latest=bars.at(-1);
            const byDate=new Map(bars.map((b,i)=>[b.d,i]));
            for(const r of days) if(r.adv==null){
              const i=byDate.get(r.date);
              r.adv=bars.slice(i-19,i+1).reduce((sum,b)=>sum+b.v*b.c*100,0)/20;
              r.turn=Number.isFinite(q.turnover)?q.turnover*bars[i].v/latest.v:NaN;
              r.estimated=true;
            }
          }
          signal.throwIfAborted();
          cache.set(code,days);
        } catch(e) {
          signal.throwIfAborted();
          fail++;
          if(++consecutive>=25) throw Error('连续 25 只股票日线不可用，已暂停。稍后可复用已完成的扫描。');
          return;
        }
      }
      consecutive=0;
      if(days.some(t=>t.estimated && (t.technical || t.date===cal.date))) estimated++;
      universe.set(code,days);
    };
    await data.parallel(usable,6,signal,load,'读取复权日线');
    signal.throwIfAborted();
    if(universe.size<usable.length*.90 || universe.size<3000)
      throw Error('有效日线覆盖不足，无法可靠比较行业排名。请稍后重试。');
    progress('计算市场广度、行业分位和首选…');
    const result=singleRules.evaluate(universe,cal.indexBars,archive);
    if(!result.groups || !result.board) throw Error('市场或行业数据不足。');
    return {...result,counts,unmapped,estimated,fallback,fail,total:symbols.length,read:universe.size};
  }
  return scan;
}
