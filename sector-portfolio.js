'use strict';

// The journal contains confirmed sessions, not simulated trades. Changing allocation
// replays the same dated evidence. No broker connection or order submission.
const sectorPortfolio=(()=>{
  const money=x=>Math.round((x+1e-9)*100)/100;
  const codeOK=x=>typeof x==='string' && /^[036]\d{5}$/.test(x);
  const dateOK=d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d);
  const usable=b=>b && [b.vol,b.open,b.close,b.low,b.high].every(x=>Number.isFinite(x)&&x>0)
    && b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close);
  const st=name=>/ST|退/i.test(name);
  function n3(base,b) {
    if(!usable(base)||!usable(b)||2*b.vol>=base.vol) return false;
    const tail=Math.min(b.open,b.close)-b.low;
    return tail>0 && tail+1e-8>=2*Math.abs(b.open-b.close) && tail*2+1e-8>=b.high-b.low;
  }
  function signals(items) {
    const out=[];
    for(const q of items) {
      if(!codeOK(q.code)||st(q.name)||!Array.isArray(q.labels)) continue;
      const e=q.labels.find(l=>l.startsWith('正式 · '));
      const s=q.labels.filter(l=>['S7-F × R8','S7-B × R1'].includes(l));
      if(!e&&!s.length) continue;
      out.push({code:q.code,name:q.name,tag:e||s.join('、'),score:+q.score||0,
        rank:!e?3:e.includes('R3')?0:e.includes('R8')?1:2});
    }
    return out;
  }
  function fee(value,day,sell) {
    const commission=Math.max(5,money(value*.00025));
    const transfer=money(value*(day<'2022-04-29'?.00002:.00001));
    const stamp=sell?money(value*(day<'2023-08-28'?.001:.0005)):0;
    return money(commission+transfer+stamp+money(value*.0005));
  }
  function quote(budget,price,code,day) {
    if(!(price>0 && Number.isFinite(price) && budget>0)) return null;
    for(let qty=Math.floor(budget/(price*100))*100;qty>=(code.startsWith('688')?200:100);qty-=100){
      const amount=money(qty*price),paid=money(amount+fee(amount,day,false));
      if(paid<=budget) return {qty,paid};
    }
    return null;
  }
  function priority(a,b) {
    return Number(b.special)-Number(a.special)||a.rank-b.rank||b.score-a.score||a.code.localeCompare(b.code);
  }
  function simulate(days,{capital=1000000,mode=10,wait=5}={}) {
    const shared=mode===10;
    const cash=shared?[capital,0]:[money(capital*(10-mode)/10),money(capital*mode/10)];
    let nav=cash.slice(),peak=capital,dd=0,watch=[],queue=[],missing=0,blocked=0;
    const held=new Map(),trades=[],skips=[],prev=new Map();
    const limit=code=>/^(30|688)/.test(code)?20:10;
    // Compute next-open reservations before looking at the next day's bar.
    function reserve(candidates,day) {
      const plan=[],rejected=[],used=new Set(held.keys()),left=cash.slice();
      for(const q of [...candidates].sort(priority)){
        const pool=shared||!q.special?0:1;
        const budget=Math.floor((Math.min(left[pool],nav[pool]/5)+1e-8)*100)/100;
        const reason=used.has(q.code)?'已有持仓或同股优先信号':held.size+plan.length>=5?'持仓名额已满':
          plan.length>=3?'已达每日 3 只':budget<=0?'无可用资金':'';
        if(reason){rejected.push({...q,reason});continue;}
        const last=day.quotes[q.code];
        const close=last?.rawClose||last?.close;
        plan.push({...q,pool,budget,close,estimate:quote(budget,close,q.code,day.date)?.qty||0});
        left[pool]=money(left[pool]-budget);used.add(q.code);
      }
      return {plan,rejected};
    }
    let pending={plan:[],rejected:[]};
    for(const [t,day] of days.entries()){
      const {date,quotes}=day;
      const bad=code=>day.restricted?.includes(code);
      for(const q of pending.plan){
        const b=quotes[q.code],base=prev.get(q.code);
        const skip=reason=>skips.push({...q,date,reason});
        if(!usable(b)||!base){missing++;skip('停牌或行情缺失');continue;}
        if(bad(q.code)){skip('风险警示或退市');continue;}
        const ratio=(b.rawOpen||b.open)/b.open;
        if(money(b.rawOpen||b.open)>=money(money(base*ratio)*(100+limit(q.code))/100)){skip('开盘涨停');continue;}
        const price=b.rawOpen||b.open;
        const order=quote(Math.min(cash[q.pool],nav[q.pool]/5),price,q.code,date);
        if(!order){skip('不足最低股数');continue;}
        cash[q.pool]=money(cash[q.pool]-order.paid);
        held.set(q.code,{...q,...order,price,buy:date,start:t,scale:price/b.open,mark:price});
      }
      nav=cash.slice();
      for(const [code,p] of held) {
        const b=quotes[code],base=prev.get(code);
        p.age=t-p.start;
        const known=usable(b);
        if(known) p.mark=b.close*p.scale;else missing++;
        const value=money(p.qty*p.mark);
        p.pnl=money(value-fee(value,date,true)-p.paid);
        const floor=bad(code)&&limit(code)===10?5:limit(code);
        const current=b?.rawClose||b?.close;
        const reference=known&&base?money(base*current/b.close):0;
        if(p.age>=p.term && known && reference && money(current)>money(reference*(100-floor)/100)){
          const credit=money(p.paid+p.pnl);
          cash[p.pool]=money(cash[p.pool]+credit);
          nav[p.pool]=money(nav[p.pool]+credit);
          trades.push({...p,sell:date});held.delete(code);
        }else {
          p.stale=!known;
          nav[p.pool]=money(nav[p.pool]+value);
        }
      }
      const equity=money(nav[0]+nav[1]);
      peak=Math.max(peak,equity);dd=Math.min(dd,100*(equity/peak-1));
      queue=[];
      const keep=[];
      for(const q of watch) {
        const b=quotes[q.code],age=t-q.t;
        if(!usable(b)||!usable(q.base)) {
          missing++;q.gap=true;
        }
        // With a gap, the first trigger cannot be proven; never promote a later one.
        if(!q.gap && !bad(q.code) && n3(q.base,b)) {
          queue.push({...q,special:true,term:13,trigger:date,ratio:100*b.vol/q.base.vol,age});
        } else if(age<wait) keep.push({...q,age,ratio:usable(b)&&usable(q.base)?100*b.vol/q.base.vol:null});
      }
      watch=keep;
      for(const q of day.items) {
        const base=quotes[q.code];
        if(bad(q.code)||st(q.name))continue;
        if(!usable(base)){missing++;continue;}
        const seed={...q,t,origin:date,base};
        queue.push({...seed,special:false,term:3,trigger:date});
        watch.push({...seed,age:0});
      }
      for(const [code,b] of Object.entries(quotes))if(usable(b))prev.set(code,b.close);
      pending=reserve(queue,day);
      blocked+=pending.rejected.length;
    }
    return {...pending,watch,held:[...held.values()],trades,skips,missing,blocked,cash:money(cash[0]+cash[1]),
      equity:money(nav[0]+nav[1]),dd,capital,mode,wait};
  }

  // Re-use the radar's dated archive. Only formal E9 and confirmed S7 enter the journal.
  // Keep older sessions on this device so that a 13-day position survives the ten-day radar.
  function journal(old,records,dates) {
    const current=new Map(records.map(r=>[r.date,r]));
    const map=new Map(old.map(d=>[d.date,d]));
    const start=old[0]?.date||dates.at(-10)||dates[0];
    for(const date of dates) {
      if(date<start)continue;
      const r=current.get(date),before=map.get(date);
      if(before && (!r||(!before.partial && r.partial)))continue;
      map.set(date,{date,quotes:before?.quotes||{},restricted:before?.restricted||[],
        items:r?signals(r.items):[],partial:!r||!!r.partial,absent:!r,estimate:r?.source==='历史补算'});
    }
    return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  return {simulate,signals,n3,fee,quote,journal,usable,dateOK,codeOK};
})();
if(typeof module!=='undefined')module.exports=sectorPortfolio;

