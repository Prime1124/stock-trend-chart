'use strict';

function createWaveScreen(sources) {
  const {stockClock,stockMarketOpen,stockButton,esc,pct,tone}=sources;
  const el=k=>document.getElementById('wave'+k);
  const status=s=>{ el('Status').textContent=s; };
  let failuresQfq=0, resumeQfq=0;
  const providers={
    ...sources,
    // A single timed-out catalogue page should not discard the other pages.
    async readSinaFunds(...args) {
      try { return await sources.readSinaFunds(...args); }
      catch (e) {
        if (!task || task.signal.aborted) throw e;
        return sources.readSinaFunds(...args);
      }
    },
    async publicTencentHistory(symbol,limit,adjusted,signal) {
      if (adjusted && Date.now()<resumeQfq) throw new Error('前复权服务暂不可用');
      try {
        const data=await sources.publicTencentHistory(symbol,limit,adjusted,signal);
        if (adjusted) failuresQfq=0;
        return data;
      } catch (error) {
        signal.throwIfAborted();
        if (adjusted) {
          if (++failuresQfq>=5) resumeQfq=Date.now()+120000;
          throw error;
        }
        if (symbol!=='1.000001') throw error;
        const bars=await sources.publicSinaHistory(symbol,limit,signal);
        return {rows:bars.map(b=>[b.day,b.open,b.close,b.high,b.low,b.volume])};
      }
    }
  };
  const {parallel,histories,universe,quotes,calendar,readHistory,quoteBar,time,ticker}=
    createPatternData(providers,status,240);
  // Check the necessary volume condition before requesting 240 adjusted sessions.
  // Cache only completed days. Today's volume must always come from fresh quotes.
  const volumes=new Map();
  function needsHistory(q) {
    if (codes.length || histories.has(q.symbol)) return true;
    const v=volumes.get(q.symbol);
    if (!v) return true;
    return waveRules.mayLaunch(v,q.volume);
  }
  async function prepare(q,cal,signal) {
    if (histories.has(q.symbol)) return;
    if (!codes.length && !volumes.has(q.symbol)) {
      try {
        const rows=await sources.publicSinaHistory(q.symbol,10,signal);
        signal.throwIfAborted();
        const recent=rows.filter(b=>b.day<cal.date).slice(-8);
        if (recent.length===8 && recent.every((b,i)=>b.day===cal.prior.at(i-8) && +b.volume>0)) {
          volumes.set(q.symbol,recent.map(b=>+b.volume/100));
        }
      } catch { signal.throwIfAborted(); }
    }
    if (!needsHistory(q)) return;
    try { await readHistory(q,cal,signal); } catch { signal.throwIfAborted(); }
  }
  const fmt=x=>x.toFixed(2);
  const pc=x=>fmt(x)+'%';
  const parse=s=>[...new Set(s.trim().split(/[，,、\s]+/).filter(Boolean))];
  const valid=list=>list.length<=100 && list.every(code=>/^[036]\d{5}$/.test(code));
  const query=new URLSearchParams(location.search);
  let codes=parse(query.get('codes') || '');
  if (!valid(codes)) codes=[];
  el('Codes').value=codes.join(',');
  const {ratios}=waveRules;
  let ratio=ratios.includes(+query.get('ratio'))?+query.get('ratio'):78.6;
  let wait=[1,2,3].includes(+query.get('wait'))?+query.get('wait'):2;
  let snapshot,task,session,active=false,lastCheck=0,filter=0,shown=[];
  const tabs=['全部','新启动','等待中','已回踩','已到期'];
  const group=f=>!f.age?1:tabs.indexOf(f.stage);

  function calculator() {
    const sample=!el('Open').value && !el('Close').value;
    const o=sample?10:+el('Open').value, c=sample?11:+el('Close').value;
    const ok=o>0 && c>o && Number.isFinite(c);
    el('Target').textContent=ok?fmt(waveRules.target({o,c},ratio))+' 元':'—';
    el('Formula').textContent=ok?(sample?'示例 · ':'')+fmt(c)+' − ('+fmt(c)+' − '+fmt(o)+') × '+ratio+'%，向下取整到分。':
      '请填写启动阳线价格，收盘价须高于开盘价。';
  }
  function settings() {
    for (const node of el('Ratios').children) node.setAttribute('aria-pressed',+node.value===ratio);
    for (const node of el('Wait').children) node.setAttribute('aria-pressed',+node.value===wait);
    const key='M'+(ratios.indexOf(ratio)+1);
    const [fills,...stats]=waveHistory[key+'-'+wait];
    el('Setting').textContent=key+' · '+ratio+'% · '+wait+' 天';
    el('Sample').textContent='模拟成交 '+fills+'/114 · '+pc(fills/114*100);
    el('Stats').innerHTML=stats.map(([up,n,avg,worst],i)=>
      '<tr><td>'+(2*i+1)+' 天</td><td>'+up+'/'+n+'</td><td>'+pc(100*up/n)+'</td>'+
      '<td class="'+tone(avg)+'">'+pct(avg)+'</td><td class="down">'+pc(worst)+'</td></tr>').join('');
    calculator();
    render();
  }

  function chart({bars,hit:h,f}) {
    const start=h.a-2, series=bars.slice(start);
    const low=Math.min(...series.map(b=>b.l)), high=Math.max(...series.map(b=>b.h));
    const step=Math.min(23,438/series.length);
    const x=i=>20+(i-start)*step, y=p=>28+137*(high-p)/(high-low);
    const dy=y(f.price);
    const marks=[[h.a,bars[h.a].l,'起点'],[h.b,bars[h.b].h,'浪顶'],[h.c,bars[h.c].l,'回调'],[h.i,h.t.c,'启动']];
    const candles=series.map((b,j)=>{
      const color=b.c>=b.o?'#fa838f':'#58cfb3',xx=x(j+start);
      return '<g stroke="'+color+'"><path d="M'+xx+' '+y(b.h)+'V'+y(b.l)+'"/>'+
        '<path stroke-width="'+step*.57+'" d="M'+xx+' '+y(Math.max(b.o,b.c))+'v'+Math.max(1,Math.abs(y(b.o)-y(b.c)))+'"/></g>';
    }).join('');
    const path=marks.map(([i,p])=>x(i)+','+y(p)).join(' ');
    const labels=marks.map(([i,p,label],j)=>'<text x="'+x(i)+'" y="'+(y(p)+(j%2?-10:19))+'" text-anchor="middle">'+label+'</text>').join('');
    return '<svg viewBox="0 0 530 192" role="img" aria-label="数浪日线，金色虚线为回踩价">'+candles+
      '<polyline fill="none" stroke="#99bffa" stroke-width="1.6" points="'+path+'"/>'+
      '<g fill="#c7dfff" font-size="13">'+labels+'</g>'+
      '<path stroke="#f6c378" stroke-dasharray="4 3" d="M0 '+dy+'H465"/>'+
      '<text x="528" y="'+(dy+5)+'" fill="#f6c378" font-size="14" text-anchor="end">'+fmt(f.price)+'</text></svg>';
  }

  function card(r) {
    const {q,bars,hit:h,f,fallback}=r;
    const point=(label,i,v)=>'<span>'+label+' '+bars[i].d.slice(5)+'<b>'+fmt(v)+'</b></span>';
    const note=f.first?f.first.d+' · 第 '+f.elapsed+' 天首次跌穿，模拟价 '+fmt(f.fill):
      !f.age?(snapshot.closed?'下个交易日起跟踪':'等待收盘确认') :
      (f.stage==='已到期'?'期限内未跌穿':'第 '+f.age+' / '+wait+' 个交易日')+(f.touch?' · 仅触价':'');
    return '<div class="wave-hit" data-adjustment="'+(fallback?'0':'1')+'"><div>'+stockButton(q.symbol,q.name)+' <small>'+q.symbol.slice(2)+'</small>'+
      '<p class="'+tone(q.changePercent)+'">'+fmt(q.price)+'　'+pct(q.changePercent)+'</p><small>'+time(q)+(fallback?' · 备用不复权，待复核':' · 前复权')+'</small></div>'+
      '<div><strong>'+f.stage+' · 回踩价 '+fmt(f.price)+'</strong><p>'+note+'</p><small>启动日 '+h.t.d+
      ' · 开 '+fmt(h.t.o)+' / 收 '+fmt(h.t.c)+'</small></div>'+
      '<div><div class="wave-points">'+point('起点',h.a,bars[h.a].l)+point('浪顶',h.b,bars[h.b].h)+
      point('回调',h.c,bars[h.c].l)+point('启动',h.i,h.t.c)+'</div>'+
      '<details data-id="'+q.symbol+h.t.d+'"><summary>查看数浪图与信号依据</summary>'+chart(r)+
      '<p>第 1 浪涨幅 '+pc((bars[h.b].h/bars[h.a].l-1)*100)+' · 第 2 浪回撤 '+pc(h.depth*100)+' · 均量比 '+pc(h.shrink*100)+'</p>'+
      '<p>金叉 '+bars[h.cross].d+' · 启动量 '+fmt(h.multiple)+' 倍 · 收盘位置 '+pc(h.position*100)+'</p>'+
      '<p>突破压力价 '+fmt(h.pressure)+' · 启动日上证 '+fmt(h.session.c)+' · MA20 '+fmt(h.session.ma)+' ↑</p></details></div></div>';
  }
  function render() {
    const s=snapshot;
    const rows=(s?.rows || []).map(r=>({...r,f:waveRules.follow(r.bars,r.hit,s.sessions,ratio,wait,s.closed)}));
    rows.sort((a,b)=>a.f.age-b.f.age || a.q.symbol.localeCompare(b.q.symbol));
    for (const b of el('Tabs').children) {
      const i=+b.value;
      b.setAttribute('aria-pressed',i===filter);
      b.querySelector('b').textContent=s?rows.filter(r=>!i || group(r.f)===i).length:'—';
    }
    shown=rows.filter(r=>!filter || group(r.f)===filter);
    el('Export').disabled=!s?.done || !shown.length || !!task;
    const results=el('Results');
    if (!s) {
      el('Coverage').textContent='首次扫描需加载个股日线，可直接查指定股票。';
      el('Index').textContent='';
      results.textContent='';
      return;
    }
    const m=s.sessions.get(s.date);
    el('Index').textContent=s.date+(s.closed?' 收盘':' 盘中')+' · 上证 '+fmt(m.c)+' · MA20 '+fmt(m.ma)+
      (m.ma>m.prev?' ↑':' ↓')+(m.pass?' · 大盘条件满足':' · 大盘条件未满足');
    el('Coverage').textContent=s.blocked?'最近 4 个交易日均未满足大盘条件，本轮跳过个股扫描。':
      (codes.length?'指定股票':'沪深 A 股')+' · 范围 '+s.total+' · 已核对 '+s.checked+' · 日线缺失 '+s.failed+
      ' · 历史不足 '+s.short+' · 备用不复权 '+s.fallback+' · 报价缺失或延迟 '+s.missing+' · 排除 '+s.excluded;
    const expanded=new Set([...results.querySelectorAll('details[open]')].map(d=>d.dataset.id));
    const misses=!filter?s.misses.map(({q,reason,fallback})=>'<p class="wave-miss" data-adjustment="'+(fallback?'0':'1')+'">'+stockButton(q.symbol,q.name)+
      ' '+q.symbol.slice(2)+'　'+esc(reason)+(fallback?' · 备用不复权，待复核':'')+'</p>').join(''):'';
    const empty=s.done?(filter?'当前阶段暂无信号。':'已核对的股票中，最近 4 个交易日暂无匹配信号。'):
      task?'扫描中，匹配后会在这里显示。':'本轮扫描未完成。';
    results.innerHTML=shown.map(card).join('')+misses+
      (!shown.length && !misses && !s.blocked?'<p class="wave-miss">'+empty+'</p>':'');
    for (const d of results.querySelectorAll('details')) d.open=expanded.has(d.dataset.id);
  }

  function pause() {
    task?.abort();
    task=null;
    el('Meter').hidden=el('Stop').hidden=true;
    if (snapshot) snapshot.done=false;
    status('已暂停 · 仅显示已核对的结果');
    render();
  }

  async function refresh() {
    if (!active || document.hidden || task) return;
    const run=new AbortController(), {signal}=run, meter=el('Meter');
    task=run;
    el('Issue').textContent='';
    el('Stop').hidden=false;
    el('Export').disabled=true;
    status(snapshot?'刷新中 · 下方为上次快照':'正在核对上证指数…');
    try {
      let cal=await calendar(signal);
      signal.throwIfAborted();
      if (session!==cal.date) {
        histories.clear();
        volumes.clear();
        session=cal.date;
        snapshot=null;
        render();
      }
      if (codes.length && Date.now()>=resumeQfq) {
        for (const code of codes) if (histories.get(ticker(code))?.fallback) histories.delete(ticker(code));
      }
      const init=()=>({...cal,sessions:waveRules.market(cal.indexBars),rows:[],misses:[],
        checked:0,failed:0,short:0,fallback:0,missing:0,excluded:0,total:0,done:false});
      let s=init();
      if (![...s.sessions.values()].some(m=>m.age<=3 && m.pass)) {
        s.done=s.blocked=true;
        snapshot=s;
        status('已核对大盘 · '+stockClock(cal.indexAt).slice(11,19)+' 北京时间');
        return;
      }
      const symbols=codes.length?codes.map(ticker):(await universe(cal.date,signal)).filter(v=>/^(1\.6|0\.[03])\d{5}$/.test(v));
      signal.throwIfAborted();
      const start=Date.now();
      async function readQuotes() {
        const {usable,counts}=await quotes(symbols,cal,signal);
        signal.throwIfAborted();
        s.total=symbols.length;
        s.missing=counts.missing+counts.late;
        s.excluded=counts.excluded;
        return usable;
      }
      function assess(q) {
        if (!needsHistory(q)) {s.checked++;return;}
        const {bars,fallback}=histories.get(q.symbol) || {};
        let reason;
        if (!bars || Math.abs(bars.at(-1).c-q.previous)>.011 ||
            bars.slice(-3).some(bar=>bar.d>=cal.prior.at(-3) && !s.sessions.has(bar.d))) {
          s.failed++;
          reason='日线缺失或与昨收不一致';
        } else if (bars.length<125) {
          s.short++;
          reason='不足 126 根有效日线';
        } else {
          s.checked++;
          if (fallback) s.fallback++;
          const series=[...bars,quoteBar(q)];
          const result=waveRules.analyze(series,s.sessions);
          for (const hit of result.hits) s.rows.push({q,hit,bars:series,fallback});
          if (!result.hits.length) reason='近 4 日无启动 · 最新交易日'+result.reason;
        }
        if (reason && codes.length) s.misses.push({q,reason,fallback});
      }
      let usable=await readQuotes(), done=0;
      meter.max=usable.length;
      meter.value=0;
      meter.hidden=false;
      if (usable.some(q=>!histories.has(q.symbol) && needsHistory(q))) {
        snapshot=s;
        render();
      }
      let failures=0;
      await parallel(usable,6,signal,async q=>{
        await prepare(q,cal,signal);
        signal.throwIfAborted();
        const before=s.failed;
        assess(q);
        failures=s.failed>before?failures+1:0;
        meter.value=++done;
        if (snapshot===s && done%100===0) render();
        if (failures>=30) throw new Error('连续 30 只日线不可用，请稍后重试');
      },'核对日线');
      const missing=usable.filter(q=>!histories.has(q.symbol) && needsHistory(q));
      if (missing.length && missing.length<=35) {
        await parallel(missing,3,signal,async q=>{
          await prepare(q,cal,signal);
        },'重试缺失日线');
      }
      if (!cal.closed && Date.now()-start>=25000) {
        cal=await calendar(signal);
        signal.throwIfAborted();
        if (cal.date!==session) throw new Error('交易日切换，请重新扫描');
        s=init();
        usable=await readQuotes();
        const extra=usable.filter(q=>!histories.has(q.symbol) && needsHistory(q));
        if (extra.length) await parallel(extra,4,signal,q=>prepare(q,cal,signal),'更新候选日线');
        usable.forEach(assess);
      } else if (missing.some(q=>histories.has(q.symbol))) {
        s={...init(),total:s.total,missing:s.missing,excluded:s.excluded};
        usable.forEach(assess);
      }
      signal.throwIfAborted();
      s.done=true;
      snapshot=s;
      const timeStamp=stockClock(Math.max(...usable.map(q=>q.at))).slice(11,19);
      status('已完成 · 最新报价 '+timeStamp+' 北京时间');
      if (s.failed+s.missing>0) el('Issue').textContent='本轮仅部分覆盖，缺失或延迟的股票未参与判断。';
      if (s.fallback) el('Issue').textContent+=' 部分股票使用新浪不复权日线，除权除息可能影响判定。';
    } catch (e) {
      if (signal.aborted) return;
      run.abort();
      if (snapshot) snapshot.done=false;
      status(snapshot?'更新未完成 · 下方为旧快照或部分结果':'暂无有效快照');
      el('Issue').textContent=(e.message==='Failed to fetch'?'行情接口连接失败，请检查网络':e.message)+'。可重新扫描或查指定股票。';
    } finally {
      if (task===run) {
        task=null;
        lastCheck=Date.now();
        meter.hidden=el('Stop').hidden=true;
        render();
      }
    }
  }
  function start(list) {
    pause();
    codes=list;
    el('Codes').value=list.join(',');
    snapshot=null;
    filter=0;
    render();
    refresh();
  }
  el('Scope').onsubmit=e=>{
    e.preventDefault();
    const list=parse(el('Codes').value);
    if (!list.length || !valid(list)) {
      el('Issue').textContent='请输入 1～100 个沪深 A 股六位代码，以逗号或空格分隔。';
      return;
    }
    start(list);
  };
  el('All').onclick=()=>start([]);
  el('Stop').onclick=()=>{el('Auto').checked=false;pause();};
  el('Copy').onclick=async()=>{
    const url=new URL('?view=wave&ratio='+ratio+'&wait='+wait,location.href);
    if (codes.length) url.searchParams.set('codes',codes.join(','));
    try {
      await navigator.clipboard.writeText(url.href);
      el('Copy').textContent='已复制';
      setTimeout(()=>{el('Copy').textContent='复制网址';},2000);
    } catch { window.prompt('复制带有当前设置和扫描范围的网址',url.href); }
  };
  el('Export').onclick=()=>{
    if (!snapshot?.done || task || !shown.length) return;
    const lines=[['交易日','行情时间','代码','名称','现价','启动日','阶段','回踩比例','等待上限','回踩价','首次跌穿','模拟价','第1浪起点','第1浪顶','第2浪低点','MACD金叉','启动量倍数','启动收盘位置','日线口径']];
    for (const {q,bars,hit:h,f,fallback} of shown) lines.push([snapshot.date,time(q),q.symbol.slice(2),q.name,q.price,
      h.t.d,f.stage,ratio+'%',wait,fmt(f.price),f.first?.d,f.fill,bars[h.a].d,bars[h.b].d,bars[h.c].d,
      bars[h.cross].d,fmt(h.multiple),pc(h.position*100),fallback?'备用不复权，待复核':'前复权']);
    const cell=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download='第3浪回踩-'+snapshot.date+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  function buttons(id,values,label,click) {
    values.forEach((v,i)=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='dash-button';
      button.value=v;
      button.innerHTML=label(v,i);
      button.onclick=()=>click(v);
      el(id).append(button);
    });
  }
  buttons('Ratios',ratios,(v,i)=>'<small>M'+(i+1)+'</small>'+v+'%',v=>{ratio=v; settings();});
  buttons('Wait',[1,2,3],v=>v+' 天',v=>{wait=v;settings();});
  buttons('Tabs',[0,1,2,3,4],v=>tabs[v]+' <b>—</b>',v=>{filter=v;render();});
  el('Open').oninput=el('Close').oninput=calculator;
  el('Auto').onchange=()=>{if (el('Auto').checked) refresh();};
  document.addEventListener('visibilitychange',()=>{
    if (!active || !el('Auto').checked) return;
    if (document.hidden && task) pause();
    else if (!document.hidden) refresh();
  });
  setInterval(()=>{
    if (!active || !el('Auto').checked || Date.now()-lastCheck<30000) return;
    const now=stockClock(), clock=now.slice(11,16);
    if (stockMarketOpen(now) || (clock>='15:00' && clock<='15:10' && !snapshot?.closed)) refresh();
  },3000);
  return {
    open() {
      active=true;
      document.querySelector('[data-open-view="wave"]').scrollIntoView({block:'nearest',inline:'nearest'});
      settings();
      refresh();
    },
    leave() {active=false;if (task) pause();}
  };
}
