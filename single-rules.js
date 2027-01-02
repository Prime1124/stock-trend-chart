'use strict';

// All dates are exchange dates. Only rows through the requested close are supplied.
const singleRules = (() => {
  const versions = ['V4.4-A','V5.1-A','V5.1-B','V4.4-B'];
  const main = code => /^(00[0-3]|60[0-5])\d{3}$/.test(code);
  function mean(a,i,n) {
    if (i<n-1) return NaN;
    let s=0;
    for(let j=i-n+1;j<=i;j++) s+=a[j];
    return Math.round(s/n*1e10)/1e10;
  }
  // The order is part of version 1 of the daily selection data. Each bit is
  // evaluated at this close, before a first flower consumes the watch.
  const conditions=[
    ['底背离','底背离在有效期内','水下底背离确认当日至随后第 10 根日线，尚未破低、被替代或在此前首次开花。'],
    ['底背离','昨日未三线开花','前一根日线未同时满足下方六项均线条件。配合六项全选，即要求今天首次开花。'],
    ['均线结构','MA5 ＞ MA10'],['均线结构','MA10 ＞ MA20'],['均线结构','MA5 上行'],
    ['均线结构','MA10 上行'],['均线结构','MA20 上行'],['均线结构','MA5 − MA20 扩大'],
    ['收盘位置','收盘 ＞ MA5'],['收盘位置','收盘 ＜ 1.08 × MA5'],['收盘位置','MA3 上行'],
    ['CCI84','CCI84 ＞ 0'],['CCI84','近 10 日上穿过零轴','含当天，按 10 根有效日线计算。'],
    ['BBIBOLL','收盘 ＞ BBI'],['BBIBOLL','BBI 上行'],['BBIBOLL','带宽扩大','BBI 中轨的 11 日标准差大于昨日。'],
    ['量能与强度','换手率 ≤ 20%'],['量能与强度','20 日均成交额 ＞ 0'],
    ['量能与强度','行业排名前 50%','按行业近 5 日涨幅中位数排名，至少 10 只有效样本。'],
    ['量能与强度','个股行业内前 1/3','按近 5 日涨幅排名，至少 10 只有效样本。']
  ];
  const all=(1<<conditions.length)-1;
  const flags=checks=>checks.reduce((m,pass,i)=>pass?m|(1<<i):m,0);
  function completeMask(r) {
    return r.bits | (flags([Number.isFinite(r.turn) && r.turn>=0 && r.turn<=20,r.adv>0,
      Number.isFinite(r.hot) && r.hot<=.5,Number.isFinite(r.rsrank) && r.rsrank<=1/3])<<16);
  }
  // Four base-36 characters per session. Zero is reserved for a missing row,
  // including suspensions and ST days. No historical OHLC data is published.
  function packFilters(dates,sessions,project=completeMask) {
    const stocks=new Map();
    for(const date of dates) for(const r of sessions.get(date)) {
      if(!main(r.code))continue;
      if(!stocks.has(r.code))stocks.set(r.code,{name:r.name,byDate:new Map()});
      stocks.get(r.code).byDate.set(date,project(r));
    }
    const rows=[];
    for(const [code,s] of stocks){
      const values=dates.map(d=>((s.byDate.get(d)??-1)+1).toString(36).padStart(4,'0')).join('');
      rows.push([code,s.name||code,values]);
    }
    rows.sort((a,b)=>a[0].localeCompare(b[0]));
    return {version:1,rows};
  }
  function unpackFilters(feed) {
    const f=feed.filters;
    if(f?.version!==1 || !Array.isArray(f.rows))throw Error('条件数据版本不可用');
    const days=feed.dates.map(()=>[]);
    for(const [code,name,values] of f.rows) {
      if(!main(code) || values.length!==days.length*4 || !/^[a-z0-9]+$/.test(values))throw Error('筛选数据不完整');
      for(let i=0;i<days.length;i++) {
        const mask=parseInt(values.slice(i*4,i*4+4),36)-1;
        if(mask>all)throw Error('条件编码不匹配');
        if(mask>=0)days[i].push({date:feed.dates[i],code,name,mask});
      }
    }
    return days;
  }
  function selectFilters(days,chosen,query='') {
    const word=query.trim().toUpperCase(), rows=[];
    for(let i=days.length-1;i>=0;i--)for(const r of days[i]){
      if((r.mask&chosen)===chosen && (!word || (r.code+r.name).toUpperCase().includes(word)))rows.push(r);
    }
    return rows;
  }
  function verifyFilters(feed) {
    const ids=rows=>rows.map(r=>r.date+'-'+r.code).sort().join('|');
    const days=unpackFilters(feed);
    if(ids(selectFilters(days,all))!==ids(feed.signals)) throw Error('全选与正式信号不一致');
    return days;
  }
  function retainFilters(feed,prior) {
    if(prior?.filters?.version===1 && prior.date<feed.date) {
      const old=unpackFilters(prior),fresh=unpackFilters(feed);
      const sessions=new Map(feed.dates.map((date,i)=>{
        const j=prior.dates.indexOf(date);
        return [date,j<0?fresh[i]:old[j]];
      }));
      feed.filters=packFilters(feed.dates,sessions,r=>r.mask);
    }
    const days=verifyFilters(feed);
    if(days.at(-1).length!==feed.board) throw Error('主板条件覆盖不完整');
  }
  const filter={conditions,all,select:selectFilters,verify:verifyFilters,retain:retainFilters};
  function trend(index) {
    const c=index.map(t=>t.c), i=c.length-1, ma=mean(c,i,60), prior=mean(c,i-5,60);
    if (!Number.isFinite(prior) || !Number.isFinite(ma)) throw Error('上证指数不足 65 日');
    return {close:c[i],ma,prior,up:c[i]>ma && ma>prior};
  }
  function pick(rows) {
    const base=rows.filter(r=>r.hot<=.25 && r.rsrank<=.20 && r.br>=.30 && r.br<=.70 &&
      r.b3>0 && r.low5<=.005+1e-10 && r.loc>=.5);
    const preferred=r=>+(r.turn>=3 && r.turn<=10);
    const top=base.sort((a,b)=>preferred(b)-preferred(a)||b.adv-a.adv||a.code.localeCompare(b.code))[0];
    if(top) return {...top,path:'V4.2 优先'};
    const extra=rows.filter(r=>r.hot<=.20 && r.rsrank<=.15 && r.br>.50)
      .sort((a,b)=>a.rsrank-b.rsrank || a.code.localeCompare(b.code))[0];
    return extra ? {...extra,path:'V4.3 补选'} : null;
  }
  function excluded(row,version) {
    if (!row) return '';
    if (version.endsWith('A')) return row.gap>=.02-1e-12?'信号日高开达到 2%':'';
    return row.decay<=.25 && row.r20>=.08-1e-12 && row.hot<=.1?'绿柱比、20 日涨幅和行业排名同时触发过热条件':'';
  }
  function decide(v,first,restart) {
    if (first && !excluded(first,v)) return first;
    return v.startsWith('V5.') && restart?.up ? restart : null;
  }
  // Next ordinary main-board session, without an ex-rights adjustment.
  // Iterate exchange ticks so disjoint price bands and strict inequalities survive rounding.
  function project(close,tp,bbi,i,w,flower,positive,lastCross,spread) {
    const sum=n=>close.slice(i+1-n,i+1).reduce((s,v)=>s+v,0);
    const sums=[3,5,6,10,12,20,24].map(n=>sum(n-1));
    const [s2,s4,s5,s9,s11,s19,s23]=sums;
    const today=n=>mean(close,i,n), up=n=>today(n)>mean(close,i-1,n);
    const m5=today(5),m10=today(10),m20=today(20),c=close[i];
    const missing=[];
    if(!(m5>m10)) missing.push('MA5 须高于 MA10');
    if(!(m10>m20)) missing.push('MA10 须高于 MA20');
    for(const n of [5,10,20]) if(!up(n)) missing.push('MA'+n+' 须上行');
    if(!(m5-m20>mean(close,i-1,5)-mean(close,i-1,20)+1e-10)) missing.push('MA5 与 MA20 间距须扩大');
    if(flower) missing.push('须先结束现有开花，再首次开花');
    if(c<=m5) missing.push('收盘须高于 MA5');
    if(c>=m5*1.08) missing.push('收盘须低于 MA5 的 108%');
    if(!up(3)) missing.push('MA3 须上行');
    if(!positive) missing.push('CCI84 须上穿零轴');
    else if(i-lastCross>=10) missing.push('CCI84 须重新上穿零轴');
    if(c<=bbi[i]) missing.push('收盘须高于 BBI');
    if(bbi[i]<=bbi[i-1]) missing.push('BBI 须上行');
    if(spread(i)<=spread(i-1)) missing.push('BBI 的 11 日标准差须扩大');
    const typical=mean(tp,i,83), previous=spread(i);
    const rounding=x=>Math.round(x*1e10)/1e10;
    const low=Math.round(c*90+1e-7),high=Math.round(c*110+1e-7);
    const bands=[];
    const blocked=flower?'需先结束现有开花':positive && i-lastCross>=9?'CCI 上穿将超期，需先回落再上穿':'';
    if(!blocked) for(let tick=low;tick<=high;tick++) {
      const x=tick/100;
      if(x<w.floor || (high/100+2*x)/3<=typical+1e-10) continue;
      const a=rounding((x+s4)/5),b=rounding((x+s9)/10),d=rounding((x+s19)/20);
      if(!(a>b && b>d && a>m5 && b>m10 && d>m20 && a-d>m5-m20+1e-10 &&
           x>a && x<1.08*a && rounding((x+s2)/3)>today(3))) continue;
      const mid=(rounding((x+s2)/3)+rounding((x+s5)/6)+rounding((x+s11)/12)+rounding((x+s23)/24))/4;
      if(!(x>mid && mid>bbi[i])) continue;
      const series=bbi.slice(i-9,i+1).concat(mid), avg=mean(series,10,11);
      if(series.reduce((s,y)=>s+(y-avg)**2,0)<=previous) continue;
      if(bands.length && bands.at(-1)[1]===tick-1) bands.at(-1)[1]=tick;
      else bands.push([tick,tick]);
    }
    return {setup:w.setup,floor:w.floor,interval:w.interval,decay:w.decay,left:10-(i-w.i),
      missing,typical,blocked,bands:bands.map(([a,b])=>[a/100,b/100]),m5,bb:bbi[i]};
  }
  function pendingRow(r) {
    const w=r.waiting, missing=w.missing.slice();
    if(!(r.adv>0)) missing.push('20 日均成交额须为正');
    if(!(r.turn>=0 && r.turn<=20)) missing.push('需确认换手率不超过 20%');
    if(!Number.isFinite(r.hot) || !Number.isFinite(r.rsrank)) missing.push('缺少有效行业排名');
    else {
      if(r.hot>.50) missing.push('行业 5 日强度须进前 50%');
      if(r.rsrank>1/3) missing.push('个股 5 日涨幅须进行业内前 1/3');
    }
    const {date,code,name,c,m10,m20,hot,rsrank,turn,estimated}=r;
    return {...w,date,code,name,c,m10,m20,hot,rsrank,turn,estimated,missing};
  }
  function windowRows(feed,n) {
    const dates=new Set(feed.dates.slice(-n));
    return feed.signals.filter(r=>dates.has(r.date));
  }
  // Each inequality gives a strict lower bound on the next close.
  // Recheck the boundary in whole cents with the same precision as observe().
  function flowerPrice(close,i){
    const sum=n=>close.slice(i-n+1,i+1).reduce((s,v)=>s+v,0);
    const s4=sum(4),s9=sum(9),s19=sum(19),a=close[i-4],b=close[i-9],c=close[i-19];
    const bound=Math.max(s9-2*s4,s19-2*s9,a,b,c,(4*a-c)/3);
    if(!Number.isFinite(bound))return null;
    const avg=n=>mean(close,i,n),p=avg(5),q=avg(10),r=avg(20);
    const round=x=>Math.round(x*1e10)/1e10;
    function passes(tick){
      const x=tick/100, u=round((s4+x)/5),v=round((s9+x)/10),w=round((s19+x)/20);
      return u>v && v>w && u>p && v>q && w>r && u-w>p-r+1e-10;
    }
    const tick=Math.floor(bound*100);
    for(let t=tick;t<=tick+2;t++)if(passes(t))return t/100;
    return null;
  }
  function maChart(bars,close,i){
    const dates=bars.slice(i-19,i+1).map(b=>b.d);
    const series=[3,30,84,120].map(n=>dates.map((_,j)=>{
      const v=mean(close,i-19+j,n);
      return Number.isFinite(v)?v:null;
    }));
    return {dates,series};
  }
  const levels61=[5,4,3];
  function versions61(count,distance){
    return (levels61.includes(count)?'A':'')+(distance<=2?'B':'')+(distance<=0?'C':'');
  }
  // A has a separate first entry per exact count. Restrict only A when
  // presenting a level, preserving any B/C tags from the same session.
  function forCount61(hits,level=5){
    return hits.flatMap(row=>{
      if(!row.tags.includes('A') || 6-row.missing.length===level)return [row];
      const tags=row.tags.replace('A','');
      return tags?[{...row,tags}]:[];
    });
  }
  // Preserve each version's first qualifying date even when a different version
  // selects the same setup later. Evaluate the warm-up days before trimming.
  function select61(dates,sessions,prior){
    const display=dates.slice(-20),hits=[],seen=new Set();
    function add(row){
      const tags=Array.from(row.tags).filter(t=>{
        const key=row.code+'|'+row.setup+'|'+t+(t==='A'?6-row.missing.length:'');
        if(seen.has(key))return false;
        seen.add(key);
        return true;
      }).join('');
      if(tags && row.date>=display[0])hits.push({...row,tags});
    }
    if(prior?.v61)for(const row of prior.v61.hits)add(row);
    // Retain V4.1 bits 0 and 10–19. The six flower checks and MA5 price
    // restrictions (bits 1–9) are deliberately not entry requirements.
    const required=all & ~0x3fe;
    for(const date of dates){
      if(prior?.v61 && date<=prior.date && (!prior.dates || date>=prior.dates[0]))continue;
      for(const r of sessions.get(date)){
        if(!r.candidate || (completeMask(r)&required)!==required)continue;
        const {code,name,c,estimated,chart}=r;
        const {trigger,left,missing}=r.candidate;
        const distance=+((trigger/c-1)*100).toFixed(8);
        const tags=versions61(6-missing.length,distance);
        if(tags)add({date,code,name,c,estimated,chart,setup:r.candidate.setup,trigger,left,missing,distance,tags});
      }
    }
    return hits.sort((a,b)=>b.date.localeCompare(a.date)||a.distance-b.distance||a.code.localeCompare(b.code));
  }
  function attachCharts(feed,universe){
    const latest={};
    for(const {code} of [...feed.v61.hits,...feed.signals]){
      const r=universe.get(code)?.at(-1);
      if(r?.chart)latest[code]=r.chart;
    }
    feed.v61.latest=latest;
  }
  const v61={levels:levels61,forCount:forCount61,flowerPrice,maChart,versions:versions61,select:select61,attachCharts};

  function observe(bars,code,name,industry,start,onMacd) {
    const close=bars.map(b=>b.c), tp=bars.map(b=>(b.h+b.l+b.c)/3);
    const sma=n=>close.map((_,i)=>mean(close,i,n));
    const [m3,m5,m10,m20]=[3,5,10,20].map(sma);
    const bbi=close.map((_,i)=>(m3[i]+mean(close,i,6)+mean(close,i,12)+mean(close,i,24))/4);
    function spread(i) {
      const mid=mean(bbi,i,11);
      let sum=0;
      for(let j=i-10;j<=i;j++) sum+=(bbi[j]-mid)**2;
      return sum;
    }
    const isMain=main(code), days=[], last={};
    let seenWatch;
    let fast=close[0],slow=fast,dea=0,wave=null,watch=null,flower=false,lastCross=-100,positive=false;
    for(let i=0;i<bars.length;i++) {
      const {d,o,c,h,l}=bars[i];
      let technical,early,bits,candidate;
      if(isMain) {
        fast+=(c-fast)*2/13; slow+=(c-slow)*2/27;
        const dif=fast-slow;
        dea+=(dif-dea)*.2;
        const hist=2*(dif-dea), sign=Math.sign(hist), price=sign>0?h:l;
        const water=sign*dif>0 && sign*dea>0;
        let confirmed;
        if (sign && wave?.sign!==sign) {
          if(wave) {
            const prev=last[wave.sign];
            if(prev?.water && wave.water && (wave.price-prev.price)*wave.sign>0 &&
                wave.peak<=prev.peak*.8*(1+1e-12)) {
              const gap=wave.at-prev.at;
              watch=wave.sign<0 && i>=83 && gap>=10 && gap<=30 ?
                {i,floor:wave.price,decay:wave.peak/prev.peak,setup:d,interval:gap}:null;
              if(watch && l>=watch.floor) confirmed=wave.start;
            }
            last[wave.sign]=wave;
          }
          wave={sign,price,at:i,water,peak:Math.abs(hist),start:d};
        } else if(sign) {
          wave.peak=Math.max(wave.peak,Math.abs(hist));
          if((price-wave.price)*sign>0) Object.assign(wave,{price,at:i,water});
        }
        // A provisional lower low in a still negative histogram. Never wait for the
        // final low or final peak to decide if a stock was visible on this date.
        if(i>=83 && sign<0 && d>=start && !bars[i].st && wave.water && last[-1]?.water) {
          const prev=last[-1], interval=wave.at-prev.at, ratio=wave.peak/prev.peak;
          if(wave.price<prev.price && ratio<=.8*(1+1e-12) && interval>=10 && interval<=30) {
            // At the next close DIF must strictly exceed today's DEA to turn red.
            const cut=(dea-fast*11/13+slow*25/27)/(2/13-2/27);
            let vol=0;
            for(let j=i-19;j<=i;j++) vol+=Math.abs(close[j]/close[j-1]-1);
            early={wave:wave.start,interval,ratio,floor:wave.price,cut,
              fade:1-Math.abs(hist)/wave.peak,depth:1-wave.price/prev.price,
              vol:vol/20,bias:c/m20[i]-1,change:c/close[i-1]-1,loc:h>l?(c-l)/(h-l):.5};
          }
        }
        if(onMacd) onMacd(i,sign,confirmed,early);
        const next=m5[i]>m10[i] && m10[i]>m20[i] && m5[i]>m5[i-1] && m10[i]>m10[i-1] &&
          m20[i]>m20[i-1] && m5[i]-m20[i]>m5[i-1]-m20[i-1]+1e-10;
        const pos=tp[i]-mean(tp,i,84)>1e-10;
        if(pos && !positive && i>=84) lastCross=i;
        positive=pos;
        if(watch && (i-watch.i>10 || l<watch.floor)) watch=null;
        if(i>=19 && d>=start && !bars[i].st) {
          bits=flags([!!watch,i>=20 && !flower,
            m5[i]>m10[i],m10[i]>m20[i],m5[i]>m5[i-1],m10[i]>m10[i-1],m20[i]>m20[i-1],
            m5[i]-m20[i]>m5[i-1]-m20[i-1]+1e-10,
            c>m5[i],c<1.08*m5[i],m3[i]>m3[i-1],positive,i-lastCross<10,
            c>bbi[i],bbi[i]>bbi[i-1],i>=34 && spread(i)>spread(i-1)]);
        }
        if(watch && next)seenWatch=watch;
        if(watch && watch!==seenWatch && i-watch.i<10 && (bits&0xfc00)===0xfc00){
          const missing=[];
          for(let j=0;j<6;j++)if(!(bits&(1<<(j+2))))missing.push(j);
          const trigger=flowerPrice(close,i);
          if(trigger!=null)candidate={setup:watch.setup,left:10-(i-watch.i),missing,trigger};
        }
        if(watch && next && !flower) {
          if(d>=start && c>m5[i] && c<1.08*m5[i] && m3[i]>m3[i-1] && positive && i-lastCross<10 &&
              c>bbi[i] && bbi[i]>bbi[i-1] && spread(i)>spread(i-1)) {
            technical={...watch,gap:o/close[i-1]-1,low5:l/m5[i]-1,loc:h>l?(c-l)/(h-l):.5};
          }
          watch=null;
        }
        flower=next;
      }
      const waiting=watch && i===bars.length-1 && i-watch.i<10 ?
        project(close,tp,bbi,i,watch,flower,positive,lastCross,spread):undefined;
      if(i>=19 && d>=start && !bars[i].st) days.push({bits,early,waiting,candidate,
        chart:isMain && (candidate || i===bars.length-1)?maChart(bars,close,i):undefined,
        estimated:bars[i].estimated,code,name,industry,isMain,date:d,c,l,h,above:c>m20[i],
        m10:m10[i],m20:m20[i],r5:c/close[i-5]-1,r20:i>=20?c/close[i-20]-1:null,
        ranked:i>=59,technical,turn:bars[i].turn,adv:bars[i].adv});
    }
    return days;
  }
  function rank(a,field,key) {
    a.sort((x,y)=>y[field]-x[field]);
    for(let i=0,j;i<a.length;i=j) {
      j=i+1;
      while(j<a.length && a[j][field]===a[i][field]) j++;
      for(let k=i;k<j;k++) a[k][key]=(i+1+j)/(2*a.length);
    }
  }
  function cross(rows,prior) {
    const board=rows.filter(r=>r.isMain);
    const br=board.length?board.filter(r=>r.above).length/board.length:NaN;
    rank(board.filter(r=>r.ranked),'r20','rs');
    const groups=new Map();
    for(const r of rows) if(r.industry) {
      if(!groups.has(r.industry)) groups.set(r.industry,[]);
      groups.get(r.industry).push(r);
    }
    const valid=[];
    for(const g of groups.values()) if(g.length>=10) {
      rank(g,'r5','rsrank');
      const m=g.length>>1;
      valid.push({g,median:(g[m].r5+g[(g.length-1)>>1].r5)/2});
    }
    rank(valid,'median','hot');
    const pool=[];
    for(const {g,hot} of valid) for(const r of g) {
      r.hot=hot;
      if(!r.technical || !r.isMain || !(r.adv>0 && r.turn>=0 && r.turn<=20) ||
         hot>.50 || r.rsrank>1/3) continue;
      pool.push({...r,...r.technical,br,b3:br-prior,hot});
    }
    return {br,first:pick(pool),pool,groups:valid.length,board:board.length};
  }

  // Find the first valid recovery for each original V4.3 pick before applying the index filter.
  function restart(series,dates,seeds,up) {
    const used=new Set(), picks=[];
    for(const [code,seedDates] of seeds) {
      const a=series.get(code);
      if(!a) continue;
      for(let b=21;b<a.length-1;b++) {
        const pre=a[b-1], start=a[b];
        if(!start || !pre?.ranked || !(pre.c>pre.m10 && start.c<start.m10 && pre.m10>pre.m20 &&
            pre.m10>a[b-2]?.m10 && pre.m20>a[b-6]?.m20)) continue;
        if(a.slice(b-10,b).filter(t=>t && t.c>=t.m10).length<7) continue;
        const s=seedDates.filter(i=>b-i>=5 && b-i<=40).at(-1);
        if(s==null || used.has(code+':'+s) || !a[s]) continue;
        const gain=Math.max(...a.slice(s+1,b).filter(Boolean).map(t=>t.c))/a[s].c-1;
        if(gain<.1-1e-10) continue;
        let j=b+1;
        while(j<a.length && a[j] && a[j].c<=a[j].m10) j++;
        const r=a[j];
        if(!r || j-b>8 || a.slice(b-21,j+1).includes(undefined) || !(r.c>r.m20 && r.c>a[j-1].c &&
            r.m20>a[j-5].m20 && r.turn>=0 && r.turn<=20 && r.adv>0)) continue;
        const pull=a.slice(b,j);
        if(pull.some(t=>t.l<.96*t.m20 || t.c<.98*t.m20)) continue;
        const hit=pull.findIndex(t=>Math.abs(t.l/t.m20-1)<=.0200000001);
        if(hit<0 || !pull.slice(hit).some(t=>t.c>=t.m20 && t.c>=(t.h+t.l)/2)) continue;
        const floor=Math.min(...pull.map(t=>t.l));
        if(r.l<floor) continue;
        used.add(code+':'+s);
        if(j===dates.length-1) picks.push({...r,restart:true,up,seed:dates[s],setup:dates[b],
          touch:pull[hit].date,gain,floor,rs:pre.rs,path:'二次启动 M'});
      }
    }
    return picks.sort((a,b)=>a.rs-b.rs || b.adv-a.adv || a.code.localeCompare(b.code));
  }
  function evaluate(universe,index,archive,prior) {
    const dates=index.map(r=>r.d), last=dates.length-1, t=trend(index);
    const sessions=new Map(dates.map(d=>[d,[]]));
    for(const days of universe.values()) for(const r of days) sessions.get(r.date)?.push(r);
    const seeds=new Map(),breadth=[],signals=[];
    let today;
    for(let i=0;i<=last;i++) {
      const date=dates[i];
      today=cross(sessions.get(date),breadth[i-3]);
      breadth.push(today.br);
      if(last-i<20) for(const row of today.pool) {
        const {code,name,c,setup,floor,decay,interval,turn,hot,rsrank,estimated}=row;
        signals.push({date,code,name,c,setup,floor,decay,interval,turn,hot,rsrank,estimated});
      }
      if(last-i>48 || last-i<6) continue;
      const seed=date<=archive.asof?archive.history.find(r=>r.date===date && !r.restart):today.first;
      if(!seed) continue;
      if(!seeds.has(seed.code)) seeds.set(seed.code,[]);
      seeds.get(seed.code).push(i);
    }
    const series=new Map();
    for(const code of seeds.keys()) {
      const map=new Map((universe.get(code)||[]).map(r=>[r.date,r]));
      series.set(code,dates.map(d=>map.get(d)));
    }
    const restarts=restart(series,dates,seeds,t.up);
    const watch=sessions.get(dates[last]).filter(r=>r.waiting).map(pendingRow);
    const distance=r=>r.bands.length?Math.min(...r.bands.map(([a,b])=>Math.max(a-r.c,r.c-b,0)/r.c)):Infinity;
    watch.sort((a,b)=>distance(a)-distance(b) || a.missing.length-b.missing.length || a.code.localeCompare(b.code));
    signals.sort((a,b)=>b.date.localeCompare(a.date) || a.code.localeCompare(b.code));
    const warnings=dates.slice(-5).map(date=>({date,rows:sessions.get(date).filter(r=>r.early)
      .map(({early,code,name,c,hot,rsrank})=>({...early,code,name,c,hot,rsrank}))}));
    const v41={filters:packFilters(dates.slice(-20),sessions),warnings,date:dates[last],dates:dates.slice(-20),signals,watch,board:today.board,groups:today.groups};
    v41.v61={levels:levels61,hits:select61(dates,sessions,prior?.v61?.levels?prior:null)};
    attachCharts(v41,universe);
    return {...today,v41,date:dates[last],trend:t,restarts,seedCount:seeds.size};
  }
  return {v61,filter,windowRows,versions,main,pick,excluded,decide,trend,observe,cross,restart,evaluate};
})();
if (typeof module!=='undefined') module.exports=singleRules;