// Historical account results: total, CAGR, drawdown, profitable trades (%), round trips.
const portfolioHistory={
  "1-3":[[66.92,11.22,-16.83,53.92,332],[67.45,11.29,-16.83,53.94,330],[5.49,2.97,-11.45,49.33,150],[5.33,2.89,-11.59,49.32,148]],
  "2-3":[[62.16,10.55,-15.48,53.92,332],[61.16,10.41,-15.48,53.94,330],[7.39,3.99,-9.49,49.33,150],[5.67,3.07,-10.44,49.32,148]],
  "3-3":[[57.44,9.88,-14.11,53.92,332],[54.95,9.51,-14.11,53.94,330],[9.2,4.94,-8.42,49.33,150],[6.13,3.32,-9.17,49.32,148]],
  "4-3":[[52.56,9.16,-12.63,53.92,332],[48.56,8.56,-12.63,53.94,330],[11.06,5.92,-7.32,49.33,150],[6.56,3.55,-7.93,49.32,148]],
  "5-3":[[47.83,8.45,-11.05,53.92,332],[42.3,7.59,-11.05,53.94,330],[12.83,6.85,-6.22,49.33,150],[7.0,3.78,-6.59,49.32,148]],
  "6-3":[[42.86,7.68,-9.44,53.92,332],[35.7,6.54,-9.44,53.94,330],[14.81,7.87,-5.07,49.33,150],[7.4,3.99,-5.35,49.32,148]],
  "7-3":[[37.9,6.9,-7.66,53.92,332],[29.33,5.48,-7.66,53.94,330],[16.62,8.8,-3.92,49.33,150],[7.92,4.27,-4.38,49.32,148]],
  "8-3":[[33.12,6.12,-5.8,53.92,332],[22.96,4.38,-5.8,53.94,330],[18.54,9.78,-4.01,49.33,150],[8.29,4.47,-4.17,49.32,148]],
  "9-3":[[28.32,5.31,-4.04,53.92,332],[16.6,3.24,-4.03,53.94,330],[20.39,10.71,-4.12,49.33,150],[8.72,4.69,-3.9,49.32,148]],
  "10-3":[[112.42,16.92,-19.43,53.92,332],[91.82,14.47,-19.43,53.94,330],[26.66,13.84,-11.86,49.33,150],[14.37,7.64,-12.68,49.32,148]],
  "1-5":[[62.03,10.53,-16.08,53.31,332],[55.2,9.55,-16.08,52.87,331],[10.3,5.52,-9.87,48.67,150],[5.48,2.97,-10.85,47.65,149]],
  "2-5":[[60.38,10.3,-14.11,53.31,332],[52.5,9.15,-14.11,52.87,331],[11.56,6.18,-8.91,48.67,150],[5.87,3.18,-9.56,47.65,149]],
  "3-5":[[58.4,10.02,-12.08,53.31,332],[49.63,8.72,-12.08,52.87,331],[12.8,6.83,-7.93,48.67,150],[6.26,3.38,-8.38,47.65,149]],
  "4-5":[[56.75,9.78,-10.03,53.31,332],[47.02,8.33,-10.03,52.87,331],[14.09,7.5,-7.0,48.67,150],[6.6,3.57,-7.27,47.65,149]],
  "5-5":[[54.68,9.47,-8.47,53.31,332],[44.16,7.89,-8.47,52.87,331],[15.32,8.13,-6.08,48.67,150],[7.07,3.82,-6.01,47.65,149]],
  "6-5":[[52.89,9.21,-6.94,53.31,332],[41.35,7.45,-6.94,52.87,331],[16.6,8.79,-5.14,48.67,150],[7.46,4.02,-4.85,47.65,149]],
  "7-5":[[51.03,8.93,-5.29,53.31,332],[38.67,7.02,-5.29,52.87,331],[17.85,9.42,-4.18,48.67,150],[7.82,4.22,-3.95,47.65,149]],
  "8-5":[[49.2,8.66,-3.86,53.31,332],[35.92,6.58,-3.86,52.87,331],[19.11,10.07,-3.61,48.67,150],[8.22,4.43,-3.58,47.65,149]],
  "9-5":[[47.41,8.39,-3.97,53.31,332],[33.15,6.12,-3.97,52.87,331],[20.39,10.71,-3.93,48.67,150],[8.63,4.64,-3.65,47.65,149]],
  "10-5":[[137.33,19.65,-16.13,53.31,332],[104.44,16.0,-16.13,52.87,331],[33.07,16.96,-11.52,48.67,150],[14.58,7.75,-11.52,47.65,149]]
};

