'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const r=require('../sector-resonance');
const samples=r.history(require('../sector-samples'));

test('positions use open left and closed right intervals, Q2 also stands alone',()=>{
  assert.deepEqual(r.tags(28,15),[]);
  assert.deepEqual(r.tags(25,19),['120Q2']);
  assert.deepEqual(r.tags(30,20),['R8','R3','R1','120Q2']);
  assert.deepEqual(r.tags(35,20),['R8','R3','R2','120Q2']);
  assert.deepEqual(r.tags(33,25),['R8']);
  assert.deepEqual(r.tags(36,18),['120Q2']);
  assert.deepEqual(r.tags(29,25.1),[]);
});
const bars=Array.from({length:120},(_,i)=>({
  date:new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10),
  low:10,high:i<60?20:16,close:11.8,vol:i===119?120:100
}));
const date=bars.at(-1).date;
test('E9 needs MA5 rising as well as close above MA20',()=>{
  const idx=bars.slice(-20).map(b=>({...b}));
  idx.at(-1).close=12;
  assert.ok(r.market(idx).pass);
  idx.at(-6).close=12;
  assert.ok(!r.market(idx).pass);
  idx[0].close=30;
  idx.at(-6).close=11;
  assert.ok(!r.market(idx).pass);
  assert.throws(()=>r.market(idx.slice(1)));
});
test('positions include signal bar, volume reference excludes it and ignores zero volume',()=>{
  const a=bars.map(b=>({...b}));
  assert.deepEqual(r.analyze(a,date).tags,['R8','R3','R1','120Q2']);
  assert.throws(()=>r.analyze(a,'2026-01-01'));
  assert.equal(r.analyze(a.slice(1),date),null);
  a.at(-1).vol=200;
  a.at(-1).high=19;
  assert.deepEqual(r.analyze(a,date).tags,['120Q2']);
  a.at(-1).vol=201;
  assert.equal(r.analyze(a,date),null);
  a.at(-1).vol=119;
  assert.equal(r.analyze(a,date),null);
  a.at(-1).vol=130;
  a.at(-5).vol=0;
  assert.equal(r.analyze(a,date),null);
});
test('exclude leaders, cached or incomplete data, ST and 3% gain. Deduplicate by code and prefer close',()=>{
  const q={date,symbol:'sz000001',code:'000001',amount:100,price:10,change:2,name:'示例'};
  const row={date,lead:{code:'000002'},board:{name:'一级'},up:[{}],failed:[],
    strength:{score:75,ratio:1.4,available:100},
    members:[q,{...q,code:'000002'},{...q,code:'000003',name:'*ST样例'},{...q,code:'000004',change:3}]};
  const preview={...row,board:{name:'二级'},strength:{...row.strength,score:85,available:90}};
  assert.equal(r.collect([preview],date)[0].preview,'暂评');
  const stocks=r.collect([preview,row],date);
  assert.equal(stocks.length,1);
  assert.equal(stocks[0].preview,'');
  assert.deepEqual(stocks[0].boards.map(b=>b.name),['一级','二级']);
  for (const changes of [{cached:true},{date:''},{failed:null},{strength:{...row.strength,ratio:null}},{strength:{...row.strength,score:74}}])
    assert.equal(r.collect([{...row,...changes}],date).length,0);
});
test('replay matches original backtest counts, wins and mean returns',()=>{
  assert.equal(samples.length,1021);
  assert.equal(new Set(samples.map(s=>s.date+s.code)).size,1021);
  assert.equal(new Set(samples.map(s=>s.date)).size,180);
  const reference={
    R8:[520,289,508,57.31,.95,58.46,1.77,56.54,1.52],
    R3:[253,139,247,57.31,.72,59.68,1.44,57.71,1.04],
    R1:[143,77,142,60.14,.87,62.24,1.9,55.94,1.53],
    R2:[110,62,105,53.64,.53,56.36,.85,60,.4],
    '120Q2':[754,406,729,52.79,.71,54.24,1.17,56.1,1.27]
  };
  for (const [id,expected] of Object.entries(reference)) {
    const [all,recent,strict]=['all','recent','strict'].map(p=>r.stats(samples,id,p));
    assert.deepEqual([all.count,recent.count,strict.count,...all.values.flatMap(v=>[+v.win.toFixed(2),+v.avg.toFixed(2)])],expected);
  }
});
test('daily mean weights each buy date equally while hit rate is per trade',()=>{
  const rows=[1,2,-3].map((v,i)=>({buy:i<2?'2026-01-05':'2026-01-06',tags:['R8'],returns:[v,v,v]}));
  const v=r.stats(rows,'R8','all').values[0];
  assert.equal(v.avg,0);
  assert.equal(v.daily,-.75);
  assert.equal(v.win.toFixed(2),'66.67');
});
test('E9 changes the destination, never the stock filters or history',()=>{
  const close={code:'000001',preview:'',tags:['R8','R3','R1','120Q2']};
  const independent={code:'600002',preview:'',tags:['120Q2']};
  const pending=[{code:'000003',preview:'暂评'},{code:'000004',preview:'盘中'}];
  const complete=[close,independent],rows=[...complete,...pending];
  const baseline=r.stats(samples,'R1','all');
  assert.deepEqual(r.classify(rows,false),{formal:[],watch:complete,pending});
  assert.deepEqual(r.classify(rows,true),{formal:complete,watch:[],pending});
  assert.deepEqual(r.classify([],false),{formal:[],watch:[],pending:[]});
  assert.deepEqual(r.classify(rows,null),{formal:[],watch:[],pending});
  assert.deepEqual(r.stats(samples,'R1','all'),baseline);
});

