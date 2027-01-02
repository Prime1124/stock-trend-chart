'use strict';

function createV61Panel(by,{stock,esc,price}) {
  const params=new URLSearchParams(location.search);
  const choices=['all','A','B','C'],names=['全部','V6.1-A','V6.1-B','V6.1-C'];
  const ma=[3,30,84,120];
  let version=choices.includes(params.get('v61'))?params.get('v61'):'all';
  const {levels,forCount}=singleRules.v61;
  let exact=levels.includes(+params.get('exact'))?+params.get('exact'):5;
  let span=[1,5,10,20].includes(+params.get('days'))?+params.get('days'):20;
  let signal=params.get('ma')==='signal',feed;
  const container=by('V61Tools');
  if(params.get('pool')==='v61' && params.has('code'))by('Find').value=params.get('code').slice(0,40);
  container.innerHTML=`
    <div class="v41-toggle v61-switch" role="group" aria-label="选择 V6.1 版本">
      ${choices.map((key,i)=>key==='A'?`<div class="v61-picker">
        <button type="button" data-v61="A"><b>V6.1-A</b> <span></span></button>
        <select id="v41Exact" aria-label="V6.1-A 恰好满足的开花项数">${levels.map(n=>`<option value="${n}">恰好满足 ${n} 项</option>`).join('')}</select>
      </div>`:`<button type="button" data-v61="${key}"><b>${names[i]}</b> <span></span><small>${['合并同股同日','','逐日等待 ≤ 2%','逐日等待 ≤ 0%'][i]}</small></button>`).join('')}
    </div>
    <div class="v41-bar">
      <div class="v41-toggle" aria-label="选股时间" role="group">${[1,5,10,20].map(n=>`<button type="button" data-window="${n}">${n===1?'最新收盘':'近 '+n+' 日'}</button>`).join('')}</div>
      <label>均线截至 <select id="v41MaDate" aria-label="均线截止日期"><option value="latest">最新收盘</option><option value="signal">入选当天</option></select></label>
    </div>
    <details class="v41-study"><summary>查看入选条件与均线说明</summary>
      <p>沪深非 ST 主板，水下底背离确认后、首次三线开花前，尚余至少 1 根观察日线。MA3 上行，CCI84 为正且近 10 日上穿，收盘高于上行的 BBI 且带宽扩大，换手率 ≤ 20%，20 日均成交额为正，行业排名前半，个股行业内前 1/3。MA30、84、120 仅供观察。</p>
      <p>A 从六项开花条件中选择恰好满足 5、4 或 3 项。每个档位独立记录本轮首次达标日，切换档位会更新 A 和全部列表。B 和 C 每天重新检查基础条件，分别等到开花所需涨幅 ≤ 2% 和 ≤ 0% 时首次入选，不受 A 的项数限制。B、C 每轮底背离各记一次，同日可有多只。同股不同日可进入不同版本。标签只表示当天新入选。</p>
      <p>开花价为入选时测算的次日最低收盘价，假设无除权。负距离表示可小幅回落。只检验均线结构，仍可能破低或未通过 V4.1 的其他条件。历史入选记录不等于当前仍可触发。</p>
      <p>每条小图独立缩放，展示截至所选日期的最近 20 根有效日线。箭头及百分比为最后一天相对前一天的均线变化，刚拐头指前一天未上行、当天上行。展开可看逐日值。入选日回看仅显示当时的均线。</p>
    </details>`;
  const tabs=container.querySelectorAll('[data-v61]'),windows=container.querySelectorAll('[data-window]');
  by('Exact').value=String(exact);
  by('Exact').onchange=e=>{exact=+e.target.value;version='A';render(feed);};
  for(const b of tabs)b.onclick=()=>{version=b.dataset.v61;render(feed);};
  for(const b of windows)b.onclick=()=>{span=+b.dataset.window;render(feed);};
  by('MaDate').value=signal?'signal':'latest';
  by('MaDate').onchange=e=>{signal=e.target.value==='signal';render(feed);};
  function spark(values,n) {
    const a=values.filter(Number.isFinite),last=a.at(-1),prev=a.at(-2);
    if(a.length<2)return `<div class="v61-ma"><b>MA${n}</b><small>历史不足</small></div>`;
    const min=Math.min(...a),max=Math.max(...a);
    const up=last>prev,down=last<prev,turn=up && a.at(-3)>=prev;
    const color=up?'#ff948b':down?'#54d7b6':'#a8bad0';
    const label=turn?'拐头向上':up?'上行':down?'下行':'持平';
    const pct=(Math.abs(last/prev-1)*100).toFixed(2);
    const change=(up?'↑ ':down?'↓ ':'→ ')+(pct==='0.00' && last!==prev?'&lt;0.01':pct)+'%';
    const points=a.map((v,i)=>[2+136*(values.length-a.length+i)/(values.length-1),max===min?17:31-28*(v-min)/(max-min)]);
    const path=points.map(([x,y])=>x.toFixed(2)+','+y.toFixed(2)).join(' ');
    return `<div class="v61-ma" style="--s-color:${color}">
      <div><b>MA${n}</b><span>${last.toFixed(3)}</span></div>
      <svg viewBox="0 0 140 34" preserveAspectRatio="none" role="img" aria-label="MA${n} 近 ${a.length} 根日线，${label}">
      <path d="M2 17H138" stroke="#35475a" stroke-dasharray="2 3"/>
      <polyline points="${path}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" vector-effect="non-scaling-stroke"/>
      <circle cx="138" cy="${points.at(-1)[1]}" r="2.2" fill="currentColor"/></svg>
      <div><span>${label}</span><span>${change}</span></div></div>`;
  }
  function trends(chart){
    if(!chart)return '<small>暂无均线数据</small>';
    return `<div class="v61-charts">${ma.map((n,i)=>spark(chart.series[i],n)).join('')}</div>`;
  }
  function history(chart){
    return `<div class="v61-table"><table><thead><tr><th>日期</th>${ma.map(n=>'<th>MA'+n+'</th>').join('')}</tr></thead>
    <tbody>${chart.dates.map((d,j)=>`<tr><td>${esc(d)}</td>${chart.series.map(a=>'<td>'+(Number.isFinite(a[j])?a[j].toFixed(4):'—')+'</td>').join('')}</tr>`).reverse().join('')}</tbody></table></div>`;
  }
  function card(r){
    const chart=signal?r.chart:feed.v61.latest[r.code]||r.chart;
    const same=t=>t.code===r.code && t.setup===r.setup;
    const formal=feed.signals.find(same),watch=feed.watch.find(same);
    const status=formal?'已触发 V4.1 · '+esc(formal.date):watch?'仍在观察 · 余 '+watch.left+' 日':'已不在最新待确认池';
    const missing=r.missing.map(j=>singleRules.filter.conditions[2+j][1]).join('、');
    return `<div class="v61-row">
      <div class="v61-title"><div>${stock(r)} <span class="v61-tags">${[...r.tags].map(t=>'<b>V6.1-'+t+'</b>').join('')}</span></div>
        <span>${esc(r.date)} 入选</span></div>
      <div class="v61-body"><div class="v61-info">
        <div>开花 <b>${6-r.missing.length}/6</b>　距离 <b>${r.distance>0?'+':''}${r.distance.toFixed(2)}%</b></div>
        <small>入选收盘 ${price(r.c)} · 次日开花价 ${price(r.trigger)}</small>
        <small>未满足　${missing}</small>
        ${signal?'':'<small class="v61-state">'+status+'</small>'}
      </div>${trends(chart)}</div>
      <details><summary>均线明细 · ${esc(chart.dates[0])} 至 ${esc(chart.dates.at(-1))}${!signal&&chart.dates.at(-1)!==feed.date?'（非最新收盘）':''}</summary>
      <p>${esc(r.setup)} 确认底背离，入选日剩余 ${r.left} 根观察日线。${r.estimated?'换手或成交额含估算。':''}</p>${history(chart)}</details>
    </div>`;
  }
  function render(data) {
    if(!data)return;
    feed=data;
    const dates=feed.dates.slice(-span);
    const selected=(r,k)=>k==='all'||r.tags.includes(k);
    const windowHits=(feed.v61?.hits||[]).filter(t=>dates.includes(t.date));
    const all=forCount(windowHits,exact);
    const available=feed.v61?.levels||[5];
    by('Exact').parentElement.classList.toggle('active',version==='A');
    for(const opt of by('Exact').options)opt.disabled=!available.includes(+opt.value);
    tabs.forEach(b=>{
      const k=b.dataset.v61;
      b.setAttribute('aria-pressed',String(version===k));
      b.querySelector('span').textContent=all.filter(t=>selected(t,k)).length;
    });
    for(const b of windows)b.setAttribute('aria-pressed',String(+b.dataset.window===span));
    const search=by('Find').value.trim().toUpperCase();
    const rows=all.filter(r=>selected(r,version)&&(r.code+r.name).toUpperCase().includes(search));
    const noLevel=!available.includes(exact) && ['A','all'].includes(version);
    const empty=!feed.v61||noLevel?'当前快照缺少这档数据，请刷新。':search?'没有匹配的股票。':
      version==='A'?'这段时间没有恰好满足 '+exact+' 项且首次入选 V6.1-A 的股票。':'所选时间暂无新入选的股票。';
    by('Summary').textContent=(version==='A'?'V6.1-A · 恰好 '+exact+' 项 · ':'')+dates[0]+(span===1?'':' 至 '+feed.date)+' · '+new Set(rows.map(t=>t.code)).size+' 只 / '+rows.length+
      ' 条入选记录 · 均线近 20 根，涨跌对比前一日，各图独立缩放。';
    by('List').innerHTML=rows.length?rows.map(card).join(''):'<p class="sc-result">'+empty+'</p>';
    by('List').scrollTop=0;
    by('Source').textContent='有效主板 '+feed.board+' 只 · '+feed.groups+' 个行业。'+feed.note;
  }
  return {render,trends,query(){
    const p=new URLSearchParams({pool:'v61',v61:version,days:String(span),ma:signal?'signal':'latest'});
    p.set('exact',String(exact));
    if(by('Find').value.trim())p.set('code',by('Find').value.trim());
    return '&'+p.toString();
  }};
}
