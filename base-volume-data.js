'use strict';

function createBaseVolumeData(sources,status,screen=null) {
  const {publicTencentHistory,publicSinaHistory,readSinaFunds}=sources;
  const providers={...sources,
    async readSinaFunds(...args) {
      try {return await readSinaFunds(...args);}
      catch {return readSinaFunds(...args);}
    },
    async publicTencentHistory(symbol,limit,adjusted,signal) {
      try {return await publicTencentHistory(symbol,limit,false,signal);}
      catch (e) {
        signal.throwIfAborted();
        const rows=await publicSinaHistory(symbol,limit,signal);
        return {rows:rows.map(b=>[b.day,b.open,b.close,b.high,b.low,b.volume])};
      }
    }
  };
  const data=createPatternData(providers,status);
  const {parallel,calendar,universe,ticker,quotes,quoteBar,time}=data;
  const histories=new Map(), morning=new Map();
  let session;
  function parse(rows,date) {
    const bars=rows.filter(b=>b.d<date && b.v>0);
    if (!bars.length || bars.some((b,i)=>!patternRules.valid(b) || (i && b.d<=bars[i-1].d))) {
      throw new Error('日线无效');
    }
    return bars;
  }

  async function history(q,cal,signal) {
    if (histories.has(q.symbol)) return;
    async function sina() {
      const rows=await publicSinaHistory(q.symbol,36,signal);
      return rows.map(b=>({d:b.day,o:+b.open,c:+b.close,h:+b.high,l:+b.low,v:+b.volume/100}));
    }
    async function tencent() {
      const {rows}=await publicTencentHistory(q.symbol,36,false,signal);
      return rows.map(([d,o,c,h,l,v,event])=>({d,o:+o,c:+c,h:+h,l:+l,v:+v/q.divisor,
        event:event?.cqr===d?event:null}));
    }
    async function load(provider) {
      const bars=parse(await provider(),cal.date);
      if (bars.at(-1).d!==cal.prior.at(-1) || Math.abs(bars.at(-1).c-q.previous)>.005) throw new Error('昨收异常');
      return bars;
    }
    // Tencent includes ex-date metadata. Keep Sina first for the base-volume screen.
    let bars;
    try {bars=await load(screen?tencent:sina);}
    catch {
      signal.throwIfAborted();
      bars=await load(screen?sina:tencent);
    }
    signal.throwIfAborted();
    histories.set(q.symbol,bars);
  }

  function evaluate(snapshot,options={}) {
    const dates=snapshot.watch?snapshot.indexBars.map(b=>b.d).slice(-15):null;
    if (dates && !snapshot.closed) dates.pop();
    const rows=[], misses=[];
    let failed=0, short=0;
    for (const q of snapshot.ready) {
      const past=histories.get(q.symbol);
      let reason;
      if (!past || Math.abs(past.at(-1).c-q.previous)>.005) {
        failed++;
        reason='日线缺失或与昨收不一致';
      } else if (past.length<(screen?20:options.min+2)) {
        short++;
        reason=screen?'不足 20 个历史交易日':'历史不足';
      } else {
        const bars=[...past,quoteBar(q)];
        if (snapshot.watch) {
          const last=bars.at(-1);
          last.reference=q.previous;
          const h=screen.quiet(q.symbol.slice(2),snapshot.closed?bars:past,dates,options.tracking);
          if (h.incomplete) failed++;
          if (h.short) short++;
          if (!h.reason) rows.push({q,h});
          else reason=h.reason;
        } else if (screen) {
          const h=screen.analyze(q.symbol.slice(2),bars,snapshot.prior,snapshot.tail);
          if (!h.reason) rows.push({q,bars,h});
          else reason=h.reason;
        } else {
          const h=baseVolumeRules.analyze(q.symbol.slice(2),bars,{...options,closed:snapshot.closed});
          if (!h.reason) {
            const am=time(q)<='11:30:00'?q.volume:morning.get(q.symbol);
            rows.push({q,bars,h,am,flags:baseVolumeRules.flags(h,snapshot.market,am)});
          } else reason=h.reason;
        }
      }
      if (reason && snapshot.custom) misses.push({q,reason});
    }
    rows.sort((a,b)=>(snapshot.watch?b.h.days-a.h.days:b.h.ratio-a.h.ratio) ||
      a.q.symbol.localeCompare(b.q.symbol));
    return {rows,misses,failed,short};
  }
  async function checkMorning(snapshot,signal) {
    // This only enriches matches. A missing minute series never changes the base rule.
    const {rows}=evaluate(snapshot,{min:3,max:20,support:'close'});
    const candidates=rows.filter(({q,h})=>h.stage===3 && time(q)>'11:30:00' && !morning.has(q.symbol));
    await parallel(candidates,3,signal,async ({q})=>{
      try {
        const points=await sources.intraday(q.symbol,snapshot.date);
        signal.throwIfAborted();
        const volume=baseVolumeRules.morningLots(points,q.volume);
        if (volume!=null) morning.set(q.symbol,volume);
      } catch {signal.throwIfAborted();}
    },'复核上午成交量');
  }

  async function scan(codes,signal,update,tail=true,watch=false) {
    let cal=await calendar(signal);
    signal.throwIfAborted();
    if (cal.date!==session) {
      session=cal.date;
      histories.clear();
      morning.clear();
    }
    const directory=codes.length?codes.map(ticker):await universe(cal.date,signal);
    const symbols=screen?directory.filter(screen.accepts):directory;
    signal.throwIfAborted();
    const start=Date.now();
    async function snapshot() {
      const {usable:raw,counts}=await quotes(symbols,cal,signal);
      const normalized=raw.map(q=>{
        const divisor=baseVolumeRules.quoteDivisor(q);
        return {...q,divisor,volume:q.volume/divisor};
      });
      signal.throwIfAborted();
      // Screen cheap quote criteria first. Custom lookups retain individual rejection reasons.
      const usable=screen && !watch && !codes.length
        ?normalized.filter(q=>screen.eligible(q,quoteBar(q),tail)):normalized;
      return {...cal,tail,watch,filtered:normalized.length-usable.length,total:symbols.length,custom:!!codes.length,market:baseVolumeRules.market(cal.indexBars),
        usable,counts,ready:[],done:false};
    }
    let s=await snapshot(), streak=0;
    let progressive=s.usable.some(q=>!histories.has(q.symbol));
    if (progressive) update(s);
    async function process(q) {
      try {await history(q,cal,signal);streak=0;}
      catch {signal.throwIfAborted();streak++;}
      signal.throwIfAborted();
      s.ready.push(q);
      if (progressive && s.ready.length%100===0) update(s);
      if (streak>=30) throw new Error('连续 30 只日线缺失，已暂停，请稍后重试');
    }
    await parallel(s.usable,7,signal,process,watch?'核对 .22 及后续日线':'核对涨停与成交量');
    const retry=s.ready.filter(q=>!histories.has(q.symbol));
    if (retry.length && retry.length<=30) await parallel(retry,3,signal,async q=>{
      try {await history(q,cal,signal);} catch {signal.throwIfAborted();}
    },'重试缺失日线');
    if (!cal.closed && Date.now()-start>25000) {
      cal=await calendar(signal);
      signal.throwIfAborted();
      if (cal.date!==session) throw new Error('交易日切换，请重新扫描');
      progressive=false;
      s=await snapshot();
      await parallel(s.usable,4,signal,process,'更新行情');
    }
    update(s);
    if (!screen) await checkMorning(s,signal);
    signal.throwIfAborted();
    s.done=true;
    update(s);
    return s;
  }
  return {scan,evaluate,time};
}
