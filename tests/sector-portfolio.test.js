const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../sector-portfolio');
const bar={open:10,close:10,low:9.7,high:10.4,vol:100};
const wick={open:10,close:10.2,low:9.6,high:10.3,vol:49};
const code=i=>String(i+1).padStart(6,'0');
const signal=i=>({code:code(i),name:'公司',tag:'正式 · R3',rank:0,score:80});
function sample(size,days=20){
  const items=Array.from({length:size},(_,i)=>signal(i));
  return Array.from({length:days},(_,i)=>({
    date:'2026-01-'+String(i+1).padStart(2,'0'),items:i?[]:items,
    quotes:Object.fromEntries(items.map(q=>[q.code,bar]))
  }));
}
test('N3 requires strict half volume and both lower-shadow conditions',()=>{
  assert.equal(P.n3(bar,wick),true);
  for(const b of [{vol:50},{low:9.61},{high:10.6},{vol:0},{open:NaN}])assert.equal(P.n3(bar,{...wick,...b}),false);
  assert.equal(P.n3(bar,{...bar,vol:1,low:10,high:10}),false);
});
test('exclude watch, preview, near and latent, preserve S7 confirmation',()=>{
 const rows=['正式 · R8 / R3','E9 观察 · R8','潜伏 · 80','接近 · 行业','S7-B × R1','S7-F × R8'].map((l,i)=>({...signal(i),labels:[l]}));
 assert.deepEqual(P.signals(rows).map(s=>s.code),[code(0),code(4),code(5)]);
});
test('D+5 is inclusive, D+6 opens, evaluate at 13 days, replay is deterministic',()=>{
 const a=sample(1);a[5].quotes[code(0)]=wick;
 const r=P.simulate(a);
 assert.equal(r.trades.length,2);
 assert.deepEqual(r.trades.map(q=>[q.buy,q.sell]),[[a[1].date,a[4].date],[a[6].date,a[19].date]]);
 assert.ok(r.equity<1000000);
 assert.deepEqual(P.simulate(a),r);
 assert.equal(P.simulate(a,{wait:3}).trades.length,1);
 assert.equal(P.simulate(a.slice(0,6)).plan[0].term,13);
 a[2].quotes[code(0)]=wick;
 assert.equal(P.simulate(a).trades.length,1);
 delete a[2].quotes[code(0)];
 assert.equal(P.simulate(a).trades.length,1);
});
test('shared daily cap and five seats, no recycling same-day sale',()=>{
 const a=sample(9,6),items=a[0].items;
 a[1].items=items.slice(3);a[3].items=items.slice(6);
 assert.equal(P.simulate(a.slice(0,1)).plan.length,3);
 assert.equal(P.simulate(a.slice(0,2)).plan.length,2);
 assert.equal(P.simulate(a.slice(0,4)).plan.length,0);
 assert.equal(P.simulate(a).trades.length,5);
});
test('N3 before direct, no leverage, fixed split and dynamic pool',()=>{
 const a=sample(4,6);a[5].quotes[code(0)]=wick;
 a[5].items=a[0].items;
 const r=P.simulate(a);assert.ok(r.plan[0].special);assert.equal(r.plan.length,3);
 assert.equal(new Set(r.plan.map(q=>q.code)).size,3);
 assert.equal(r.plan[0].budget,r.plan[1].budget);
 const fixed=P.simulate(a,{mode:1});
 assert.equal(fixed.plan[0].budget,20000);
 assert.ok(fixed.plan[1].budget>170000);
 assert.equal(P.simulate(a,{mode:9}).plan[0].budget,180000);
});
test('skip locked opens and ST, delay exits at a limit or missing bar',()=>{
 const a=sample(3,7);
 a[1].quotes[code(0)]={...bar,open:11,high:11};
 a[1].restricted=[code(1)];
 a[4].quotes[code(2)]={...bar,close:9,low:9};
 delete a[5].quotes[code(2)];
 const r=P.simulate(a);assert.equal(r.trades.length,1);assert.equal(r.skips.length,2);
 assert.equal(r.trades[0].sell,a[6].date);
});
test('cash, commissions and lot minimums',()=>{
 assert.equal(P.quote(10000,10,'000001','2026-01-01').qty,900);
 assert.equal(P.quote(10000,70,'688001','2026-01-01'),null);
 assert.equal(P.fee(10000,'2026-01-01',true),15.1);
 const r=P.simulate(sample(1,5));assert.equal(r.equity,1000000+r.trades[0].pnl);
});
test('journal does not import unclosed days, and keeps older holdings in later windows',()=>{
 const ds=sample(20).map(d=>d.date);
 const s={date:ds[0],items:[{name:'甲',code:code(0),labels:['正式 · R8']}]};
 const first=P.journal([], [s],ds.slice(0,10));
 assert.equal(first[0].items.length,1);
 const full=P.journal(first,[{date:ds[19],items:s.items}],ds.slice(8,19));
 assert.equal(full.length,19);
 assert.equal(full[0].items.length,1);
 assert.equal(full.at(-1).date,ds[18]);
});
test('original open sets lot size while adjusted path handles a split',()=>{
 const data=sample(1,5);
 for (const [i,d] of data.entries()) d.quotes[code(0)]={...bar,rawOpen:i<2?20:10,rawClose:i<2?20:10};
 const r=P.simulate(data);
 assert.equal(r.trades[0].qty,9900);
 assert.ok(r.trades[0].pnl<0 && r.trades[0].pnl>-1000);
});
