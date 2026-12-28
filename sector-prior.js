'use strict';

// Rebuild daily base scores and optionally the previous session’s full ranking.
// The inputs are historical bars and date-specific limit pools, never today's
// sector change, today's leader, or the current day's position in the ranking.
const sectorPrior=(()=>{
  let serial=0;
  function daily(codes,start,end,signal) {
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const callback='__rxPrices'+(++serial);
      const script=document.createElement('script');
      const timer=setTimeout(()=>finish(null),9000);
      function finish(data) {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        delete window[callback];
        script.remove();
        if (signal.aborted) reject(signal.reason);
        else resolve(Array.isArray(data)?data:[]);
      }
      const abort=()=>finish(null);
      signal.addEventListener('abort',abort,{once:true});
      window[callback]=finish;
      script.onerror=()=>finish(null);
      script.onload=()=>{if(window[callback])finish(null);};
      script.charset='gbk';
      script.src='https://q.stock.sohu.com/hisHq?code='+codes.map(c=>'cn_'+c).join(',')+
        '&start='+start.replaceAll('-','')+'&end='+end.replaceAll('-','')+'&order=A&callback='+callback+'&rt=jsonp';
      document.head.append(script);
    });
  }
  function parse(item,start,end) {
    if (item?.status!==0 || !Array.isArray(item.hq) || !item.hq.length) return null;
    const bars=[];
    for (const r of item.hq) {
      if (!Array.isArray(r) || !/^\d{4}-\d\d-\d\d$/.test(r[0]) || r[0]<start || r[0]>end) return null;
      if (+r[7]===0 && +r[8]===0) continue;
      const bar={date:r[0],price:+r[2],change:Number(String(r[4]).replace(/%$/,'')),vol:+r[7],amount:+r[8]*10000};
      if (!Object.values(bar).slice(1).every(Number.isFinite) || bar.price<=0 || !r[4] || bar.vol<=0 || bar.amount<=0) return null;
      bars.push(bar);
    }
    bars.sort((a,b)=>a.date.localeCompare(b.date));
    return bars.length && bars.every((b,i)=>!i || b.date>bars[i-1].date)?bars:null;
  }
  // Historical qdate is a watermark. Check actual closing prices for this
  // session independently, so an endpoint returning today's pool cannot pass.
  function matches(pool,date,series) {
    const pairs=pool.map(q=>[q,series.get(q.c)?.find(b=>b.date===date)]).filter(([,b])=>b);
    return !pool.length || (pairs.length>0 && pairs.filter(([q,b])=>
      Math.abs(b.price-q.p/1000)<.005).length>=pairs.length*.9);
  }
  function reconstruct(row,date,pools,series,rank,strength,prior=[]) {
    if (!pools?.up || !pools.failed || date>=row.date || row.board.feed!=='sw-a') return null;
    const past=[];
    for (const stock of row.members) {
      const bars=series.get(stock.code);
      if (!bars) return null;
      const bar=bars.find(b=>b.date===date);
      const limit=[...pools.up,...pools.failed].find(q=>q.c===stock.code);
      if (limit && (!bar || !(Math.abs(bar.price-limit.p/1000)<.005))) return null;
      if (!bar) {
        // A suspended constituent can be absent. A missing limit event cannot.
        continue;
      }
      if (!(stock.price>0 && stock.floatCap>0)) return null;
      // Reprice the current float at the historical close (an approximation).
      past.push({...stock,...bar,floatCap:stock.floatCap/stock.price*bar.price,time:'15:00:00'});
    }
    const then=rank(row.board,past,date,pools);
    if (!then.core) return null;
    const volume=series.get(then.core.code).map(b=>[b.date,null,null,null,null,b.vol]);
    const ratio=strength.volume(volume,date);
    if (!ratio) return null;
    then.members=past;
    then.strength=strength.evaluate(then,ratio,prior);
    return then;
  }
  function rebuild(...args) {
    const score=reconstruct(...args)?.strength;
    return score?.available===90?score.base:null;
  }
  async function fill({rows,calendar,poolsFor,signal,note,scores,rank,strength,previous,capture,load=daily}) {
    signal.throwIfAborted();
    // S7 needs T’s full composite, including the two base values before T.
    const dates=calendar.slice(previous?-4:-3,-1);
    const end=dates.at(-1);
    const missing=dates.map(date=>rows.filter(r=>(previous && date===end) || !scores.point(r,date)));
    if (!missing.some(group=>group.length)) return '';
    note('正在核对前 '+dates.length+' 个交易日的涨停池和炸板池…');
    const pools=await Promise.all(dates.map((d,i)=>missing[i].length?poolsFor(d):null));
    signal.throwIfAborted();
    const usable=pools.map(p=>!!(p?.up && p?.failed));
    const unavailable=dates.filter((_,i)=>missing[i].length && !usable[i]);
    const codes=new Set();
    missing.forEach((group,i)=>{
      if (usable[i]) for (const row of group) for (const q of row.members) {
        if (/^[036]\d{5}$/.test(q.code)) codes.add(q.code);
      }
    });
    for (const poolsOnDay of pools) if (poolsOnDay?.up && poolsOnDay.failed) {
      for (const pool of [poolsOnDay.up,poolsOnDay.failed]) {
        for (const q of pool) if (/^[036]\d{5}$/.test(q.c)) codes.add(q.c);
      }
    }
    // A first listing or a long suspension can make the provider reject a
    // whole request. Query those names separately over a wider window. Keep
    // only sessions before the signal, even when the listing is confirmed on it.
    const special=new Set();
    for (const row of rows) for (const q of row.members) {
      if (codes.has(q.code) && ((q.date && q.date!==row.date) ||
          ('amount' in q && !(q.amount>0)) || /^N/.test(q.name))) special.add(q.code);
    }
    const wideEnd=calendar.at(-1);
    const wideStart=new Date(Date.parse(wideEnd)-100*86400000).toISOString().slice(0,10);
    const series=new Map();
    const start=calendar.at(capture?-20:-14) || calendar[0];
    // Pace the bulk endpoint and retry only missing symbols. Parallel bursts
    // can return HTML instead of quotes, even for valid stock codes.
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const deadline=Date.now()+100000;
    let empty=0;
    for (const [size,delay] of [[175,0],[55,2000],[15,2500],[4,3000],[1,3000]]) {
      if (series.size===codes.size) break;
      const pending=[...codes].filter(code=>!series.has(code) && !special.has(code)).sort();
      const isolated=[...special].filter(code=>!series.has(code));
      if (Date.now()>deadline || empty>=6) break;
      if (delay) {
        note('正在重试缺失的历史行情 · '+(pending.length+isolated.length)+' 只',series.size,codes.size);
        await pause(delay);
      }
      while ((pending.length || isolated.length) && Date.now()<deadline && empty<6) {
        signal.throwIfAborted();
        const wide=isolated.length>0;
        const batch=wide?isolated.splice(0,Math.min(size,delay?1:25)):pending.splice(0,size);
        const from=wide?wideStart:start,to=wide?wideEnd:end,started=Date.now();
        const payload=await load(batch,from,to,signal);
        signal.throwIfAborted();
        for (const item of payload) {
          const code=String(item?.code).replace(/^cn_/,'');
          if (!batch.includes(code)) continue;
          const bars=parse(item,from,to);
          if (bars) series.set(code,bars.filter(b=>b.date<=end));
        }
        note('自动补算 '+dates.join('、')+' 行业评分 · 已取 '+series.size+' / '+codes.size+' 只成分股日线',series.size,codes.size);
        empty=payload.length?0:empty+1;
        const wait=(payload.length?1020:2350)-(Date.now()-started);
        if (wait>0 && (pending.length || isolated.length)) await pause(wait);
      }
    }
    signal.throwIfAborted();
    for (const [i,date] of dates.entries()) if (usable[i]) {
      if (![pools[i].up,pools[i].failed].every(pool=>matches(pool,date,series))) {
        unavailable.push(date);
        continue;
      }
      for (const row of missing[i]) {
        const prior=previous && date===end ? dates.slice(0,-1).map(d=>scores.point(row,d)||{value:null}) : [];
        const then=reconstruct(row,date,pools[i],series,rank,strength,prior);
        const score=then?.strength;
        if (score?.available===90 || score?.available===100) scores.remember(row,date,score.base);
        if (previous && date===end && score?.available===100) previous.push(then);
      }
    }
    if (capture) capture.series=series;
    scores.save();
    return [unavailable.length?unavailable.join('、')+' 股池不全':'',
      codes.size>series.size?'缺少 '+(codes.size-series.size)+' 只成分股历史行情':''].filter(Boolean).join(' · ');
  }
  return {parse,rebuild,reconstruct,fill,matches};
})();
if (typeof module!=='undefined') module.exports=sectorPrior;
