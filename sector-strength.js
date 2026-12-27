'use strict';

const sectorStrength = (() => {
  const clamp=(n,max=1)=>Math.max(0,Math.min(max,n));
  const mean=a=>a.reduce((sum,n)=>sum+n,0)/a.length;
  const round=n=>Math.round(n*10)/10;
  const percent=n=>(n>0?'+':'')+n.toFixed(2)+'%';
  const dayKey=r=>JSON.stringify([r.board.feed,!!r.board.matched,r.board.id,r.board.name]);
  const validDay=d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d);

  // Match the exact session, never use a later volume in the rolling mean.
  function volume(rows,date) {
    const i=rows.findIndex(r=>r[0]===date);
    if (i<5) return null;
    const sample=rows.slice(i-5,i+1);
    if (sample.some((r,j)=>!validDay(r[0]) || !(+r[5]>0) || !Number.isFinite(+r[5]) ||
        (j && r[0]<=sample[j-1][0]))) return null;
    return +rows[i][5]/mean(sample.slice(0,5).map(r=>+r[5]));
  }

  function signals(r,vol) {
    const n=r.up.length, f=r.failed?.length;
    const levels=new Set(r.up.map(q=>Number(q.lbc)));
    const h=[...levels].every(x=>Number.isInteger(x) && x>0) ? Math.max(0,...levels) : null;
    const limitShare=n/r.count, first=r.up.filter(q=>+q.lbc===1).length;
    const bad=f==null || !n && !f ? null : f/(n+f);
    const core=Number.isFinite(r.core?.change)?r.core.change:null;
    const ratio=Number.isFinite(vol) && vol>0?vol:null;
    const parts=[];
    function add(label,weight,value,text,capacity=weight) {
      parts.push({label,weight,points:value==null?null:round(clamp(value,capacity)),text,
        available:value==null?0:capacity});
    }
    add('涨停广度',20,clamp(n*2,10)+clamp(limitShare*200,10),
      n+' / '+r.count+' 只 · 占 '+(limitShare*100).toFixed(1)+'%');
    add('龙头高度',15,h==null?null:3*h,h==null?'缺少连板高度':h?'最高 '+h+' 板':'暂无涨停');
    // Rising volume only confirms strength when the core is rising as well.
    const pricePoints=clamp(6+2*core,12);
    const volPoints=ratio==null?0:8*clamp((ratio-.6)/.9)*clamp(core/2);
    add('中军量价',20,core==null?null:pricePoints+volPoints,
      core==null?'无有效中军':percent(core)+(ratio==null?' · 缺量能 8 分':' · 量为前五日均量 '+ratio.toFixed(2)+' 倍'),
      ratio==null?12:20);
    add('梯队完整度',15,h==null?null:h?15*clamp(levels.size/4)*levels.size/h:0,
      h==null?'高度未知':h?levels.size+' / '+h+' 层 · 首板 '+first+' 家':'暂无连板梯队');
    add('板块涨幅',10,2*(r.change+2),'等权 '+percent(r.change));
    add('封板稳定性',10,f==null?null:bad==null?0:10*(1-bad),
      f==null?'炸板池缺失':bad==null?'无触板股，计 0 分':'炸板 '+f+' 家 · 炸板率 '+(100*bad).toFixed(1)+'%');
    return {parts,h,core,n,first,bad};
  }

  function phase(s,prior) {
    const {base,n,h,first,bad,core,change}=s;
    const weak=bad>=.5 || core<0 || change<0;
    const broad=n>=3 && change>0 && core>0;
    const strong=broad && base>=65 && h>=2 && bad!=null && bad<.4;
    const last=prior.at(-1);
    const peak=prior.length?Math.max(...prior):0;
    if (prior.length===2) {
      if (peak>=55 && base<=peak-20 && weak) return ['退潮期','相对前两日高点回落 '+(peak-base)+' 分，量价或封板转弱'];
      if (strong && base>=85 && h>=4 && first>=3 && last>=60)
        return ['高潮期','连板和首板同时活跃，注意过热风险'];
      if (strong && last>=55) return ['主升期','强势延续，中军和板块同步上涨'];
      if (base>=45 && base>=last+12 && broad && first>=2)
        return ['启动期','首板扩散，日内强度较昨日升 '+(base-last)+' 分'];
      if ((h>=3 && weak) || (peak>=50 && base<last-8))
        return ['分歧期','高标、板块或中军走势分化'];
      return [base>=55?'偏强震荡':base>=35?'震荡期':'偏弱整理','未达到启动、主升或退潮条件'];
    }
    if (h>=3 && weak) return ['高标分化','高连板与板块、中军或封板表现分化'];
    if (strong) return ['强势共振','龙头、中军与板块同步走强'];
    if (first>=2 && broad) return ['首板扩散','多只首板带动板块上涨'];
    return [base>=55?'单日偏强':base>=35?'单日震荡':'单日偏弱','仅判断单日状态，等待连续收盘记录'];
  }

  function evaluate(r,ratio,prior=[]) {
    if (r.error || !r.count) return null;
    if (r.board.feed==='em') return {reason:'仅有股池，缺少完整成分'};
    if (!Array.isArray(r.up)) return {reason:'缺少涨停池'};
    if (!Number.isFinite(r.change) || r.count<3) return {reason:'有效成分不足 3 只'};
    const s=signals(r,ratio);
    const {parts}=s;
    const sum=()=>round(parts.reduce((a,p)=>a+(p.points||0),0));
    const capacity=()=>parts.reduce((a,p)=>a+p.available,0);
    const base=Math.round(100*sum()/capacity());
    const recent=prior.slice(-2);
    // No interpolation over missing sessions. The tape stores daily values
    // excluding the history component to prevent recursive score inflation.
    const complete=recent.length===2 && recent.every(p=>Number.isFinite(p.value));
    const values=complete?recent.map(p=>p.value):[];
    const persistence=complete?round(values.reduce((a,v)=>a+5*clamp((v-30)/40),0)):null;
    parts.push({label:'连续强度',weight:10,points:persistence,available:complete?10:0,
      text:complete?'前两日强度 '+values.join(' → '):'前两交易日记录 '+recent.filter(p=>p.value!=null).length+' / 2'});
    if (s.core==null || s.h==null) return {reason:s.core==null?'缺少中军行情':'缺少有效连板高度',parts};
    const available=capacity(), raw=sum(), score=Math.round(100*raw/available);
    const [stage,why]=phase({...s,change:r.change,base},available===100?values:[]);
    return {score,raw,base,available,stage,why,parts,complete,prior,ratio,
      stars:1+[45,60,75,85].filter(t=>score>=t).length};
  }

  function history(days,date,tape) {
    if (!validDay(date)) return [];
    if (!days.includes(date)) return [];
    const sessions=[...new Set(days.filter(d=>validDay(d)&&d<date))].sort().slice(-4);
    return sessions.map(d=>({date:d,value:tape.find(p=>p.date===d)?.value??null}));
  }

  function create(load,clock,storage) {
    const key='leaders.daily.v1';
    const memo=new Map();
    let records=new Map();
    try {
      const rows=JSON.parse(storage().getItem(key)||'[]');
      for (const [id,series] of rows) if (typeof id==='string' && Array.isArray(series)) {
        records.set(id,series.filter(p=>validDay(p?.date)&&Number.isInteger(p.value)&&p.value>=0&&p.value<=100).slice(-5));
      }
    } catch {} // In-memory history still works in private browsing.
    async function bars(symbol,date,signal) {
      const id=symbol+'@'+date;
      const cached=memo.get(id);
      if (cached && Date.now()<cached.until && cached.afterClose===(clock().slice(11,16)>='15:00')) return cached.rows;
      const rows=await load(symbol,signal);
      signal.throwIfAborted();
      if (!rows?.length) return [];
      const now=clock();
      const frozen=rows.at(-1)?.[0]===date && (date<now.slice(0,10) || now.slice(11,16)>='15:05');
      memo.set(id,{rows,afterClose:now.slice(11,16)>='15:00',until:Date.now()+(frozen?1800000:60000)});
      if (memo.size>200) memo.delete(memo.keys().next().value);
      return rows;
    }
    function point(row,date) {
      return records.get(dayKey(row))?.find(p=>p.date===date);
    }
    function remember(row,date,value) {
      if (row.board.feed!=='sw-a' || !validDay(date) || date>=row.date || point(row,date) ||
          !Number.isInteger(value) || value<0 || value>100) return;
      const id=dayKey(row), tape=records.get(id)||[];
      records.delete(id);
      records.set(id,[...tape,{date,value,rebuilt:true}].sort((a,b)=>a.date.localeCompare(b.date)).slice(-5));
    }
    function save() {
      while(records.size>900)records.delete(records.keys().next().value);
      try { storage().setItem(key,JSON.stringify([...records])); } catch {}
    }
    async function enrich(items,signal,sessions) {
      const active=items.filter(r=>!r.cached && !r.error && r.count && r.board.feed!=='em' && r.up);
      const symbols=new Map();
      for (const r of active) {
        if (!sessions) symbols.set('1.000001',r.date);
        if (r.core) symbols.set((r.core.symbol.startsWith('sh')?'1.':'0.')+r.core.code,r.date);
      }
      const pending=[...symbols], series=new Map();
      const timed=AbortSignal.any([signal,AbortSignal.timeout(5500)]);
      async function worker() {
        while (pending.length && !timed.aborted) {
          const [symbol,date]=pending.shift();
          try { series.set(symbol,await bars(symbol,date,timed)); }
          catch { signal.throwIfAborted(); }
        }
      }
      await Promise.all(Array.from({length:Math.min(6,pending.length)},worker));
      signal.throwIfAborted();
      const calendar=sessions || (series.get('1.000001')||[]).filter(a=>+a[5]>0).map(a=>a[0]);
      const now=clock();
      for (const r of items) {
        if (r.error || r.cached) continue;
        const id=dayKey(r), tape=records.get(id)||[];
        const prior=history(calendar,r.date,tape);
        const core=r.core && (r.core.symbol.startsWith('sh')?'1.':'0.')+r.core.code;
        const ratio=volume(series.get(core)||[],r.date);
        const result=evaluate(r,ratio,prior);
        r.strength=result;
        if (result?.score==null) continue;
        const closed=(r.date<now.slice(0,10) || (r.date===now.slice(0,10) && now.slice(11,16)>='15:00')) &&
          /^\d{2}:\d\d:\d\d$/.test(r.time) && r.time>='15:00:00';
        result.intraday=!closed;
        if (!closed || !r.failed || ratio==null) continue;
        records.delete(id);
        records.set(id,[...tape.filter(p=>p.date!==r.date),{date:r.date,value:result.base}]
          .sort((a,b)=>a.date.localeCompare(b.date)).slice(-5));
      }
      if (active.length) save();
    }
    return {enrich,point,remember,save};
  }

  function order(rows,byStrength) {
    const eligible=r=>!r.cached && !r.error && r.count>0 && (!byStrength || r.strength?.score!=null);
    const sorted=rows.slice().sort((a,b)=>Number(eligible(b))-Number(eligible(a)) ||
      (byStrength && eligible(a) && eligible(b)?b.strength.score-a.strength.score || b.strength.available-a.strength.available:0));
    let position=0;
    return sorted.map(r=>({...r,position:eligible(r)?++position:null}));
  }
  return {evaluate,volume,history,dayKey,create,order};
})();
if(typeof module!=='undefined')module.exports=sectorStrength;
