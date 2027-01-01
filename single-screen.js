'use strict';

function createSingleScreen(sources) {
  const {esc,stockButton}=sources, root=document.getElementById('marketSingle');
  const by=id=>document.getElementById('sc'+id);
  const {versions,decide,excluded}=singleRules;
  const labels=['核心精选','精选 + 二次启动','过热过滤 + 二次启动','过热过滤对照'];
  const outcomes={up:'先涨 5%',down:'先跌 5%',none:'未触及',both:'同日双触'};
  const percent=n=>Number.isFinite(n)?(n*100).toFixed(2)+'%':'—';
  const stock=r=>stockButton((r.code[0]==='6'?'1.':'0.')+r.code,r.name||r.code)+' <span class="dash-muted">'+r.code+'</span>';
  let recent,version=versions[0], archive, pending, controller, snapshot, rows=[], initialized=false;
  const scan=createSingleScan(sources,msg=>{
    by('Status').textContent=msg;
    const nums=msg.match(/(\d+) \/ (\d+)$/);
    if(nums){by('Progress').max=+nums[2];by('Progress').value=+nums[1];}
    else by('Progress').removeAttribute('value');
  });
  function init(){
    root.innerHTML=`
      <div class="dash-heading"><div><h2 id="singleTitle">单仓精选</h2>
        <p class="dash-muted">沪深主板 · 收盘确认 · 交易日 16:30 左右自动更新 V4.1（北京时间）</p></div>
        <div class="dash-actions"><button class="dash-button" id="scLink">复制本版网址</button>
        <button class="dash-button dash-primary" id="scScan">扫描最新收盘</button></div></div>
      <article id="scRecent" class="dash-card"></article>
      <h3>进阶版本 · 每版每日最多一只</h3>
      <div class="sc-tabs" role="group" aria-label="策略版本">${versions.map((v,i)=>`<button data-version="${v}"><b>${v}</b><span>${labels[i]}</span></button>`).join('')}</div>
      <article class="dash-card">
        <div class="dash-card-head"><h3 id="scTitle">盘后筛选</h3><span class="dash-muted" id="scTime"></span></div>
        <div id="scMode"></div>
        <progress id="scProgress" class="sc-progress" aria-label="行情读取进度" hidden></progress>
        <p class="sc-status" role="status" id="scStatus">准备中…</p><div id="scResult"></div>
        <p class="dash-muted">按需读取沪深市场日线，首次扫描可能需要数分钟。切换版本复用同一次扫描，离开本页将中止读取。仅供观察，不自动下单。</p>
      </article>
      <article class="dash-card">
        <div class="dash-card-head"><h3 id="scHist">历史回测</h3><span class="dash-muted">2016-01 至 2026-11-30 · 单仓模拟</span></div>
        <div id="scStats" class="sc-stats"></div>
        <p id="scInfo" class="dash-muted"></p>
      </article>
      <article class="dash-card">
        <div class="dash-card-head"><h3 id="scCount">历史信号</h3>
          <div class="dash-actions"><input type="search" aria-label="按代码、名称或日期查找" placeholder="代码、名称或日期" id="scQuery">
          <select id="scFilter" aria-label="筛选历史信号"><option value="">全部信号</option><option value="core">底背离</option>
          <option value="m">二次启动</option><option value="up">先涨 5%</option><option value="down">先跌 5%</option><option value="none">未触及</option><option value="bought">模拟买入</option></select>
          <button class="dash-button" id="scExport">导出 CSV</button></div></div>
        <p class="dash-muted">下表为回测记录。点击「依据」查看当时的筛选条件，点击股票名称打开个股推演。</p>
        <div class="sc-scroll" id="scRows"></div>
      </article>
      <article class="dash-card">
      <details><summary>选股规则与同日优先级</summary>
        <p><b>V4.1 底背离</b>　MACD（12、26、9）两段绿柱间有红柱。两个价格低点相隔 10–30 根日线，低点当天 DIF 和 DEA 都为负。第二段股价创新低，绿柱绝对峰值比 ≤ 80%。首根红柱确认当日至其后第 10 根内，首次出现 MA5 ＞ MA10 ＞ MA20，三线均上行且 MA5 与 MA20 间距扩大。再破低点、顶背离或新背离终止原观察。</p>
        <p>开花日满足 MA5 ＜ 收盘价 ＜ 1.08 × MA5，MA3 上行，换手 ≤ 20%，20 日均成交额为正。CCI84 为正且最近 10 日上穿过零轴。收盘高于上行的 BBI（3、6、12、24 日均线均值），中轨 11 日标准差扩大。行业近 5 日涨幅中位数排前半，个股近 5 日行业内排前 1/3。</p>
        <p><b>V4.2 优先</b>　行业前 25%，个股行业内前 20%。主板收盘高于 MA20 的比例在 30%–70% 间且高于 3 日前。最低价 ≤ MA5 × 1.005，收盘不低于日内中点。换手 3%–10% 优先，再选 20 日均成交额更大、代码更小的股票。</p>
        <p><b>V4.3 补选</b>　当天没有 V4.2 才从 V4.1 补选。市场广度 ＞ 50%，行业前 20%，个股行业内前 15%。个股排名分位更小者优先，再按代码升序。只过滤当天第一名，排除后不取第二名。</p>
        <p><b>A 与 B</b>　A 排除信号日高开 ≥ 2% 的首选。B 仅在绿柱比 ≤ 25%、20 日涨幅 ≥ 8%、行业前 10% 同时满足时排除。两者独立执行。</p>
        <p><b>V5.1 补充路径</b>　A 或 B 无首选时才启用。跟踪跌破前 5–40 个交易日内最近的完整 V4.3 首选，之后到跌破前最高收盘涨幅 ≥ 10%。跌破前 10 日有至少 7 天不低于 MA10。前一日收盘 ＞ MA10 ＞ MA20，MA10 高于前日，MA20 高于 5 日前。</p>
        <p>收盘跌破 MA10 后，最低价曾在 MA20 上下 2% 以内。回调收盘和最低价分别不低于 MA20 的 98% 和 96%。触及后含当天，收复前至少一次收回 MA20 并收在日内上半区。跌破后 1–8 日首次收复 MA10，当天收盘高于 MA20 和昨收，不创新低，MA20 高于 5 日前，换手 ≤ 20%。从跌破前 21 日至收复日需要连续有效日线。</p>
        <p>每个原信号只用首次合格形态，收复日要求上证指数高于 MA60，MA60 高于 5 日前。按跌破前一日 20 日涨幅的主板排名分位升序，再按确认日 20 日均成交额降序、代码升序。大盘条件只用于这条补充路径。</p>
      </details>
      <details><summary>数据口径、成交限制与回测风险</summary>
        <p>盘后扫描用新浪目录、腾讯快照及前复权日线，东方财富补充成交额和换手。行业按 2026-09-30 公布的大类表，沪深各板至少 10 只有效股票才参与行业排名。主板广度仅统计有 20 根日线的非 ST 主板股。新上市未匹配行业的股票不进入行业排名。</p>
        <p>联网结果为试算。以当前非 ST 名单回看近期，最多读取 320 根主板日线，可能受历史 ST、复权、停牌、行业变动、行情缺失影响。历史成交额缺失时按量乘收盘价估算，历史换手缺失时按当日换手和成交量比例估算。请核对覆盖提示。历史回测采用当时已公布的分类和历史交易状态，未用在线估算值。</p>
        <p>收盘筛选不读取账户持仓。回测空仓才买，次日开盘涨停、停牌、ST 或未高于背离低点或回调低点则放弃。当日触及 −5% 后在下一可卖日开盘处理，第 2 日起允许止盈。开盘越界按开盘，日内双触止损优先，最迟第 10 个交易日收盘退出。跌停、停牌可能延迟退出。单边滑点 0.05%、佣金 0.025%，另计过户费及卖出印花税。</p>
        <p>选股成功率按有效首选中先到 +5% 的比例计算，买入日记下跌风险，第 2 日起计上行，双触不明或到期未达均不计成功。交易胜率仅计算实际模拟平仓净盈利。最大回撤用每日收盘净值，未反映全部盘中风险。历史样本已经多次研究，未来结果可能不同。</p>
      </details></article>`;
    recent=createSingleRecent(by('Recent'),sources,stock,percent);
    const preset=new URLSearchParams(location.search).get('version');
    if(versions.includes(preset)) version=preset;
    by('Query').oninput=table;by('Filter').onchange=table;by('Export').onclick=download;
    by('Scan').onclick=run;
    by('Link').onclick=async()=>{
      const pool=by('Recent').querySelector('#v41Watch').getAttribute('aria-pressed')==='true'?'&pool=watch':'';
      const url=new URL('?view=single&version='+version+pool,location.href).href;
      try{await navigator.clipboard.writeText(url);by('Link').textContent='已复制';setTimeout(()=>by('Link').textContent='复制本版网址',2000);}
      catch{window.prompt('复制策略网址',url);}
    };
    root.addEventListener('click',e=>{
      const button=e.target.closest('[data-version]'), detail=e.target.closest('[data-detail]');
      if(button){version=button.dataset.version;render();}
      if(detail){
        const tr=detail.closest('tr').nextElementSibling;
        tr.hidden=!tr.hidden;detail.setAttribute('aria-expanded',String(!tr.hidden));
      }
    });
    initialized=true;
  }
  function reason(r) {
    if(r.restart) return '二次启动 M · 原首选 '+r.seed+'，期间最高收盘涨幅 '+percent(r.gain)+'，'+r.setup+
      ' 跌破 MA10，'+r.touch+' 回踩 MA20，回调低点 '+r.floor.toFixed(2)+' 元。确认日重新站上 MA10，'+(r.up?'大盘条件通过。':'大盘条件未通过。');
    const path=r.path || (r.hot<=.25 && r.rsrank<=.2 && r.br>=.3 && r.br<=.7 && r.b3>0 && r.low5<=.005 && r.loc>=.5?'V4.2 优先':'V4.3 补选');
    return path+' · '+r.setup+' 确认底背离，绿柱峰值比 '+percent(r.decay)+'，行业前 '+percent(r.hot)+
      '，个股行业内前 '+percent(r.rsrank)+'，主板广度 '+percent(r.br)+'，开盘缺口 '+percent(r.gap)+'，20 日涨幅 '+percent(r.r20)+
      '，换手 '+r.turn.toFixed(2)+'%。'+(r.floor?' 背离低点 '+r.floor.toFixed(2)+' 元。':'');
  }
  function result(){
    if(!snapshot){by('Time').textContent='';by('Result').innerHTML='';return;}
    const {first,restarts,trend,seedCount,pool,date,board,groups,fail,read,total,estimated,unmapped,fallback,counts}=snapshot;
    const chosen=decide(version,first,restarts[0]), skip=excluded(first,version);
    const isV5=version.startsWith('V5.');
    by('Time').textContent=date+' 收盘 · 联网试算';
    by('Result').innerHTML=`<div class="sc-result ${chosen?'match':''}">
      <strong>${chosen?'收盘候选　'+stock(chosen):'本次试算未选出股票'}</strong>
      ${skip?`<p>原首选 ${stock(first)} 已排除，${skip}。</p>`:''}
      ${chosen?`<p>${esc(reason(chosen))}</p><p class="sc-warn">次日开盘需高于 ${chosen.floor.toFixed(2)} 元，并排除停牌、ST 及开盘涨停。已有持仓时跳过。</p>`:''}
      <p>主板广度 ${percent(snapshot.br)}　·　V4.1 候选 ${pool.length} 只　·　有效行业 ${groups} 个</p>
      ${isV5?`<p>上证 ${trend.close.toFixed(2)}　MA60 ${trend.ma.toFixed(2)}　5 日前 MA60 ${trend.prior.toFixed(2)}。大盘${trend.up?'通过':'未通过'}，跟踪 ${seedCount} 只，二次启动形态 ${restarts.length} 只。</p>`:''}
      <p class="dash-muted">目录 ${total} 只，已读 ${read} 只，主板有效 ${board} 只。剔除 ${counts.excluded} 只，快照缺失或延迟 ${counts.missing+counts.late} 只，日线缺失 ${fail} 只，行业未匹配 ${unmapped} 只。</p>
      ${estimated||fallback||fail||counts.missing||counts.late||unmapped?`<p class="sc-warn">${fallback?'使用行业表替代在线目录。':''}${estimated?estimated+' 只股票涉及量额或换手估算。':''}存在数据限制，排名可能变化，请复核。</p>`:''}</div>`;
  }
  function render(){
    for(const btn of root.querySelectorAll('[data-version]')) btn.setAttribute('aria-pressed',String(btn.dataset.version===version));
    by('Title').textContent=version+' · 盘后筛选';
    by('Mode').textContent=(version.endsWith('A')?'排除信号日高开 ≥ 2% 的首选。':'排除绿柱比 ≤ 25%、20 日涨幅 ≥ 8% 且行业前 10% 的首选。')+
      (version.startsWith('V5.')?'原版无信号时，检查大盘上升期的二次启动。':'每日仅取原版首选。');
    if(!archive)return;
    const [w,n,win,total,annual,draw]=archive.stats[version];
    by('Hist').textContent=version+' · 历史回测';
    by('Stats').innerHTML=[['选股成功率',percent(w/n)],['有效信号',n+' 次'],['单仓胜率',percent(win/total)],['年化收益率',percent(annual)],['最大回撤',percent(-draw)]]
      .map(([label,v])=>`<span>${label}<strong>${v}</strong></span>`).join('');
    by('Info').textContent=w+' / '+n+' 次首选先涨，'+win+' / '+total+' 笔模拟平仓盈利。'+
      (version.startsWith('V5.')?'二次启动仅新增 11 次，成功 7 次，其中 2024 年以来 4 次均成功。':'')+
      (version==='V5.1-B'?'单边滑点升至 0.20% 时回撤为 20.23%。':'')+'回测不代表未来收益。';
    result();table();
  }
  function table(){
    if(!archive)return;
    const q=by('Query').value.trim().toUpperCase(),filter=by('Filter').value;
    rows=archive.history.filter(t=>t[version] && (t.code+t.name+t.date).toUpperCase().includes(q) &&
      (!filter || (filter==='m'?t.restart:filter==='core'?!t.restart:filter==='bought'?t[version][0]==='买入':t.outcome===filter)));
    by('Count').textContent='历史信号 · '+rows.length+' 次';
    by('Export').disabled=!rows.length;
    by('Rows').innerHTML=rows.length?`<table><thead><tr><th>信号日</th><th>股票</th><th>来源</th><th>十日结果</th><th>单仓模拟</th><th>入选条件</th></tr></thead><tbody>${rows.map(r=>{
      const [status,ret,buy,sell]=r[version];
      return `<tr><td>${r.date}</td><td>${stock(r)}</td><td>${r.restart?'二次启动':'底背离'}</td>
        <td>${outcomes[r.outcome]}</td><td class="${ret>0?'up':ret<0?'down':''}">${buy?percent(ret):status}</td>
        <td><button type="button" data-detail aria-expanded="false" aria-label="${r.date} 入选依据">依据</button></td></tr>
        <tr class="sc-detail" hidden><td colspan="6">${esc(reason(r))} ${buy?buy+' 模拟买入，'+sell+' 卖出。':'单仓模拟跳过该信号。'}</td></tr>`;
    }).join('')}</tbody></table>`:'<p class="sc-result">没有符合筛选条件的历史记录。</p>';
    by('Rows').scrollTop=0;
  }
  function download(){
    const csv=[['策略','信号日','股票代码','名称快照','来源','十日结果','单仓状态','净收益','买入','卖出','筛选依据'],...rows.map(r=>{
      const [status,ret,buy,sell]=r[version];
      return [version,r.date,r.code,r.name,r.restart?'二次启动':'底背离',outcomes[r.outcome],status,buy?percent(ret):'',buy,sell,reason(r)];
    })].map(line=>line.map(s=>'"'+String(s??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=version+'-历史信号.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  async function run(){
    if(controller){controller.abort();return;}
    if(!archive){open();return;}
    const task=controller=new AbortController();
    snapshot=null;result();
    by('Progress').hidden=false;by('Scan').textContent='停止扫描';
    try{
      const value=await scan(archive,task.signal);
      task.signal.throwIfAborted();
      snapshot=value;result();recent.scan(value);by('Status').textContent='扫描完成，切换版本即可对照。';
    }catch(e){
      const stopped=task.signal.aborted;
      task.abort();
      by('Status').textContent=stopped?'已停止，尚未生成结果。':'本次扫描未完成。'+(e instanceof TypeError?'行情连接失败，请检查网络后重试。':e.message);
    }finally{
      controller=null;by('Progress').hidden=true;by('Scan').textContent='扫描最新收盘';
    }
  }
  async function open(){
    if(!initialized)init();
    recent.open();
    const active=document.querySelector('.workspace-nav [data-open-view="single"]');
    if(active) {
      const nav=active.parentElement;
      nav.scrollLeft+=active.getBoundingClientRect().left-nav.getBoundingClientRect().left-24;
    }
    render();
    if(snapshot && snapshot.date<sources.stockClock().slice(0,10)){
      by('Status').textContent='上次扫描日期为 '+snapshot.date+'，请核对交易日或重新扫描。';
    }
    if(archive || pending)return;
    by('Scan').disabled=by('Export').disabled=true;
    by('Status').textContent='读取行业分类与历史信号…';
    try{
      pending=fetch('./single-data.json?v=1');
      const res=await pending;
      if(!res.ok)throw Error();
      archive=await res.json();render();
      by('Status').textContent='进阶版本尚未扫描。下方为历史回测，V4.1 最新信号见上方。';
      by('Scan').textContent='扫描最新收盘';
    }catch{
      by('Status').textContent='策略资料未加载，点击重试。';by('Scan').textContent='重新加载';
    }finally{by('Scan').disabled=false;pending=null;}
  }
  return {open,leave:()=>{recent?.leave();controller?.abort();}};
}
