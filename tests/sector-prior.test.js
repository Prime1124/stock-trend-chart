'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const prior=require('../sector-prior');
const strength=require('../sector-strength');
const calendar=[14,15,16,17,18,21,22,23,24,25,28].map(d=>'2026-12-'+d);
const date=calendar.at(-1);
const row={date,board:{feed:'sw-a',id:10,name:'行业'},members:['000001','000002','000003'].map((code,i)=>({
  symbol:'sz'+code,code,price:10,floatCap:(i+1)*100
}))};
const prices=code=>({code:'cn_'+code,status:0,hq:calendar.slice(0,-1).reverse().map(day=>
  [day,'8','8','0.2',day.endsWith('24')?'3.00%':'-2.00%','7','9',day.endsWith('25')?'150':'100','2100','2.1%'])});
function make() {
  const storage=new Map();
  const scores=strength.create(async()=>calendar.map(day=>[day,1,1,1,1,100]),()=>date+'T15:30:00',
    ()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}));
  const poolDays=[],loads=[];
  const args={rows:[row],calendar,scores,strength,signal:new AbortController().signal,note:()=>{},
    rank:(board,past,d,pools)=>{
      assert.equal(past.length,3);
      assert.equal(past[2].floatCap,240);
      assert.equal(past[0].amount,21000000);
      return {board,count:3,core:past[2],change:past[0].change,date:d,...pools};
    },
    poolsFor:async day=>{poolDays.push(day);return {up:day.endsWith('24')?[{c:'000003',lbc:2,p:8000}]:[],failed:[]};},
    load:async codes=>{loads.push(codes);return codes.map(prices);}
  };
  return {scores,storage,args,poolDays,loads};
}
test('on Monday use Thursday and Friday, not calendar days. Store base strength only and reuse',async()=>{
  const {scores,storage,args,poolDays,loads}=make();
  args.rows.push({...row,board:{...row.board,id:11}});
  await prior.fill(args);
  assert.deepEqual(poolDays,calendar.slice(-3,-1));
  assert.equal(loads.length,1);
  assert.equal(loads[0].length,3);
  const history=JSON.parse(storage.get('leaders.daily.v1'));
  assert.equal(history.length,2);
  const values=history[0][1];
  assert.ok(values.every(p=>p.rebuilt));
  assert.ok(values[0].value>values[1].value);
  await prior.fill(args);
  assert.equal(loads.length,1);
  const today={...row,count:3,up:[],failed:[],time:'15:00:00',change:0,core:{...row.members[1],change:1}};
  await scores.enrich([today],args.signal,calendar);
  assert.equal(today.strength.complete,true);
  assert.equal(today.strength.available,100);
  assert.equal(scores.point(row,date).rebuilt,undefined);
});
test('existing closing record has priority and the missing day alone is requested',async()=>{
  const {scores,args,poolDays}=make();
  const old={...row,date:calendar.at(-2),time:'15:01:00',count:3,change:4,up:[],failed:[],core:{...row.members[0],change:2}};
  await scores.enrich([old],args.signal,calendar);
  await prior.fill(args);
  assert.deepEqual(poolDays,[calendar.at(-3)]);
  assert.deepEqual(scores.point(row,old.date),{date:old.date,value:old.strength.base});
  assert.ok(scores.point(row,calendar.at(-3)).rebuilt);
});
test('missing pools, bad constituent data, unverified dates and cancelled runs cannot invent scores',async()=>{
  const {scores,args}=make();
  args.poolsFor=async d=>d===calendar.at(-3)?{}:{up:[],failed:[]};
  args.load=async codes=>codes.map(c=>({...prices(c),hq:prices(c).hq.slice(0,3)}));
  assert.match(await prior.fill(args),/股池/);
  for (const day of calendar) assert.equal(scores.point(row,day),undefined);
  const bad=prices('000001');
  bad.hq[0][8]='--';
  assert.equal(prior.parse(bad,calendar[0],date),null);
  assert.equal(prior.parse(prices('000001'),calendar[0],calendar.at(-3)),null);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(()=>prior.fill({...args,signal:controller.signal}),{name:'AbortError'});
});
test('only historical queries allow a later watermark and validate the session from closing prices',async()=>{
  const {createLeaderFeeds}=require('../sector-feeds');
  const pool=[{c:'000001',p:8000}];
  const feeds=createLeaderFeeds({topicPool:async()=>({tc:1,qdate:20261228,pool})});
  const d=calendar.at(-2);
  assert.deepEqual(await feeds.poolReader()(d),{});
  const historical=await feeds.poolReader(true)(d);
  assert.deepEqual(historical,{up:pool,failed:pool});
  const series=new Map([['000001',[{date:d,price:8},{date,price:9}]]]);
  assert.ok(prior.matches(pool,d,series));
  assert.ok(!prior.matches(pool,date,series));
  assert.ok(!prior.matches(pool,calendar.at(-3),series));
});
test('isolates new listings and suspended members without using the signal date for either base score',async()=>{
  const {scores,args}=make();
  const special=[{code:'603213',amount:0},{code:'688815',name:'N样例',amount:10}];
  args.rows=[{...row,members:[...row.members,...special]}];
  const batches=[];
  args.load=async (codes,start,end)=>{
    batches.push(codes);
    if (codes.includes('688815')) {
      assert.equal(end,date);
      assert.equal(codes.length,2);
      return codes.map(c=>({status:0,code:'cn_'+c,hq:[[c==='688815'?date:'2026-12-03',8,8,0,'0%',8,8,100,100]]}));
    }
    assert.equal(end,calendar.at(-2));
    return codes.map(prices);
  };
  await prior.fill(args);
  assert.equal(batches.length,2);
  assert.ok(scores.point(row,calendar.at(-2)) && scores.point(row,calendar.at(-3)));
});
test('S7 rebuilds Friday composite from Wednesday and Thursday even when daily scores are cached', async()=>{
  const {args,poolDays,scores}=make();
  await prior.fill(args);
  const previous=[];
  await prior.fill({...args,previous});
  assert.deepEqual(poolDays.slice(-2),[calendar.at(-4),calendar.at(-2)]);
  assert.equal(previous.length,1);
  const [friday]=previous;
  assert.equal(friday.date,calendar.at(-2));
  assert.equal(friday.strength.available,100);
  assert.deepEqual(friday.strength.prior.map(p=>p.date),calendar.slice(-4,-2));
  assert.equal(friday.strength.base,scores.point(row,friday.date).value);
  assert.equal(friday.members[0].change,-2);
});
test('a gap before T blocks S7 but does not invalidate T+1 base history',async()=>{
  const {args,scores}=make();
  const read=args.poolsFor, previous=[];
  await prior.fill({...args,previous,poolsFor:d=>d===calendar.at(-4)?{}:read(d)});
  assert.deepEqual(previous,[]);
  assert.ok(scores.point(row,calendar.at(-2)));
  assert.ok(scores.point(row,calendar.at(-3)));
});