const prev={date:'2026-12-25',pass:false}, now={date:'2026-12-28',pass:false};
const candidate={date:prev.date,code:'000001',name:'测试',tags:r.tags(28,18),
  boards:[{id:6,name:'一级',score:80},{id:7,name:'二级',score:77}]};
const board=(id,score)=>({board:{id},date:now.date,members:[{code:candidate.code,change:9}],
  strength:{score,available:100,complete:true,ratio:1.3,intraday:false}});
test('S7 keeps T positions and industry identity, merges overlaps, and allows a stock to leave the E screen',()=>{
  const rows=[board(6,80),board(7,78)];
  const hits=r.confirmS7([candidate],rows,prev,now);
  assert.equal(hits.length,1);
  assert.deepEqual(hits[0].matches.map(b=>b.models),[['B'],['F','B']]);
  assert.deepEqual(r.confirmS7([{...candidate,tags:r.tags(34,25)}],rows,prev,now)[0].matches.map(b=>b.models),[['F']]);
  assert.deepEqual(r.confirmS7([candidate],[board(6,75)],prev,now)[0].matches[0].models,['B']);
  assert.deepEqual(r.confirmS7([{...candidate,tags:['120Q2']}],rows,prev,now),[]);
});
test('S7 rejects a passing E9, wrong session, stale membership and partial scores on either side',()=>{
  const row=board(6,82);
  for(const bad of [board(6,74),board(8,99),{...row,date:prev.date},{...row,members:[]},{...row,cached:true},
    ...[{complete:false},{intraday:true},{available:90},{ratio:null}].map(s=>({...row,strength:{...row.strength,...s}}))])
    assert.deepEqual(r.confirmS7([candidate],[bad],prev,now),[]);
  for(const bad of [{date:now.date},{preview:'盘中'},{boards:[{id:6,score:74}]},{boards:[{id:6,score:80,preview:'暂评'}]}])
    assert.deepEqual(r.confirmS7([{...candidate,...bad}],[row],prev,now),[]);
  assert.deepEqual(r.confirmS7([candidate],[row],{...prev,pass:true},now),[]);
  assert.deepEqual(r.confirmS7([candidate],[row],prev,{...now,pass:true}),[]);
});
test('S7 history preserves horizon-specific sample sizes and zero loss when all trades rose',()=>{
  assert.deepEqual(r.s7Models.F.all.results[1],[34,73.53,4.36,-12.72]);
  assert.deepEqual(r.s7Models.F.strict.results[2],[26,61.54,1.19,-14.79]);
  assert.deepEqual(r.s7Models.B.all.results[2],[29,68.97,3.48,-7.34]);
  assert.deepEqual(r.s7Models.B.recent.results[2],[7,100,4.53,0]);
});
