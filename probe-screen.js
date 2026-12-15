'use strict';

function createProbeScreen(sources) {
  const {stockClock,stockMarketOpen,intraday,getMarket,topicPool,stockButton,pct,tone,esc} = sources;
  const el = key => document.getElementById('probe'+key);
  const status = message => { el('Status').textContent=message; };
  const {calendar,universe,quotes,parallel,histories,readHistory,quoteBar,time,ticker} =
    createPatternData(sources,status,165);
  const fmt = n=>n.toFixed(2);
  const percent = n=>(100*n).toFixed(1)+'%';
  const {labels} = probeRules;
  const sina = createSectorQuotes(sources.readSinaFunds);
  const industryCache=new Map();
  let active=false, task, session, snapshot, lastCheck=0, stage=-1;
  let scope = new URLSearchParams(location.search).get('codes') || '';
  const parse = value => [...new Set(value.trim().split(/[，,、\s]+/).filter(Boolean))];
  const valid = list => list.length<=100 && list.every(code=>/^[034689]\d{5}$/.test(code));
  if (!valid(parse(scope))) scope='';
  el('Codes').value=scope;

  function linked(r) {
    return r.minute?.ratio>1 && r.minute.above && r.q.price>r.q.open && r.peers>0;
  }
  // Keep sector and minute availability independent from daily eligibility.
  async function enrich(rows,cal,signal) {
    if (!rows.length) return;
    status('核对分时成交量和同行业涨停股…');
    const sectors = async () => {
      const pool = await topicPool('up',cal.date);
      if (pool.pool.length!==pool.tc) return;
      const groups=[];
      for (let i=0;i<rows.length;i+=80) groups.push(rows.slice(i,i+80));
      await parallel(groups,3,signal,async group=>{
        const data = await getMarket('https://push2delay.eastmoney.com/api/qt/ulist.np/get',
          {secids:group.map(r=>r.q.symbol).join(','),fields:'f12,f14,f100'});
        for (const r of group) {
          const code = r.q.symbol.slice(2);
          const industry = data.diff.find(d=>d.f12===code)?.f100;
          if (!industry || industry==='-') continue;
          r.industry = industry;
          r.peers = pool.pool.filter(d=>d.c!==code && d.hybk===industry).length;
        }
      }).catch(()=>signal.throwIfAborted());
      const missing=rows.filter(r=>!r.industry);
      if (!missing.length) return;
      const boards=(await sina.list('industry',signal)).filter(b=>b.level===1);
      await parallel(boards,5,signal,async board=>{
        if (missing.every(r=>industryCache.has(r.q.symbol))) return;
        try {
          const members=await sina.readMembership(board.id,signal);
          const group={name:board.name,codes:new Set(members.map(s=>s.slice(2)))};
          for (const s of members) industryCache.set(s,group);
        } catch { signal.throwIfAborted(); }
      });
      for (const r of missing) {
        const group=industryCache.get(r.q.symbol);
        if (!group) continue;
        r.industry='申万'+group.name;
        r.peers=pool.pool.filter(d=>d.c!==r.q.symbol.slice(2) && group.codes.has(d.c)).length;
      }
    };
    await Promise.all([
      sectors().catch(()=>signal.throwIfAborted()),
      parallel(rows,5,signal,async r=>{
        try {
          const points=await intraday(r.q.symbol,cal.date);
          r.minute=probeRules.minuteSignal(points,time(r.q),r.q.open);
        } catch { signal.throwIfAborted(); }
      })
    ]);
  }

  function visible() {
    return (snapshot?.rows || []).filter(r=>(stage<0 || r.hit.stage===stage) &&
      (!el('Linked').checked || linked(r)));
  }
  // Price and volume share the same daily timeline. Plot only bars used in the scan.
  function chart({q,hit:h}) {
    const bars=[...histories.get(q.symbol).bars.slice(-39),quoteBar(q)];
    const max=Math.max(...bars.map(b=>b.h)), min=Math.min(...bars.map(b=>b.l));
    const volume=Math.max(...bars.map(b=>b.v));
    const y=p=>36+130*(max-p)/(max-min);
    const marks=new Map([[h.first.d,'首试'],[h.bottom.d,'洗盘'],[h.second?.d,'再试']]);
    if (h.stage===2) marks.set(bars.at(-1).d,'突破');
    let svg='<svg viewBox="0 0 560 250" role="img" aria-label="最近四十根日 K 和成交量，虚线为压力价">'+
      '<path d="M0 '+y(h.level)+'H560" stroke="#f0bc65" stroke-dasharray="5 4"/>';
    bars.forEach((b,i)=>{
      const x=7+14*i, color=b.c>=b.o?'#ff8089':'#4ec6ad';
      svg+='<g stroke="'+color+'"><path d="M'+x+' '+y(b.h)+'V'+y(b.l)+'"/>'+
        '<path stroke-width="8" d="M'+x+' '+y(Math.max(b.o,b.c))+'v'+Math.max(1,Math.abs(y(b.c)-y(b.o)))+
        ' M'+x+' 244v-'+(b.v/volume*43)+'"/></g>';
      if (!marks.has(b.d)) return;
      const down=b.d===h.bottom.d;
      const dy=down?y(b.l)+20:y(b.h)-9;
      const pos=marks.get(b.d)==='再试' && h.stage===2 ? x-28 : x;
      const tx=Math.max(19,Math.min(541,pos));
      svg+='<path d="M'+x+' '+(down?y(b.l):y(b.h))+'L'+tx+' '+(down?dy-15:dy+2)+'" stroke="#ffcf79"/>'+
        '<text x="'+tx+'" y="'+dy+'" fill="#ffcf79" font-size="15" text-anchor="middle">'+marks.get(b.d)+'</text>';
    });
    return '<details class="probe-chart" data-code="'+q.symbol+'"><summary>复核 K 线和成交量</summary>'+
      svg+'</svg><small>'+bars[0].d+' 至 '+bars.at(-1).d+'　虚线为压力价 '+fmt(h.level)+'</small></details>';
  }
  function card(r) {
    const {q,hit:h,minute:m,industry,peers,fallback}=r;
    const point=(name,b,value)=>'<span>'+name+' '+(b?b.d.slice(5):'')+'<b>'+(b?fmt(value):'待出现')+'</b></span>';
    const tag=h.stage===2 && !snapshot.closed ? '倍量突破试算' : labels[h.stage];
    return '<div class="probe-hit" data-stage="'+h.stage+'" data-adjustment="'+(fallback?'0':'1')+'">'+
      '<div>'+stockButton(q.symbol,q.name)+' <small>'+q.symbol.slice(2)+'</small><br>'+
      '<span class="'+tone(q.changePercent)+'">'+fmt(q.price)+'　'+pct(q.changePercent)+'</span><br>'+
      '<strong>'+tag+'</strong><br><small>'+time(q)+' · '+(fallback?'不复权':'前复权')+'</small></div>'+
      '<div><div class="probe-path">'+point('首试',h.first,h.first.h)+point('洗盘',h.bottom,h.bottom.l)+
      point('反弹',h.rebound,h.rebound.h)+point('再试',h.second,h.second?.h)+'</div>'+
      '压力价 '+fmt(h.level)+'　'+(h.second?'再试量为前 5 日均量的 '+fmt(h.testVolume)+' 倍':'等待放量长上影')+
      (h.stage===2?'　今日量为昨量的 '+fmt(h.multiple)+' 倍':'')+
      '<br><small>首试 MA120 '+fmt(h.line)+' · 区间位置 '+percent(h.position)+' · 缩量至 '+percent(h.ratio)+
      ' · 均线偏差 '+percent(h.spread)+'</small>'+chart(r)+'</div><div>'+
      (m?'峰值 '+m.time+' · 首分钟的 '+fmt(m.ratio)+' 倍<br>峰值时'+(m.above?'高于':'未高于')+'开盘价':'分时待核对')+
      '<br>'+(industry?esc(industry)+' · 另有 '+peers+' 只涨停':'行业涨停待核对')+
      (linked(r)?'<br><b class="probe-link">分时与行业同时满足</b>':'')+'</div></div>';
  }
  function render() {
    const s=snapshot;
    for (const button of el('Tabs').children) {
      const id=+button.dataset.stage;
      button.setAttribute('aria-pressed',String(id===stage));
      button.querySelector('b').textContent=s ? s.rows.filter(r=>id<0 || r.hit.stage===id).length : '—';
    }
    const shown=visible();
    el('Export').disabled=!shown.length || !s?.done;
    if (!s) {
      el('Coverage').textContent='全市场首次扫描需逐股加载日线，也可以输入股票代码直接核对。';
      el('Results').textContent='';
      return;
    }
    el('Coverage').textContent='范围 '+s.total+' · 有效报价 '+s.valid+' · 已核对 '+s.checked+
      ' · 日线缺失 '+s.failed+' · 历史不足 '+s.short+' · 备用日线 '+s.fallback;
    const misses=s.custom && stage<0 && !el('Linked').checked ? s.misses.map(({q,reason,fallback})=>
      '<p class="dash-note" data-adjustment="'+(fallback?'0':'1')+'">'+stockButton(q.symbol,q.name)+
      ' '+q.symbol.slice(2)+'　'+esc(reason)+'</p>').join('') : '';
    const empty=el('Linked').checked ? '当前阶段暂无同时满足的结果，缺少分时或行业数据也会被过滤。' :
      !s.checked ? '本轮暂无可判定的日线，请检查行情覆盖情况。' : '已核对的股票中，当前阶段暂无匹配。';
    const expanded=new Set([...el('Results').querySelectorAll('details[open]')].map(e=>e.dataset.code));
    el('Results').innerHTML=shown.map(card).join('')+misses+
      (!shown.length && !misses ? '<p class="dash-note">'+(s.done ? empty : '扫描中，命中后将在这里显示。')+'</p>':'');
    for (const e of el('Results').querySelectorAll('details')) e.open=expanded.has(e.dataset.code);
  }

  function pause() {
    task?.abort();
    task=null;
    el('Meter').hidden=el('Stop').hidden=true;
    if (snapshot) snapshot.done=false;
    el('Export').disabled=true;
    status('已暂停 · 已显示的结果仅供参考');
  }

  async function refresh() {
    if (!active || document.hidden || task) return;
    const run=new AbortController(), signal=run.signal;
    task=run;
    const codes=parse(scope);
    const custom=!!codes.length;
    el('Stop').hidden=false;
    el('Issue').textContent='';
    el('Phase').textContent=custom?'指定股票':'沪深京 A 股';
    status(snapshot?'刷新中 · 下方为上次快照':'正在核对交易日…');
    try {
      const cal=await calendar(signal);
      signal.throwIfAborted();
      if (cal.date!==session) {
        histories.clear();
        industryCache.clear();
        session=cal.date;
        snapshot=null;
        render();
      }
      const symbols=custom ? codes.map(ticker) : await universe(cal.date,signal);
      signal.throwIfAborted();
      const start=Date.now();
      let quotesNow=await quotes(symbols,cal,signal);
      const init=()=>({...cal,custom,total:symbols.length,valid:quotesNow.usable.length,
        rows:[],misses:[],checked:0,failed:0,short:0,fallback:0,done:false});
      const assess=(s,q)=>{
        const item=histories.get(q.symbol);
        let reason;
        if (!item || Math.abs(item.bars.at(-1).c-q.previous)>.011) {
          s.failed++;
          reason='日线缺失或与昨收不一致';
        } else if (item.bars.length<124) {
          s.short++;
          reason='不足 125 根有效日线';
        } else {
          s.checked++;
          if (item.fallback) s.fallback++;
          const hit=probeRules.analyze([...item.bars,quoteBar(q)],cal.closed);
          if (!hit.reason) s.rows.push({q,hit,fallback:item.fallback});
          else reason=hit.reason;
        }
        if (reason && custom) s.misses.push({q,reason,fallback:item?.fallback});
      };
      let result=init(), done=0;
      const meter=el('Meter');
      meter.max=result.valid;
      meter.value=0;
      meter.hidden=false;
      const stamp=()=> {
        el('Phase').textContent=(custom?'指定股票':'沪深京 A 股')+' · '+cal.date+
          (cal.closed?' 收盘快照':' 盘中试算，待收盘复核');
      };
      stamp();
      if (quotesNow.usable.some(q=>!histories.has(q.symbol))) {
        snapshot=result;
        render();
      }
      await parallel(quotesNow.usable,8,signal,async q=>{
        try { await readHistory(q,cal,signal); } catch { signal.throwIfAborted(); }
        signal.throwIfAborted();
        assess(result,q);
        meter.value=++done;
        if (snapshot===result && done%100===0) render();
        if (done===60 && result.failed===done) throw new Error('连续 60 只日线不可用，已暂停。请稍后重试或查指定股票。');
      },'复核日线');
      if (!cal.closed && Date.now()-start>=25000) {
        const newer=await calendar(signal);
        if (newer.date!==cal.date) throw new Error('交易日已切换，请重新扫描');
        Object.assign(cal,newer);
        quotesNow=await quotes(symbols,cal,signal);
        result=init();
        for (const q of quotesNow.usable) assess(result,q);
      }
      signal.throwIfAborted();
      stamp();
      result.rows.sort((a,b)=>b.hit.stage-a.hit.stage || b.q.changePercent-a.q.changePercent);
      snapshot=result;
      render();
      await enrich(result.rows,cal,signal);
      signal.throwIfAborted();
      result.done=true;
      const {late,missing,excluded}=quotesNow.counts;
      const warnings=[];
      if (missing || late || result.failed) warnings.push('部分覆盖，缺失报价 '+missing+' 只，时间不符 '+late+' 只，缺失日线 '+result.failed+' 只');
      if (excluded) warnings.push('剔除 ST、退市整理或无成交 '+excluded+' 只');
      if (cal.date!==stockClock().slice(0,10)) warnings.push('显示最近可用交易日');
      el('Issue').textContent=warnings.join(' · ');
      status('已完成 · 行情截至 '+stockClock(Math.max(...quotesNow.usable.map(q=>q.at))).slice(11,19)+' 北京时间');
      render();
    } catch(e) {
      if (signal.aborted) return;
      run.abort();
      if (snapshot) snapshot.done=false;
      el('Phase').textContent='未完成';
      status(snapshot?'下方为旧快照或部分结果':'暂无有效结果');
      el('Issue').textContent=e.message+'。可输入代码重试。';
      render();
    } finally {
      if (task===run) {
        task=null;
        lastCheck=Date.now();
        el('Stop').hidden=el('Meter').hidden=true;
      }
    }
  }

  function start(value) {
    pause();
    scope=value;
    el('Codes').value=value;
    snapshot=null;
    stage=-1;
    el('Linked').checked=false;
    render();
    refresh();
  }
  el('Scope').onsubmit=e=>{
    e.preventDefault();
    const codes=parse(el('Codes').value);
    if (!codes.length || !valid(codes)) {
      el('Issue').textContent='请输入 1 至 100 个沪深京 A 股六位代码，用逗号或空格分隔。';
      return;
    }
    start(codes.join(','));
  };
  el('All').onclick=()=>start('');
  el('Stop').onclick=()=>{ el('Auto').checked=false; pause(); };
  el('Tabs').onclick=e=>{
    const b=e.target.closest('[data-stage]');
    if (b) { stage=+b.dataset.stage; render(); }
  };
  el('Linked').onchange=render;
  el('Copy').onclick=async()=>{
    const url=new URL('?view=probe',location.href);
    if (scope) url.searchParams.set('codes',scope);
    try {
      await navigator.clipboard.writeText(url.href);
      el('Copy').textContent='网址已复制';
      setTimeout(()=>{el('Copy').textContent='复制网址';},2000);
    } catch { window.prompt('复制当前扫描范围的网址',url.href); }
  };
  el('Export').onclick=()=>{
    if (!snapshot?.done) return;
    const lines=[['交易日','行情时间','状态','代码','名称','最新价','阶段','首次试盘','首试高点','洗盘日','洗盘低点','二次试盘','压力价','今日量/昨量','分钟峰值/首分钟','行业','同行涨停数','分时与行业同时满足']];
    for (const r of visible()) {
      const {q,hit:h}=r;
      lines.push([snapshot.date,time(q),snapshot.closed?'收盘':'盘中试算',q.symbol.slice(2),q.name,q.price,
        labels[h.stage],h.first.d,h.first.h,h.bottom.d,h.bottom.l,h.second?.d,h.level,
        h.multiple?.toFixed(2),r.minute?.ratio.toFixed(2),r.industry,r.peers,linked(r)?'是':(!r.minute||!r.industry?'待核对':'否')]);
    }
    const cell=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download='底部双试盘-'+snapshot.date+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  function tick() {
    if (!active || !el('Auto').checked || Date.now()-lastCheck<30000) return;
    const now=stockClock(), clock=now.slice(11,16);
    if (stockMarketOpen(now) || (clock>='15:00' && clock<='15:10' && !snapshot?.closed)) refresh();
  }
  setInterval(tick,3000);
  el('Auto').onchange=()=>{ if (el('Auto').checked) refresh(); };
  document.addEventListener('visibilitychange',()=>{
    if (!active || !el('Auto').checked) return;
    if (document.hidden && task) pause();
    else if (!document.hidden) refresh();
  });
  return {
    open() {
      active=true;
      document.querySelector('[data-open-view="probe"]').scrollIntoView({block:'nearest',inline:'nearest'});
      render();
      refresh();
    },
    leave() { active=false; if (task) pause(); }
  };
}
