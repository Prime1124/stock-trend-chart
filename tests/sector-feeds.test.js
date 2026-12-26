'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {leaderSnapshots, leaderCandidates, createLeaderFeeds} = require('../sector-feeds');

function row(i,feed='cn') {
  return {board:{id:i,name:'板块'+i,feed},count:1,date:'2026-12-25',byCode:{},up:[],failed:[]};
}
function storage() {
  const data = new Map();
  global.localStorage = {getItem:k=>data.get(k), setItem:(k,v)=>data.set(k,v)};
  return data;
}

test('theme cache keeps only successful rows, retains timestamps and expires after seven days',()=>{
  const data = storage();
  const cache = leaderSnapshots();
  cache.save('theme',[row(1),{board:{id:'2'},error:'timeout'}]);
  const older = cache.read('theme')[0];
  cache.save('theme',[row(3),older]);
  cache.save('theme',[]);
  const restored = leaderSnapshots().read('theme');
  assert.deepEqual(restored.map(r=>r.board.id),[3,1]);
  assert.equal(restored[1].saved,older.saved);
  assert.ok(restored.every(r=>r.cached));
  const [key] = data.keys();
  restored[0].saved-=8*86400000;
  data.set(key,JSON.stringify(restored));
  assert.deepEqual(leaderSnapshots().read('theme').map(r=>r.board.id),[1]);
  data.set(key,'not valid JSON');
  assert.deepEqual(leaderSnapshots().read('theme'),[]);
});
test('storage failures do not prevent recovery in memory or mix tabs',()=>{
  global.localStorage={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
  const cache = leaderSnapshots();
  for(let i=0;i<100;i++)cache.save('industry',[row(i,'industry')]);
  assert.equal(cache.read('industry').length,80);
  assert.equal(cache.read('industry')[0].board.id,99);
  assert.equal(cache.read('theme').length,0);
  assert.notEqual(cache.id(row(1,'xgb')),cache.id(row(1,'cn')));
});
test('limit-up matches take priority over raw sector gain when choosing up to 12 candidates',()=>{
  const list=Array.from({length:20},(_,i)=>'gn_'+i+',板块'+i+',15,0,0,'+i+',0,0,sz'+String(i).padStart(6,'0'));
  list.push('invalid','gn_small,样本小,1,0,0,100,0,0,sz000000');
  const candidates=leaderCandidates(list,[{c:'000000'}]);
  assert.equal(candidates.length,12);
  assert.deepEqual(candidates.slice(0,2).map(v=>v.id),['gn_0','gn_19']);
});
test('pool reader deduplicates requests and rejects truncated and mismatched data',async()=>{
  let calls=0;
  const {poolReader}=createLeaderFeeds({topicPool:async (kind,date)=>{
    calls++;
    return {qdate:20261225,pool:[{c:'000001'}],tc:kind==='up'?1:2};
  }});
  const get=poolReader();
  const [a,b]=await Promise.all([get('2026-12-25'),get('2026-12-25')]);
  assert.deepEqual(a,{up:[{c:'000001'}]});assert.equal(a,b);assert.equal(calls,2);
  assert.deepEqual(await get('2026-12-24'),{});
});
test('bad dates or one failed board never enter the ranking',async()=>{
  const {full}=createLeaderFeeds({sectorQuotes:{members: async id=>{
    if(id===1)throw Error('quote error');
    return [{date:'2026-12-25'}];
  }},rank:()=>({count:1})});
  const signal=new AbortController().signal;
  const run=(id,day)=>full({id},signal,async()=>({}),day);
  const [missing,stale,ok]=await Promise.all([run(1),run(2,'2026-12-26'),run(3,'2026-12-25')]);
  assert.ok(missing.error);assert.ok(stale.error);assert.equal(ok.count,1);
});
