const test=require('node:test');
const assert=require('node:assert/strict');
const s=require('../sector-strength.js');
const board=(patch={})=>({
  date:'2026-12-25',time:'15:00:00',count:60,change:3,board:{name:'测试',id:120,feed:'cn'},
  up:[5,4,3,2,1,1,1].map(lbc=>({lbc})),failed:[],
  core:{change:3,symbol:'sz000001',code:'000001'},...patch
});
const history=(...values)=>values.map((value,i)=>({date:'2026-12-'+(23+i),value}));
const calendar=[14,15,16,17,18,21,22,23,24,25].map(d=>'2026-12-'+d);
const candles=calendar.map((day,i)=>[day,1,1,1,1,i===8?150:100]);

test('weights add up to 100, strength and stage are separately explainable',()=>{
  const x=s.evaluate(board(),1.5,history(70,90));
  assert.deepEqual(x.parts.map(p=>p.points),[20,15,20,15,10,10,10]);
  assert.deepEqual([x.available,x.raw,x.score,x.stage,x.stars],[100,100,100,'高潮期',5]);
  const declining=s.evaluate(board({core:{change:-3}}),3,history(90,90));
  assert.equal(declining.parts[2].points,0);
  assert.notEqual(declining.stage,'主升期');
  const gappy=s.evaluate(board({up:[{lbc:5},{lbc:1}],failed:[{},{}]}),1);
  assert.equal(gappy.parts[3].points,3);
  assert.equal(gappy.parts[5].points,5);
});
test('no invented history, no score where the sample is invalid',()=>{
  const x=s.evaluate(board(),null,history(90,null));
  assert.equal(x.available,82);
  assert.equal(x.parts[6].points,null);
  assert.equal(x.complete,false);
  assert.equal(x.stage,'强势共振');
  assert.equal(s.evaluate(board({failed:undefined}),1).available,80);
  assert.equal(s.evaluate(board({failed:[],up:[]}),1).parts[5].points,0);
  for(const patch of [{board:{feed:'em'}},{up:undefined},{core:null},{count:2},{up:[{lbc:undefined}]}]){
    assert.ok(s.evaluate(board(patch),1).reason);
  }
});
test('stage requires prior sessions, handles retreat, launch, divergence and main trend',()=>{
  const weaker=board({up:[{lbc:4}],change:-2,failed:[{},{}],core:{change:-2}});
  assert.equal(s.evaluate(weaker,1,history(80,75)).stage,'退潮期');
  assert.equal(s.evaluate(weaker,1,history(30,28)).stage,'分歧期');
  const rising=board({up:[1,1,1,2,3].map(lbc=>({lbc}))});
  assert.equal(s.evaluate(rising,1.5,history(20,25)).stage,'启动期');
  assert.equal(s.evaluate(rising,1.5,history(60,65)).stage,'主升期');
});
test('volume uses exactly the prior five observations, history refuses gaps and future observations',()=>{
  assert.equal(s.volume(candles,'2026-12-24'),1.5);
  assert.equal(s.volume(candles,'2026-12-14'),null);
  assert.equal(s.volume(candles,'2026-12-28'),null);
  const prior=s.history(calendar,'2026-12-25',history(72,null,90));
  assert.deepEqual(prior.map(v=>v.value),[null,null,72,null]);
  assert.equal(s.evaluate(board(),1.5,prior).complete,false);
});
test('storage records only complete closes, deduplicates same session and isolates feeds',async()=>{
  const storage=new Map();
  const store=()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)});
  const make=()=>s.create(async()=>candles,()=> '2026-12-25T16:00:00',store);
  const run=async (controller,patch)=>{
    const row=board(patch);
    await controller.enrich([row],new AbortController().signal);
    return row.strength;
  };
  const c=make();
  await run(c,{date:calendar[7]});
  await run(c,{date:calendar[7]});
  await run(c,{date:calendar[8],time:'14:59:00'});
  await run(c,{date:calendar[8],cached:true});
  assert.equal((await run(c,{})).complete,false);
  await run(c,{date:calendar[8]});
  const latest=await run(make(),{});
  assert.ok(latest.complete);
  assert.equal(latest.available,100);
  assert.equal((await run(make(),{board:{feed:'xgb',id:120,name:'测试'}})).complete,false);
  assert.equal(JSON.parse(storage.get('leaders.daily.v1'))[0][1].length,3);
});
test('order is stable, skips stale/invalid records and supports original order',()=>{
  const item=score=>board({strength:{score,available:100}});
  const rows=[item(38),{...item(99),cached:true},item(82),{error:'failed'}];
  const sorted=s.order(rows,true);
  assert.deepEqual(sorted.map(r=>r.position),[1,2,null,null]);
  assert.equal(sorted[0].strength.score,82);
  assert.equal(s.order(rows,false)[0].strength.score,38);
  assert.equal(rows[0].position,undefined);
});
