'use strict';

function createSingleRecent(root,{esc,stockClock},stock,percent) {
  const by=id=>root.querySelector('#v41'+id);
  let feed,waiting=false,span=5,interval,loading=false,live=false;
  const price=x=>Number.isFinite(x)?x.toFixed(2):'—';
  const bands=r=>r.bands.map(([a,b])=>a===b?price(a):price(a)+'–'+price(b)).join(' 或 ');
  root.innerHTML=`
    <div class="dash-card-head"><h3>V4.1 · 沪深主板</h3><span id="v41Time" class="dash-muted" role="status">正在读取收盘数据…</span></div>
    <div class="v41-bar">
      <div class="v41-toggle" role="group" aria-label="V4.1 信号状态">
        <button id="v41Recent" aria-pressed="true">最新信号</button><button id="v41Watch" aria-pressed="false">底背离待确认</button>
      </div>
      <input id="v41Find" type="search" placeholder="股票名称或代码" aria-label="搜索 V4.1 股票">
    </div>
    <div id="v41Windows" class="v41-toggle" role="group" aria-label="最近交易日">${[5,10,20].map(n=>`<button data-days="${n}" aria-pressed="${span===n}">近 ${n} 日</button>`).join('')}</div>
    <label id="v41Scope" hidden><input type="checkbox" id="v41Near"> 只看次日有理论触发价的股票</label>
    <p id="v41Summary" class="dash-muted"></p>
    <div id="v41List" class="sc-scroll"></div>
    <details id="v41Help"><summary>如何理解触发价和剩余天数</summary>
      <p>只跟踪已确认 MACD 水下底背离、仍在等待首次三线开花的股票。确认当天起至后 10 根有效日线均可触发，剩余天数不含今天，停牌不扣天。跌破背离低点或出现相反背离即失效，新背离重新计时。首次开花即结束观察，其他条件未通过也不保留。</p>
      <p>按下一交易日无除权、主板普通股涨跌幅 ±10% 的假设，逐分试算收盘价。区间同时检查均线排列、方向、间距、MA5 乖离、BBI 和带宽，并要求在可能的高低价下 CCI84 有机会通过。若无可行价，后续交易日重新计算。</p>
      <p>实际高低价会改变 CCI，最低价不能跌破背离低点。换手率、成交额、行业与个股排名也要在当日收盘复核。价格区间仅供观察，触及不代表信号成立。</p>
    </details>
    <div id="v41Source" class="dash-muted"></div>`;
  function info(r) {
    return `背离确认 ${esc(r.setup)}　低点 ${price(r.floor)} 元　两低点相隔 ${r.interval} 根日线　绿柱峰值比 ${percent(r.decay)}<br>
      换手 ${price(r.turn)}%　行业排名 ${percent(r.hot)}（前 50%）　个股行业内排名 ${percent(r.rsrank)}（前 1/3）${r.estimated?'　含估算数据':''}`;
  }
  function watchCard(r) {
    const band=bands(r);
    return `<div class="v41-row">
      <div class="v41-stock">${stock(r)}<small>收盘 ${price(r.c)} 元</small></div>
      <div><small>次日预计触发价 · 收盘</small><b class="${band?'v41-good':''}">${band?band+' 元':'暂无可行价'}</b></div>
      <div><small>剩余观察</small><b class="${r.left<=2?'sc-warn':''}">${r.left} 个交易日</b></div>
      <div class="v41-lacks"><small>本次收盘还差</small>${esc(r.missing.join('、')||'等待首次开花确认')}</div>
      <details><summary>查看确认条件</summary><p>${info(r)}<br>MA5 / 10 / 20　${[r.m5,r.m10,r.m20].map(x=>x.toFixed(3)).join(' / ')}　BBI ${r.bb.toFixed(3)}<br>
        ${r.blocked?esc(r.blocked)+'。':!band?'按当前涨跌幅与技术条件，下一交易日无可行收盘价。':''}
        次日（最高价 + 最低价 + 收盘价）÷ 3 须高于约 ${r.typical.toFixed(4)} 元，且近 10 日有 CCI84 上穿零轴。
        日内低点须守住背离低点，收盘再核对换手、成交额和两项排名。</p></details></div>`;
  }
  function signalCard(r) {
    return `<div class="v41-row">
      <div class="v41-stock">${stock(r)}<small>信号日收盘 ${price(r.c)} 元</small></div>
      <div><small>信号日</small><b class="v41-good">${esc(r.date)}</b></div>
      <div><small>底背离确认</small><b>${esc(r.setup)}</b></div>
      <div class="v41-lacks"><small>行业排名 / 行业内排名</small>${percent(r.hot)} / ${percent(r.rsrank)}</div>
      <details><summary>查看入选依据</summary><p>${info(r)}<br>首次三线开花，收盘位于 MA5 至 1.08 倍 MA5 之间，MA3 上行。CCI84 为正且近 10 日上穿零轴。收盘高于上行 BBI，带宽扩大，20 日均成交额为正。</p></details></div>`;
  }
  function render() {
    by('Windows').hidden=waiting;by('Scope').hidden=!waiting;
    by('Recent').setAttribute('aria-pressed',String(!waiting));by('Watch').setAttribute('aria-pressed',String(waiting));
    if(!feed)return;
    for(const btn of root.querySelectorAll('[data-days]')){
      const n=+btn.dataset.days;
      btn.setAttribute('aria-pressed',String(n===span));
      btn.textContent='近 '+n+' 日 · '+singleRules.windowRows(feed,n).length;
    }
    by('Watch').textContent='底背离待确认 · '+feed.watch.length;
    const q=by('Find').value.trim().toUpperCase();
    const rows=(waiting?feed.watch:singleRules.windowRows(feed,span)).filter(r=>
      (r.code+r.name).toUpperCase().includes(q) && (!waiting || !by('Near').checked || r.bands.length));
    const count=feed.watch.filter(r=>r.bands.length).length;
    by('Summary').textContent=waiting?
      '共 '+feed.watch.length+' 只在观察，'+count+' 只次日有理论价格区间。按距区间的幅度排序，仍需收盘确认。显示 '+rows.length+' 只。':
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
  by('Recent').onclick=()=>{waiting=false;render();};
  by('Watch').onclick=()=>{waiting=true;render();};
  by('Find').oninput=render;by('Near').onchange=render;
  for(const btn of root.querySelectorAll('[data-days]')) btn.onclick=()=>{span=+btn.dataset.days;render();};
  function leave(){
    clearInterval(interval);
    document.removeEventListener('visibilitychange',refresh);
  }
  return {
    open(){leave();refresh();interval=setInterval(refresh,600000);document.addEventListener('visibilitychange',refresh);},
    leave,
    scan(value){
      if(value.board<2800 || value.groups<40 || value.fail+value.counts.missing+value.counts.late>value.total*.03)return;
      accept({...value.v41,note:'手动扫描结果。历史换手及成交额可能使用估算值，按当前非 ST 名单回看。'},true);
    }
  };
}
