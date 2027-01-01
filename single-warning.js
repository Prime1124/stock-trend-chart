'use strict';

// The archived example is a dated, unranked cross-section. Use exactly the live model.
function createWarningPanel(by,{esc,stock,price,percent}) {
  const params=new URLSearchParams(location.search), example='2026-12-29';
  const panel=by('Ahead'), model=earlyDivergence;
  const limit=25;
  let history=[],date=params.get('date')||'',cached,loading=false,failed=false;
  panel.innerHTML=`
    <div class="v41-bar">
      <select id="v41AsOf" aria-label="预警收盘日"></select>
      <select id="v41Order" aria-label="预警排序">
        <option value="hit">翻红并走强评分</option><option value="red">翻红确认评分</option>
        <option value="gap">翻红所需涨幅最小</option>
      </select>
      <button type="button" class="dash-button" id="v41Example">回看中铝国际</button>
    </div>
    <details class="v41-study"><summary>提前 1–3 日的预警规则与历史检验</summary>
      <p>两段水下绿柱之间有红柱，两次最低价相隔 10–30 根日线，后低更低，后段绿柱峰值不超过前段的 80%。第二段还在形成，若绿柱继续放大或低点变化，预警可能消失。</p>
      <p>翻红确认要求未来 3 个交易日内本段首次转红，底背离仍有效且确认日未破低点。走强还要求从预警收盘起 5 个交易日内先触及 +5%，同日触及 ±5% 按失败计。两项从预警日分别起算。门槛只表示次日 MACD 翻红所需的最低收盘价，假设没有除权，不能保证成交。</p>
      <p>1–100 分是相对训练期的百分位，同分按模型原始值排序。箭头表示相对训练均值的加减分。两个模型分别预测翻红确认和翻红并走强。分档历史比例按当前排序对应模型统计，按门槛排序时显示走强模型分档。</p>
      <div id="v41Buckets" class="sc-scroll"></div>
      <p>2016–2021 年训练，剔除中铝国际。2022–2023 年验证，2024 年至 2026 年 11 月留出检验。673 个有预警的交易日中，走强评分第一名有 195 次翻红并走强（28.97%），按翻红所需涨幅最小选为 179 次（26.60%）。首位差异尚不稳定。前五名合计分别为 26.90% 与 22.66%。若只看翻红确认，按确认评分第一名为 76.23%，按所需涨幅最小选为 78.31%。同一绿柱段可能连续多日出现。预警不等于正式信号，历史比例不代表交易胜率。</p>
    </details>`;
  function metric(count,n){return percent(count/n);}
  function table(key){
    by('Buckets').innerHTML='<table><thead><tr><th>分档</th><th>记录数</th><th>确认</th><th>确认且走强</th></tr></thead><tbody>'+
      [3,2,1,0].map(i=>{
        const [hit,red,,n]=model.bands(key)[i];
        return `<tr><td>${['1–40','41–70','71–90','91–100'][i]}</td><td>${n}</td><td>${metric(red,n)}</td><td>${metric(hit,n)}</td></tr>`;
      }).join('')+'</tbody></table>';
  }
  function card(r,key,i,total) {
    const s=r[key], [hit,red,,n]=s.counts, need=model.threshold(r);
    const impossible=need>Math.round(r.c*110+1e-7)/100;
    const name=key==='hit'?'走强':'确认';
    const rounded=need/r.c-1;
    return `<div class="v41-row">
      <div class="v41-rating"><span>全池第 ${i} / ${total}</span><strong>${name} ${s.score} 分</strong>
        <span>同档确认 ${metric(red,n)} · 确认且走强 ${metric(hit,n)}</span></div>
      <div class="v41-stock">${stock(r)}<small>收盘 ${price(r.c)} 元</small></div>
      <div><small>次日翻红收盘门槛</small><b class="${impossible?'sc-warn':'v41-good'}">${price(need)} 元</b>
        <small>${impossible?'超出普通涨停范围':(rounded>0?'+':'')+percent(rounded)}</small></div>
      <div><small>两段绿柱峰值比</small><b>${percent(r.ratio)}</b><small>${r.fade>1e-8?'较本段峰值缩短 '+percent(r.fade):'当前仍在峰值'}</small></div>
      <div class="v41-lacks"><small>两项评分 · 全池名次</small>走强 ${r.hit.score} 分 · 第 ${r.hit.rank}　<br>确认 ${r.red.score} 分 · 第 ${r.red.rank}</div>
      <details><summary>查看预警与打分依据</summary>
       <p>${name}评分主要因素　${s.drivers}<br>本段始于 ${esc(r.wave)}，最低 ${price(r.floor)} 元，低于前低 ${percent(r.depth)}。两低点间隔 ${r.interval} 根日线。收盘距本段低点 ${percent(r.c/r.floor-1)}，当日涨跌 ${percent(r.change)}。<br>行业排名 ${percent(r.hot)}，个股行业内排名 ${percent(r.rsrank)}。${Number.isFinite(r.hot)?'':'缺失行业排名按中性处理。'}留出期同档 ${n} 条，${red} 条确认，其中 ${hit} 条同时满足走强条件。</p>
      </details></div>`;
  }
  async function loadExample(){
    if(loading||cached||failed)return;
    loading=true;
    try{
      const res=await fetch('./single-early-case.json?v=1',{signal:AbortSignal.timeout(15000)});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(data.date!==example||!Array.isArray(data.rows))throw Error();
      cached=data;
    }catch{failed=true;}
    finally{loading=false;if(!panel.hidden)render();}
  }
  function render(){
    const sel=by('AsOf'),order=by('Order').value,key=order==='red'?'red':'hit';
    const dates=[...new Set([...history.map(w=>w.date).reverse(),example])];
    if(!dates.includes(date))date='';
    const d=date||history.at(-1)?.date||example;
    sel.innerHTML=dates.map((t,i)=>`<option value="${i===0?'':esc(t)}">${esc(t)}${i===0?' · 最新':t===example?' · 案例':''}</option>`).join('');
    sel.value=d===history.at(-1)?.date?'':(date||'');
    const found=history.find(w=>w.date===d)||(d===example?cached:null);
    table(key);
    by('List').innerHTML='';
    if(!found){
      by('Summary').textContent=d===example?(failed?'历史案例暂不可用，请点击回看重试。':'正在读取历史预警…'):'尚无预警数据，等待收盘更新。';
      if(d===example)loadExample();
      return;
    }
    const list=model.order(found.rows,key);
    if(order==='gap')list.sort((a,b)=>a.cut/a.c-b.cut/b.c||a.code.localeCompare(b.code));
    const q=by('Find').value.trim().toUpperCase();
    const shown=list.map((r,i)=>({r,i:i+1})).filter(({r})=>(r.code+r.name).toUpperCase().includes(q));
    by('Summary').textContent=d+' 收盘 · '+list.length+' 只尚未翻红'+(q?' · 匹配 '+shown.length+' 只':'')+
      '。走强评分看 3 日确认且 5 日先涨 5%，确认评分只看 3 日翻红并保留底背离。';
    by('Source').textContent=(d==='2026-12-29'||d==='2026-12-30'?'历史回放沿用 12 月 28 日 ST 状态。':'')+
      '行业表截至 2026-09-30。门槛按普通主板价格步长估算，实际以收盘为准。';
    const box=by('List');
    if(!shown.length)box.innerHTML='<p class="sc-result">没有匹配的预警股票。</p>';
    box.scrollTop=0;
    function more(from){
      const slice=shown.slice(from,from+limit);
      box.insertAdjacentHTML('beforeend',slice.map(({r,i})=>card(r,key,i,list.length)).join(''));
      if(from+limit<shown.length){
        const btn=document.createElement('button');
        btn.className='dash-button';btn.textContent='继续查看 · 还剩 '+(shown.length-from-limit)+' 只';
        btn.onclick=()=>{btn.remove();more(from+limit);};
        box.append(btn);
      }
    }
    more(0);
  }
  by('Order').onchange=render;
  by('AsOf').onchange=()=>{date=by('AsOf').value;by('Find').value='';render();};
  by('Example').onclick=()=>{date=example;failed=false;by('Find').value='601068';by('Order').value='hit';render();};
  if(params.get('pool')==='early' && /^\d{6}$/.test(params.get('code')))by('Find').value=params.get('code');
  return {render(feed){history=feed.warnings||[];render();},
    query(){const out=new URLSearchParams({pool:'early'});if(date)out.set('date',date);
      if(/^\d{6}$/.test(by('Find').value))out.set('code',by('Find').value);
      return '&'+out.toString();}};
}
