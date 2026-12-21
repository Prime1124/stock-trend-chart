'use strict';

function createFlowData(sources,status) {
  let failures=0,resumeAt=0;
  const providers={...sources,
    async readSinaFunds(...args) {
      try {return await sources.readSinaFunds(...args);}
      catch {return sources.readSinaFunds(...args);}
    },
    async publicTencentHistory(symbol,n,adjusted,signal) {
      if (adjusted && Date.now()<resumeAt) throw new Error('前复权服务暂不可用');
      try {
        const result=await sources.publicTencentHistory(symbol,n,adjusted,signal);
        if (adjusted) failures=0;
        return result;
      }
      catch (error) {
        signal.throwIfAborted();
        if (adjusted && ++failures>=5) resumeAt=Date.now()+120000;
        if (symbol!=='1.000001') throw error;
        const rows=await sources.publicSinaHistory(symbol,n,signal);
        return {rows:rows.map(b=>[b.day,b.open,b.close,b.high,b.low,b.volume])};
      }
    }
  };
  const {parallel,histories,universe,quotes,calendar,readHistory,quoteBar,time,ticker}=
    createPatternData(providers,status,100);
  const minuteCache=new Map();
  let session;
  async function scan(codes,params,signal,update) {
    let cal=await calendar(signal);
    signal.throwIfAborted();
    if(session!==cal.date) {
      histories.clear();
      minuteCache.clear();
      session=cal.date;
    }
    const symbols=codes.length?codes.map(ticker):(await universe(cal.date,signal)).filter(s=>/^[01]\.[036]/.test(s));
    const start=Date.now();
    async function snapshot() {
      const {usable,counts}=await quotes(symbols,cal,signal);
      signal.throwIfAborted();
      return {...cal,usable,counts,total:symbols.length,custom:!!codes.length,rows:[],misses:[],pending:[],
        checked:0,failed:0,short:0,fallback:0,done:false};
    }
    let snap=await snapshot(),streak=0;
    async function prepare(q) {
      try {
        const old=histories.get(q.symbol);
        if(old && Math.abs(old.bars.at(-1).c-q.previous)>.011) histories.delete(q.symbol);
        await readHistory(q,cal,signal);
        streak=0;
      } catch {
        signal.throwIfAborted();
        if(++streak>=30) throw new Error('日线接口连续失败，请稍后重试');
      }
    }
    function inspect(q) {
      const item=histories.get(q.symbol);
      const miss=reason=>{if(snap.custom) snap.misses.push({q,reason,fallback:item?.fallback});};
      if (!item) {snap.failed++;miss('缺少与昨收一致的日线');return;}
      const {bars:past,fallback}=item;
      if (fallback) snap.fallback++;
      const today=quoteBar(q);
      // Tencent history and quote use the same unit. Sina fallback has already converted shares to lots.
      if (fallback) today.v/=baseVolumeRules.quoteDivisor(q);
      const bars=[...past,today];
      const span=Math.min(past.length,2*params.days+2);
      const calendar=cal.indexBars.slice(-span-1,-1);
      if (calendar.length!==span || calendar.some((b,i)=>b.d!==past.at(i-span).d)) {
        snap.failed++;miss('近期停牌或交易日不连续');return;
      }
      const result=flowRules.analyze(bars,params);
      if (result.short) snap.short++;
      else snap.checked++;
      const row={q,bars,fallback,...result};
      if(row.hits.length) snap.rows.push(row);
      if(row.candidate) snap.pending.push(row);
      else if(!row.hits.length) miss(row.reason);
    }
    const progressive=snap.usable.some(q=>!histories.has(q.symbol));
    if (progressive) update(snap);
    let finished=0;
    await parallel(snap.usable,7,signal,async q=>{
      await prepare(q);
      signal.throwIfAborted();
      if (progressive) {
        inspect(q);
        if(++finished%150===0) update(snap);
      }
    },'核对日线');
    const retry=snap.usable.filter(q=>!histories.has(q.symbol));
    if (retry.length && retry.length<=40) await parallel(retry,3,signal,prepare,'重试缺失日线');
    if (!cal.closed && Date.now()-start>25000) {
      cal=await calendar(signal);
      signal.throwIfAborted();
      if(cal.date!==session) throw new Error('交易日切换，请重新扫描');
      snap=await snapshot();
      await parallel(snap.usable.filter(q=>!histories.has(q.symbol)),4,signal,prepare,'刷新行情');
    } else {
      snap.rows=[];snap.pending=[];snap.misses=[];
      snap.checked=snap.failed=snap.fallback=snap.short=0;
    }
    for(const q of snap.usable) inspect(q);
    if(snap.pending.length) update(snap);
    const unresolved=[];
    await parallel(snap.pending,3,signal,async row=>{
      const {q,candidate}=row;
      let points=minuteCache.get(q.symbol);
      if (!points) {
        try {points=await sources.intraday(q.symbol,cal.date);}
        catch {signal.throwIfAborted();}
        signal.throwIfAborted();
        if(cal.closed && points?.length===240) minuteCache.set(q.symbol,points);
      }
      const [hour,minute]=time(q).split(':').map(Number);
      const expected=cal.closed?240:Math.max(0,Math.min(hour<13?120:240,hour*60+minute-(hour<13?570:660)));
      if (!points?.length || points.length<expected || expected<1) {
        unresolved.push(row);
        return;
      }
      const bounce=flowRules.rebound(points.slice(0,expected),q.previous,params);
      if(bounce) {
        if(!row.hits.length) snap.rows.push(row);
        row.hits.push({...candidate,bounce});
      } else if(!row.hits.length && snap.custom) snap.misses.push({q,fallback:row.fallback,reason:'双试盘后，今日分时尚未满足下杀回收条件'});
    },'复核 M3 分时');
    signal.throwIfAborted();
    snap.pending=unresolved;
    snap.done=true;
    update(snap);
    return snap;
  }
  return {scan,time};
}
