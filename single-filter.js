'use strict';

function createConditionPanel(by,{stock,esc}) {
  const {conditions,all,select,verify}=singleRules.filter;
  const panel=by('Criteria'),params=new URLSearchParams(location.search);
  const direct=params.get('pool')==='filter',key='single-v41-filter-v1';
  const groups=new Map();
  const bit=i=>1<<i;
  function count(mask){let n=0;for(;mask;mask&=mask-1)n++;return n;}
  for(const [i,[name]] of conditions.entries())groups.set(name,(groups.get(name)||0)|bit(i));
  let chosen=all,range='5',data,days,results=[],start=0;
  const size=25;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(saved && Number.isInteger(saved.chosen) && saved.chosen>=0 && saved.chosen<=all){
      chosen=saved.chosen;
      if(['1','5','10','20'].includes(saved.range))range=saved.range;
    }
  }catch{}
  if(direct){
    const value=params.get('rules');
    if(/^\d+$/.test(value) && +value<=all)chosen=+value;
    if(params.has('range'))range=params.get('range');
    if(params.has('code'))by('Find').value=params.get('code').slice(0,40);
  }
  panel.innerHTML=`
    <div class="cf-dates">
      <div class="v41-toggle" role="group" aria-label="选择筛选范围">
        ${[1,5,10,20].map(n=>`<button type="button" data-span="${n}">${n===1?'最新收盘':'近 '+n+' 日'}</button>`).join('')}
      </div>
      <select id="v41Day" aria-label="指定收盘日"><option value="">指定收盘日</option></select>
    </div>
    <div class="cf-preset">
      <div><strong id="v41Chosen"></strong> <button type="button" class="dash-button" id="v41Jump" aria-live="polite" disabled>查看结果 ↓</button></div>
      <div class="v41-toggle">
        <button type="button" id="v41All">全选 · V4.1</button>
        <button type="button" id="v41Only">只看底背离</button>
        <button type="button" id="v41Clear">清空</button>
      </div>
    </div>
    <div class="cf-groups">${Array.from(groups,([name,mask])=>`
      <div class="cf-group" role="group" aria-label="${name}">
        <button type="button" class="cf-group-title" data-group="${mask}" aria-label="切换${name}整组" title="切换整组条件">${name}</button>
        <div>${conditions.map(([group,label,hint],i)=>group!==name?'':`
          <button type="button" data-rule="${i}" title="${hint||label}"><span aria-hidden="true"></span>${label}</button>`).join('')}</div>
      </div>`).join('')}
    </div>
    <details><summary>怎样组合这些条件？</summary>
      <p>点亮的条件必须在同一交易日全部满足。点击左侧组名可整组选取或取消。清空后显示全部有有效数据的沪深非 ST 主板股票，至少需要 20 根日线。缺少数据的条件视为不满足。</p>
      <p>底背离有效期从 MACD 水下底背离确认当天开始，最长到后第 10 根日线。两低点相隔 10–30 根，后低更低，绿柱峰值比不超过 80%。破低、相反背离或被新背离取代时结束。首次三线开花当天仍可筛选，之后该轮退出。</p>
      <p>“昨日未三线开花”检查上一根日线。与今天的六项均线结构同时点亮，才要求今天首次开花。取消其中任一项，不再强制今天完整开花。CCI84 的上穿窗口含当天。带宽指 BBI 中轨的 11 日标准差。</p>
      <p>行业及个股按近 5 日涨幅排名，行业强度用行业中位数，至少 10 只有效样本。自选条件只用于查找股票，不改变正式信号和回测。</p>
    </details>
    <div class="cf-bottom"><span id="v41Range"></span><button type="button" id="v41Save" class="dash-button">导出结果</button></div>`;
  const buttons=panel.querySelectorAll('[data-rule]');
  const toggles=panel.querySelectorAll('[data-group]');
  const windows=panel.querySelectorAll('[data-span]');
  function updateSelection(){
    by('Chosen').textContent='已选 '+count(chosen)+' / '+conditions.length+' 项';
    for(const b of buttons)b.setAttribute('aria-pressed',String(!!(chosen&bit(+b.dataset.rule))));
    for(const b of toggles){
      const mask=+b.dataset.group;
      b.setAttribute('aria-pressed',!(chosen&mask)?'false':(chosen&mask)===mask?'true':'mixed');
    }
    for(const b of windows)b.setAttribute('aria-pressed',String(b.dataset.span===range));
    by('Day').value=range.includes('-')?range:'';
    by('All').setAttribute('aria-pressed',String(chosen===all));
    by('Only').setAttribute('aria-pressed',String(chosen===1));
    by('Clear').setAttribute('aria-pressed',String(chosen===0));
  }
  function update(mask,period=range){
    chosen=mask;range=period;
    try{localStorage.setItem(key,JSON.stringify({chosen,range}));}catch{}
    start=0;render(data);
  }
  for(const b of buttons)b.onclick=()=>update(chosen^bit(+b.dataset.rule));
  for(const b of toggles)b.onclick=()=>{
    const mask=+b.dataset.group;
    update((chosen&mask)===mask?chosen&~mask:chosen|mask);
  };
  for(const b of windows)b.onclick=()=>update(chosen,b.dataset.span);
  by('Jump').onclick=()=>by('Summary').scrollIntoView({block:'center'});
  by('Day').onchange=e=>update(chosen,e.target.value||'1');
  by('All').onclick=()=>update(all);by('Only').onclick=()=>update(1);by('Clear').onclick=()=>update(0);
  const missing=mask=>conditions.filter((_,i)=>!(mask&bit(i))).map(([group,label])=>group==='CCI84'&&label.startsWith('近')?'CCI84 '+label:label);
  function item(r) {
    const rest=missing(r.mask);
    return `<div class="cf-result">
      <div>${stock(r)}</div><span class="dash-muted">${esc(r.date)}</span>
      ${rest.length?`<details><summary>距完整 V4.1 还差 ${rest.length} 项</summary><p>${rest.join('、')}</p></details>`:'<strong class="v41-good">V4.1 正式信号</strong>'}
    </div>`;
  }
  function page(){
    const box=by('List');
    if(!results.length){
      box.innerHTML='<p class="sc-result">'+(by('Find').value.trim()?'当前条件下没有匹配搜索的股票。':'所选日期没有同时满足这些条件的股票。')+'</p>';
      return;
    }
    const end=Math.min(results.length,start+size);
    box.innerHTML=results.slice(start,end).map(item).join('')+(results.length>size?`
      <div class="cf-pages"><button class="dash-button" ${start===0?'disabled':''}>上一页</button>
      <span>${start+1}–${end} / ${results.length}</span><button class="dash-button" ${end===results.length?'disabled':''}>下一页</button></div>`:'');
    box.querySelectorAll('.cf-pages button').forEach((b,i)=>{b.onclick=()=>{start+=i?size:-size;page();};});
    box.scrollTop=0;
  }
  function render(feed){
    if(!feed){updateSelection();return;}
    if(data!==feed){
      data=feed;days=null;
      try{days=verify(feed);}catch{}
      by('Day').innerHTML='<option value="">指定收盘日</option>'+feed.dates.slice().reverse()
        .map(date=>`<option value="${esc(date)}">${esc(date)}</option>`).join('');
      if(!['1','5','10','20',...feed.dates].includes(range))range='5';
    }
    updateSelection();
    by('Source').textContent=data.note;
    if(!days){
      by('Jump').disabled=true;by('Jump').textContent='暂无数据';
      by('List').innerHTML='';by('Save').disabled=true;by('Range').textContent='';
      by('Summary').textContent='条件数据缺失或与正式信号不一致，请刷新或重新扫描。';return;
    }
    const slices=range.includes('-')?[days[data.dates.indexOf(range)]]:days.slice(-Number(range));
    const total=slices.reduce((n,day)=>n+day.length,0);
    const from=range.includes('-')?range:data.dates.at(-Number(range));
    const to=range.includes('-')?range:data.date;
    results=select(slices,chosen,by('Find').value);
    results.sort((a,b)=>b.date.localeCompare(a.date)||count(b.mask)-count(a.mask)||a.code.localeCompare(b.code));
    const stocks=new Set(results.map(r=>r.code));
    by('Range').textContent=(from===to?to:from+' 至 '+to)+' · '+(chosen===all?'完整 V4.1':chosen?'同日满足全部已选条件':'不限条件');
    by('Summary').textContent='符合 '+stocks.size+' 只 · '+results.length+' 条记录 / '+total+' 条有效日线'+
      (by('Find').value.trim()?' · 已搜索':'')+'。按日期从新到旧，同日优先列出满足更多 V4.1 条件的股票。';
    by('Jump').disabled=false;by('Jump').textContent=stocks.size+' 只 · 查看结果 ↓';
    by('Save').disabled=!results.length;
    start=0;page();
  }
  by('Save').onclick=()=>{
    const quote=x=>'"'+String(x).replaceAll('"','""')+'"';
    const active=conditions.filter((_,i)=>chosen&bit(i)).map(c=>c[1]).join('、')||'不限';
    const records=[['日期','股票代码','股票名称快照','启用的条件','完整 V4.1','未满足条件'].map(quote).join(',')];
    for(const r of results) records.push([r.date,r.code+(r.code[0]==='6'?'.SH':'.SZ'),r.name,active,
      r.mask===all?'是':'否',missing(r.mask).join('、')].map(quote).join(','));
    const a=document.createElement('a');
    const url=URL.createObjectURL(new Blob(['\ufeff',records.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.href=url;a.download='V4.1-条件选股-'+results[0].date+'.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  };
  return {render,query(){
    const p=new URLSearchParams({pool:'filter',rules:String(chosen),range});
    if(by('Find').value.trim())p.set('code',by('Find').value.trim());
    return '&'+p.toString();
  }};
}
