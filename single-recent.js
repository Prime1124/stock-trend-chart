'use strict';

function createSingleRecent(root,{esc,stockClock},stock,percent) {
  const by=id=>root.querySelector('#v41'+id);
  let v61=new URLSearchParams(location.search).get('pool')==='v61';
  let custom=new URLSearchParams(location.search).get('pool')==='filter';
  let early=new URLSearchParams(location.search).get('pool')==='early';
  let feed,waiting=new URLSearchParams(location.search).get('pool')==='watch',span=5,interval,loading=false,live=false;
  const price=x=>Number.isFinite(x)?x.toFixed(2):'—';
  const bands=r=>r.bands.map(([a,b])=>a===b?price(a):price(a)+'–'+price(b)).join(' 或 ');
  const rate=([hits,total])=>percent(hits/total);
  const sample=([hits,total])=>hits.toLocaleString('zh-CN')+' / '+total.toLocaleString('zh-CN');
  root.innerHTML=`
    <div class="dash-card-head"><h3>V4.1 / V6.1 · 沪深主板</h3><span id="v41Time" class="dash-muted" role="status">正在读取收盘数据…</span></div>
    <div class="v41-bar">
      <div class="v41-toggle" role="group" aria-label="信号状态">
        <button id="v41Recent" aria-pressed="true">最新信号</button><button id="v41Watch" aria-pressed="false">底背离待确认</button>
        <button id="v41Early" aria-pressed="false">底背离提前预警</button>
        <button id="v41V61" aria-pressed="false">V6.1 提前选股</button>
        <button id="v41Filter" aria-pressed="false">条件选股</button>
      </div>
      <input id="v41Find" type="search" placeholder="股票名称或代码" aria-label="搜索股票">
    </div>
    <div id="v41V61Tools" hidden></div>
    <div id="v41Criteria" hidden></div>
    <div id="v41Ahead" hidden></div>
    <div id="v41Windows" class="v41-toggle" role="group" aria-label="最近交易日">${[5,10,20].map(n=>`<button data-days="${n}" aria-pressed="${span===n}">近 ${n} 日</button>`).join('')}</div>
    <div id="v41Tools" hidden>
      <div class="v41-bar">
        <select id="v41Sort" aria-label="观察池排序"><option value="score">触发评分从高到低</option><option value="distance">原排序 · 距触发价最近</option><option value="expiry">剩余天数最少</option></select>
        <label id="v41Scope"><input type="checkbox" id="v41Near"> 只看次日有理论触发价的股票</label>
      </div>
      <details class="v41-study">
        <summary>首次入池触发率 3.82% · 查看评分分档和回测</summary>
        <p>2016 年 1 月至 2026 年 11 月，沪深主板有 22,620 次可完整跟踪的入池，其中 864 次在同一次底背离的剩余观察期内正式触发 V4.1。未满 10 根后续日线的 604 次未纳入。首次开花即结束，新的底背离另算一次。</p>
        <p>评分按训练期观察记录的相对位置分为 1–100 分。分档触发率按 2024 年至 2026 年 11 月的留出样本计算，同一股票连续观察多日会贡献多条记录。分数相同按模型原始值排序。CCI 距离按当日收盘价相对最近 83 日典型价均值估计。</p>
        <div class="sc-scroll"><table><thead><tr><th>评分</th><th>触发 / 观察日记录</th><th>触发率</th></tr></thead>
          <tbody>${[3,2,1,0].map(i=>`<tr><td>${['1–40','41–70','71–90','91–100'][i]}</td><td>${sample(v41Score.bands[i])}</td><td>${rate(v41Score.bands[i])}</td></tr>`).join('')}</tbody></table></div>
        <p>2016–2021 年训练带正则化的逻辑回归，2022–2023 年验证。2024 年起有 646 天可作全池同日对比，评分第一名触发 124 次（19.20%），原排序第一名 113 次（17.49%）。按同一底背离去重后分别为 18.73% 和 18.96%。两种排序的差异尚不稳定。</p>
        <p>仅使用当日及此前数据。行业采用当时已公布的分类，部分年份缺少更新。↑ 和 ↓ 表示相对训练均值对评分的正、负贡献。评分只改变观察顺序，不改变 V4.1 条件。</p>
      </details>
    </div>
    <p id="v41Summary" class="dash-muted"></p>
    <div id="v41List" class="sc-scroll"></div>
    <details id="v41Help"><summary>如何理解触发价和剩余天数</summary>
      <p>只跟踪已确认 MACD 水下底背离、仍在等待首次三线开花的股票。确认当天起至后 10 根有效日线均可触发，剩余天数不含今天，停牌不扣天。跌破背离低点或出现相反背离即失效，新背离重新计时。首次开花即结束观察，其他条件未通过也不保留。</p>
      <p>按下一交易日无除权、主板普通股涨跌幅 ±10% 的假设，逐分试算收盘价。区间同时检查均线排列、方向、间距、MA5 乖离、BBI 和带宽，并要求在可能的高低价下 CCI84 有机会通过。若无可行价，后续交易日重新计算。</p>
      <p>实际高低价会改变 CCI，最低价不能跌破背离低点。换手率、成交额、行业与个股排名也要在当日收盘复核。价格区间仅供观察，触及不代表信号成立。</p>
    </details>
    <div id="v41Source" class="dash-muted"></div>`;
  const panel61=createV61Panel(by,{stock,esc,price});
  const filterPanel=createConditionPanel(by,{stock,esc});
  const ahead=createWarningPanel(by,{esc,stock,price,percent});
  function info(r) {
    return `背离确认 ${esc(r.setup)}　低点 ${price(r.floor)} 元　两低点相隔 ${r.interval} 根日线　绿柱峰值比 ${percent(r.decay)}<br>
      换手 ${price(r.turn)}%　行业排名 ${percent(r.hot)}（前 50%）　个股行业内排名 ${percent(r.rsrank)}（前 1/3）${r.estimated?'　含估算数据':''}`;
  }
  function watchCard(r) {
    const band=bands(r), s=r.rating;
    return `<div class="v41-row">
      <div class="v41-rating">
        ${s?`<span>全池第 ${s.rank} 名</span><strong>${s.score} 分</strong><span>${s.band} 分档历史触发率 <b>${rate(s.group)}</b></span>
        ${s.noSector?'<span class="sc-warn">行业排名缺失，按中性估分</span>':''}`:'数据不全，暂不评分'}
      </div>
      <div class="v41-stock">${stock(r)}<small>收盘 ${price(r.c)} 元</small></div>
      <div><small>次日预计触发价 · 收盘</small><b class="${band?'v41-good':''}">${band?band+' 元':'暂无可行价'}</b></div>
      <div><small>剩余观察</small><b class="${r.left<=2?'sc-warn':''}">${r.left} 个交易日</b></div>
      <div class="v41-lacks"><small>本次收盘还差</small>${esc(r.missing.join('、')||'等待首次开花确认')}</div>
      <details><summary>查看评分依据与确认条件</summary>
        ${s?`<p>主要评分因素　${s.drivers}<br>同分档触发 ${sample(s.group)}（留出期）。全期剩余 ${r.left} 天时触发 ${sample(s.remaining)}，占 ${rate(s.remaining)}。两项统计口径不同，不能相乘。</p>`:''}
        <p>${info(r)}<br>MA5 / 10 / 20　${[r.m5,r.m10,r.m20].map(x=>x.toFixed(3)).join(' / ')}　BBI ${r.bb.toFixed(3)}<br>
        ${r.blocked?esc(r.blocked)+'。':!band?'按当前涨跌幅与技术条件，下一交易日无可行收盘价。':''}
        次日（最高价 + 最低价 + 收盘价）÷ 3 须高于约 ${r.typical.toFixed(4)} 元，且近 10 日有 CCI84 上穿零轴。
        日内低点须守住背离低点，收盘再核对换手、成交额和两项排名。</p></details></div>`;
  }
  function signalCard(r) {
    const chart=feed.v61?.latest?.[r.code];
    return `<div class="v41-row">
      <div class="v41-stock">${stock(r)}<small>信号日收盘 ${price(r.c)} 元</small></div>
      <div><small>信号日</small><b class="v41-good">${esc(r.date)}</b></div>
      <div><small>底背离确认</small><b>${esc(r.setup)}</b></div>
      <div class="v41-lacks"><small>行业排名 / 行业内排名</small>${percent(r.hot)} / ${percent(r.rsrank)}</div>
      ${chart?'<div class="v61-inline"><small>最近 20 根均线走势 · 截至 '+esc(chart.dates.at(-1))+' · 涨跌对比前一日</small>'+panel61.trends(chart)+'</div>':''}
      <details><summary>查看入选依据</summary><p>${info(r)}<br>首次三线开花，收盘位于 MA5 至 1.08 倍 MA5 之间，MA3 上行。CCI84 为正且近 10 日上穿零轴。收盘高于上行 BBI，带宽扩大，20 日均成交额为正。</p></details></div>`;
  }
  function render() {
    by('V61Tools').hidden=!v61;
    by('V61').setAttribute('aria-pressed',String(v61));
    by('Criteria').hidden=!custom;
    by('Filter').setAttribute('aria-pressed',String(custom));
    by('Windows').hidden=waiting||early||custom||v61;by('Ahead').hidden=!early;
    by('Help').hidden=early||custom||v61;by('Early').setAttribute('aria-pressed',String(early));by('Tools').hidden=!waiting;
    by('Recent').setAttribute('aria-pressed',String(!waiting&&!early&&!custom&&!v61));by('Watch').setAttribute('aria-pressed',String(waiting));
    if(!feed)return;
    for(const btn of root.querySelectorAll('[data-days]')){
      const n=+btn.dataset.days;
      btn.setAttribute('aria-pressed',String(n===span));
      btn.textContent='近 '+n+' 日 · '+singleRules.windowRows(feed,n).length;
    }
    by('Watch').textContent='底背离待确认 · '+feed.watch.length;
    if(v61){panel61.render(feed);return;}
    if(custom){filterPanel.render(feed);return;}
    if(early){ahead.render(feed);return;}
    const q=by('Find').value.trim().toUpperCase();
    const rows=(waiting?v41Score.order(feed.watch,by('Sort').value):singleRules.windowRows(feed,span)).filter(r=>
      (r.code+r.name).toUpperCase().includes(q) && (!waiting || !by('Near').checked || r.bands.length));
    const count=feed.watch.filter(r=>r.bands.length).length;
    by('Summary').textContent=waiting?
      '共 '+feed.watch.length+' 只在观察，'+count+' 只次日有理论价格区间。评分仅表排序，100 分也不保证触发。仅统计信号触发，不预测盈亏。显示 '+rows.length+' 只。':
      feed.dates.at(-span)+' 至 '+feed.date+' · '+span+' 个交易日 · '+rows.length+' 次信号。列出全部 V4.1 入选股，不限每日一只。';
    by('List').innerHTML=rows.length?rows.map(waiting?watchCard:signalCard).join(''):
      '<p class="sc-result">'+(q?'没有匹配的股票。':waiting?'暂无符合条件的观察股。':'本时段未出现 V4.1 信号。')+'</p>';
    by('List').scrollTop=0;
    by('Source').textContent='有效主板 '+feed.board+' 只 · '+feed.groups+' 个行业。'+feed.note;
  }
  function status(error=false){
    const stale=feed && feed.date<stockClock().slice(0,10);
    by('Time').textContent=feed?(live?'联网试算 · ':'')+feed.date+' 收盘'+(error?' · 刷新失败，保留上次数据':stale?' · 暂无更新的收盘数据':''):
      '收盘数据暂不可用，请稍后刷新。';
  }
  function accept(data,manual=false) {
    if(!data || !Array.isArray(data.watch) || !Array.isArray(data.signals) ||
       data.dates?.length!==20 || data.date!==data.dates.at(-1) || !data.board || !data.groups) throw Error('数据不完整');
    if(!feed || feed.date<data.date || (live && feed.date===data.date && !manual)){
      feed=data;live=manual;render();
    }
    status();
  }
  async function refresh(){
    if(loading || document.hidden)return;
    loading=true;
    try{
      const res=await fetch('./single-v41.json?t='+Math.floor(Date.now()/300000),{cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!res.ok)throw Error();
      accept(await res.json());
    }catch{status(true);}
    finally{loading=false;}
  }
  function switchMode(mode){
    v61=mode==='V61';custom=mode==='Filter';early=mode==='Early';waiting=mode==='Watch';by('Find').value='';render();
  }
  for(const id of ['Recent','Watch','Early','Filter','V61'])by(id).onclick=()=>switchMode(id);
  by('Find').oninput=render;by('Near').onchange=render;by('Sort').onchange=render;
  render();
  for(const btn of root.querySelectorAll('[data-days]')) btn.onclick=()=>{span=+btn.dataset.days;render();};
  function leave(){
    clearInterval(interval);
    document.removeEventListener('visibilitychange',refresh);
  }
  return {
    query(){return v61?panel61.query():custom?filterPanel.query():early?ahead.query():waiting?'&pool=watch':'';},
    open(){leave();refresh();interval=setInterval(refresh,600000);document.addEventListener('visibilitychange',refresh);},
    leave,
    scan(value){
      if(value.board<2800 || value.groups<40 || value.fail+value.counts.missing+value.counts.late>value.total*.03)return;
      accept({...value.v41,note:'手动扫描结果。历史换手及成交额可能使用估算值，按当前非 ST 名单回看。'},true);
    }
  };
}
