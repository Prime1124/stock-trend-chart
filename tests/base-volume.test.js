'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze,sealed,flags,market}=require('../base-volume-rules.js');

function fixture(days=4) {
  const s=[];
  const add=(c,v,l=c-.1,h=c+.1)=>s.push({d:new Date(Date.UTC(2026,0,1+s.length)).toISOString().slice(0,10),o:c-.05,h,l,c,v});
  for (let i=0;i<8;i++) add(10,100);
  add(11,350,10,11);
  for (let i=0;i<days-2;i++) add(11.3,200,11);
  add(11.2,70);
  add(11.3,80);
  s.at(-1).o=11.35;
  add(11.38,160,11,11.4);
  s.at(-1).o=11.28;
  return s;
}
const check=(s,options)=>analyze('002396',s,options);

test('The reference is the pre-limit session. Rising shrink volumes are allowed with bullish engulfing.',()=>{
  const a=fixture();
  const r=check(a);
  assert.deepEqual([r.price,r.days,r.base.v,r.y.v,r.p.v,r.ratio,r.stage],[11,4,100,80,70,2,3]);
  assert.equal(flags(r,true,null).descending,false);
  for(const i of [-2,-3]) {
    const b=fixture();
    b.at(i).v=100;
    assert.match(check(b).reason,/未连续/);
  }
});
test('Only the latest completed limit up counts. Exclude the launch and current sessions from the window.',()=>{
  for (const n of [3,20]) assert.equal(check(fixture(n)).days,n);
  for (const n of [2,21]) assert.ok(check(fixture(n)).reason);
  assert.ok(check(fixture(4),{min:5}).reason);
  const a=fixture();
  a.at(-1).c=a.at(-1).h=12.43;
  assert.equal(check(a).days,4);
  a.at(-2).h=a.at(-2).c=12.32;
  assert.ok(check(a).reason);
});
test('Tick rounding, board limits, high-only touches and first five sessions',()=>{
  const a=fixture();
  a[7].c=10.05;
  for (const [code,p] of [['002396',11.06],['300123',12.06],['688123',12.06],['920100',13.07]]) {
    a[8].c=a[8].h=p;
    assert.equal(sealed(a,8,code),true);
    a[8].c=p-.01;
    assert.equal(sealed(a,8,code),false);
  }
  a[2].c=a[2].h=11;
  assert.equal(sealed(a,2,'600123'),false);
});
test('Support modes cover the entire adjustment and today',()=>{
  const a=fixture();
  a[9].l=10.67;
  assert.ok(check(a).reason);
  assert.equal(check(a,{support:'close'}).stage,3);
  assert.equal(check(a,{support:'recover'}).stage,3);
  a[9].l=10.66;
  assert.ok(check(a,{support:'recover'}).reason);
  a.at(-1).c=a.at(-1).l=10.96;
  assert.match(check(a,{support:'close',closed:false}).reason,/待收盘/);
});
test('Exclusive volume tiers use the full prior day, and separate provisional from closed',()=>{
  const a=fixture();
  for(const [v,n] of [[119.99,0],[120,1],[143.99,1],[144,2],[159.99,2],[160,3]]) {
    a.at(-1).v=v;
    assert.equal(check(a).stage,n);
    assert.equal(check(a).remaining,160-v);
  }
  assert.match(check(a,{closed:false}).label,/盘中/);
  assert.match(check(a).label,/收盘/);
  assert.equal(flags(check(a),true,160).morning,true);
  assert.equal(flags(check(a),false,null).morning,false);
});
test('Index must close above its rising MA20',()=>{
  const index=Array.from({length:21},(_,i)=>({c:3000+i}));
  assert.equal(market(index),true);
  index[0].c=3020;
  assert.equal(market(index),false);
  index[20].c=2999;
  assert.equal(market(index),false);
});
test('STAR quotes, main board quotes and either minute source convert to lots exactly once',()=>{
  const {quoteDivisor,morningLots}=require('../base-volume-rules.js');
  assert.equal(quoteDivisor({symbol:'1.688069',price:36.1,amount:247095302,volume:6648947}),100);
  assert.equal(quoteDivisor({symbol:'0.002396',price:24.74,amount:1810036305,volume:729407}),1);
  const points=Array.from({length:240},()=>[1234,100]);
  assert.equal(morningLots(points,24000),12000);
  assert.equal(morningLots(points,240),120);
  assert.equal(morningLots(points.slice(0,119),240),null);
  assert.equal(morningLots(points,100),null);
});

test('All volume tiers require bullish engulfing, even with reset or relaxed support',()=>{
  for (const v of [70,120,144,160,300]) {
    for (const [yo,yc,to,tc] of [
      [11.2,11.3,11.2,11.4],  // yesterday bullish
      [11.3,11.3,11.2,11.4],  // yesterday doji
      [11.35,11.3,11.31,11.4], // lower edge missed by a cent
      [11.35,11.3,11.3,11.34], // upper edge missed by a cent
      [11.35,11.3,11.3,11.3], // today doji
      [11.35,11.3,11.3,11.2] // today bearish
    ]) {
      const a=fixture();
      Object.assign(a.at(-2),{o:yo,c:yc});
      Object.assign(a.at(-1),{o:to,c:tc,v});
      for (const support of ['low','close','recover']) {
        assert.match(check(a,{support}).reason,/阳包阴/);
      }
    }
  }
});
test('Bodies can share both edges without engulfing either wick. Recheck the live price at close.',()=>{
  const a=fixture();
  Object.assign(a.at(-2),{h:11.6,l:11.05});
  Object.assign(a.at(-1),{o:11.3,c:11.35,l:11.25,h:11.4});
  assert.equal(check(a,{closed:false}).stage,3);
  assert.equal(check(a).stage,3);
  a.at(-1).c=11.34;
  assert.match(check(a,{closed:false}).reason,/暂未形成阳包阴/);
  assert.match(check(a).reason,/未形成阳包阴/);
});