function createSectorPortfolio({esc,stockButton,nameToId}){
  const el=id=>document.getElementById('pf'+id),rule=sectorPortfolio;
  if(!el('Data'))return null;
  const prefix='leaders.portfolio.v1.';
  let stored=true,noticeText='',days=[];
  function read(key,def){
    try{return JSON.parse(localStorage.getItem(prefix+key))??def;}catch{return def;}
  }
  function write(key,val){
    try{localStorage.setItem(prefix+key,JSON.stringify(val));}catch{stored=false;}
  }
  const defaults={capital:1000000,mode:10,wait:5};
  const valid=c=>c && Number.isFinite(c.capital)&&c.capital>=10000&&c.capital<=1e9&&
    Number.isInteger(c.mode)&&c.mode>=1&&c.mode<=10&&[3,5].includes(c.wait);
  let cfg=read('settings',defaults);
  if(!valid(cfg))cfg=defaults;
  const saved=read('sessions',[]);
  if(Array.isArray(saved)&&saved.every((d,i)=>d&&rule.dateOK(d.date)&&(!i||d.date>saved[i-1].date)&&
    d.quotes&&(!d.restricted||Array.isArray(d.restricted))&&Array.isArray(d.items)&&d.items.every(q=>q&&rule.codeOK(q.code)&&typeof q.name==='string'&&typeof q.tag==='string'))) days=saved;
  const yuan=x=>x.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
  const pct=x=>(x>0?'+':'')+x.toFixed(2)+'%';
  const tone=x=>'<b class="'+(x>=0?'rx-up':'rx-down')+'">'+pct(x)+'</b>';
  const short=x=>(x/10000).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})+' 万';
  const modeLabel=m=>m===10?'C10 动态分配':'C'+m+' 直接 '+(100-10*m)+'% / N3 '+10*m+'%';
  [10,1,2,3,4,5,6,7,8,9].forEach(n=>el('Mode').add(new Option(modeLabel(n),n)));
  el('Mode').value=cfg.mode;el('Wait').value=cfg.wait;el('Capital').value=cfg.capital/10000;
  function settings(){
    const {mode,wait}=cfg;
    el('Label').textContent=modeLabel(mode)+' · N3 等 '+wait+' 天';
    el('Policy').textContent=(mode===10?'共享资金，N3 优先，每笔上限为总净值的 20%':
      '分池复利，N3 优先，每笔上限为对应资金池净值的 20%')+' · 每日限买 3 只，最多持有 5 只 · 仅模拟';
    const rows=portfolioHistory[mode+'-'+wait];
    el('Historic').textContent='年化 '+pct(rows[0][1])+' · 回撤 '+pct(rows[0][2]);
    el('History').innerHTML='<div class="pf-scroll"><table><thead><tr><th>样本</th><th>累计</th><th>年化</th><th>最大回撤</th><th>胜率</th><th>成交</th></tr></thead><tbody>'+
      rows.map(([total,cagr,dd,win,n],i)=>'<tr><th>'+['全期','全期剔除','2025 年起','近期剔除'][i]+'</th><td>'+tone(total)+'</td><td>'+tone(cagr)+'</td><td>'+pct(dd)+'</td><td>'+win.toFixed(2)+'%</td><td>'+n+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function notice(text){
    if(!days.length)text=text.replace('，以下为上次日结。','…').replace('，保留上次日结','');
    noticeText=text;
    el('State').textContent=text+(stored?'':' · 浏览器存储不可用，本次结果仅保留在当前页面');
  }
  const stock=q=>stockButton(nameToId(q.code),q.name)+' <small>'+esc(q.code)+'</small>';
  const title=q=>'<span class="rx-badge '+(q.special?'':'rx-R3')+'">'+(q.special?'N3 精选':'直接')+' · '+q.term+' 天</span>';
  const why=q=>esc(q.tag)+' · 信号 '+esc(q.origin)+(q.special?' · 第 '+q.age+' 天缩量至 '+q.ratio.toFixed(1)+'%':'');
  const cards=(rows,fn)=>'<div class="rx-grid">'+rows.map(q=>'<article>'+fn(q)+'</article>').join('')+'</div>';
  const group=(label,list,fn,open=false)=>'<details'+(open?' open':'')+'><summary>'+label+' <span>'+list.length+'</span></summary>'+
    (list.length?cards(list,fn):'<small>暂无记录</small>')+'</details>';
  function draw(){
    settings();
    const last=days.at(-1);
    if(!last){el('Data').innerHTML='<div class="pf-empty">等待首次收盘筛选 · 可先查看下方历史回测</div>';return;}
    const r=rule.simulate(days,cfg);
    const partial=days.filter(d=>d.partial).length,est=days.filter(d=>d.estimate).length;
    const desc=days[0].date+' 至 '+last.date+' · 本机 '+days.length+' 日'+(est?' · 补算 '+est+' 日':'')+
      (partial?' · '+partial+' 日记录不完整':'')+(r.missing?' · '+r.missing+' 项报价缺失或停牌':'');
    const stat=(a,b)=>'<div><small>'+a+'</small><strong>'+b+'</strong></div>';
    const holding=q=>title(q)+stock(q)+'<div>'+esc(q.buy)+' 开盘 · '+q.qty+' 股 · '+yuan(q.price)+'</div>'+
      '<div>已持 '+q.age+' 天 · '+(q.age>=q.term?'到期顺延':q.age+1===q.term?'下个交易日收盘到期':'剩余 '+(q.term-q.age)+' 天')+
      (q.stale?' · 缺报价，沿用前值':'')+'</div>';
    el('Data').innerHTML='<div class="pf-kpis">'+stat('模拟净值',short(r.equity))+stat('可用资金',short(r.cash))+
      stat('累计收益',tone((r.equity/r.capital-1)*100))+stat('持仓 / 上限',r.held.length+' / 5')+'</div>'+
      '<div class="pf-coverage">'+esc(desc)+(partial||r.missing?'，仅按可核实数据估算。':'')+'</div>'+
      '<div class="pf-heading">开盘计划 <small>'+esc(last.date)+' 收盘后生成 · 下一交易日</small></div>'+
      (r.plan.length?cards(r.plan,q=>title(q)+stock(q)+'<div>'+why(q)+'</div><div>预算 '+yuan(q.budget)+' · 按收盘价估算 '+q.estimate+' 股</div>'):
        '<div class="pf-empty">'+(last.absent?'当日信号尚未取得':r.rejected.length?'候选已持有或名额不足':'本次未核实到新的可执行信号')+'</div>')+
      (r.rejected.length?group('未列入开盘计划',r.rejected,q=>title(q)+stock(q)+'<div>'+q.reason+'</div>'):'')+
      group('N3 等待缩量',r.watch,q=>stock(q)+'<div>'+esc(q.origin)+' · 已观察 '+q.age+' / '+cfg.wait+' 天</div>'+
        '<div>成交量须低于 '+(q.base.vol/2).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 手'+
        (q.gap?' · 日线不全，暂不确认':q.ratio!=null?' · 当前 '+q.ratio.toFixed(1)+'%':'')+'</div>',!!r.watch.length&&r.watch.length<=4)+
      group('模拟持仓',r.held,holding,!!r.held.length)+
      group('已平仓',r.trades.reverse(),q=>title(q)+stock(q)+'<div>'+esc(q.buy)+' → '+esc(q.sell)+' · '+q.qty+' 股</div>'+
        '<div>净盈亏 '+yuan(q.pnl)+' · '+tone(q.pnl/q.paid*100)+'</div>')+
      (r.skips.length?group('开盘未成交',r.skips.reverse(),q=>stock(q)+' · '+esc(q.date)+' · '+q.reason):'');
  }
  el('Apply').onclick=()=>{
    if(!el('Capital').reportValidity())return;
    const next={capital:Math.round(+el('Capital').value*10000),mode:+el('Mode').value,wait:+el('Wait').value};
    if(!valid(next)){el('Capital').focus();return;}
    cfg=next;write('settings',cfg);draw();notice(noticeText);
  };
  el('Capital').required=true;
  async function sync({dates,records,getBars,getRaw,signal,restricted,closed}){
    if(!dates.length||days.at(-1)?.date>dates.at(-1)){notice('指数日期不足或回退，保留上次日结。');return;}
    const gap=days.length && days.at(-1).date<dates[0];
    const next=rule.journal(gap?[]:days,records,dates).map(d=>({...d,quotes:{...d.quotes}}));
    if(gap)write('previous',days);
    if(!next.length)return;
    const latest=next.at(-1);
    if(closed&&restricted.length)latest.restricted=[...new Set(restricted)];
    const codes=new Set(next.slice(-22).flatMap(d=>d.items.map(q=>q.code)));
    for(const p of rule.simulate(days,cfg).held)codes.add(p.code);
    const pending=[...codes];
    let failed=0;
    notice('核对组合日线 · '+pending.length+' 只');
    await Promise.all(Array.from({length:Math.min(5,pending.length)},async()=>{
      while(pending.length){
        const code=pending.pop();
        try{
          const [bars,raw]=await Promise.all([getBars(code),getRaw(code).catch(()=>[])]);
          signal.throwIfAborted();
          const byDate=new Map(bars.map(q=>[q.date,q])),rawMap=new Map(raw.map(q=>[q.date,q]));
          for(const d of next.slice(-35)){
            const b=byDate.get(d.date);
            if(!rule.usable(b))continue;
            const {open,high,low,close,vol}=b;
            const rawDay=rawMap.get(d.date);
            const original=d.quotes[code];
            d.quotes[code]={open,high,low,close,vol,
              rawOpen:rule.usable(rawDay)?rawDay.open:original?.rawOpen,
              rawClose:rule.usable(rawDay)?rawDay.close:original?.rawClose};
          }
        }catch{signal.throwIfAborted();failed++;}
      }
    }));
    signal.throwIfAborted();
    days=next;stored=true;write('sessions',days);draw();
    notice((gap?'交易日记录中断，已从近期名单重新模拟。':'')+(closed?'收盘模拟 · 实际开盘前请核对最新交易日及报价':'盘中或收盘待核对 · 仅显示上一收盘计划，不追单')+
      (failed?' · '+failed+' 只取数失败':''));
  }
  notice('正在等待收盘数据核对');draw();
  return {sync,notice};
}
