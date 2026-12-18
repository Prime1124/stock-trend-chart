'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {accepts,bucket,tails,analyze,eligible}=require('../pullback-rules.js');
function series(days=3) {
  const day=i=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);
  const bars=Array.from({length:25},(_,i)=>({d:day(i),o:10,c:10,l:9.98,h:10.05,v:100}));
  Object.assign(bars[24-days],{o:10,c:11,l:10,h:11,v:200});
  for(let i=25-days;i<24;i++) Object.assign(bars[i],{o:10.6,c:10.5,l:9.95,h:10.84,v:90});
  Object.assign(bars[24],{o:10.34,c:10.22,l:9.8,h:10.49,v:200});
  return bars;
}
const check=(bars,tail=true,code='002396')=>analyze(code,bars,bars.slice(-11,-1).map(b=>b.d),tail);
test('Pullback volume boundaries compare shares without rounding ratios',()=>{
  for(const [v,model] of [[69.99,null],[70,'I4'],[100,'I4'],[100.01,'I5'],[150,'I5'],[150.01,'I6'],[200,'I6'],[200.01,null]]) {
    assert.equal(bucket(v,100),model);
  }
  assert.equal(bucket(0.07,0.1),'I4');
  assert.equal(bucket(0.03,0.02),'I5');
});
test('Use unadjusted integer fen and the Shanghai/Shenzhen universe',()=>{
  assert.deepEqual(tails({o:12.22,h:13.22,l:11.02,c:12.22}),['开 12.22','收 12.22','高 13.22']);
  for (const s of ['1.688001','0.300001','0.000001','1.600000']) assert.ok(accepts(s));
  assert.ok(!accepts('0.920002'));
  const bars=series();bars.at(-1).c=10.21;
  assert.ok(check(bars).reason);
  assert.equal(check(bars,false).model,'I4');
  assert.ok(!eligible({previous:10.21},bars.at(-1),false));
  assert.ok(eligible({previous:10.23},bars.at(-1),false));
});
test('Window is 1 through 10 inclusive, reference is latest limit, not the previous day volume',()=>{
  for (const n of [1,3,10]) {
    const h=check(series(n));
    assert.equal(h.days,n);assert.equal(h.model,'I4');assert.equal(h.ratio,100);
  }
  assert.ok(check(series(11)).reason);
  const bars=series();
  Object.assign(bars.at(-2),{c:11.55,h:11.55,l:10.4});
  assert.match(check(bars).reason,/最低价/);
});
test('Intraday low may break support. Close must hold low, fall below both previous close and limit',()=>{
  const bars=series();Object.assign(bars.at(-1),{o:10.22,c:10});
  assert.equal(check(bars).model,'I4');
  for(const c of [9.99,10.5,10.6]){bars.at(-1).c=c;assert.ok(check(bars).reason);}
  bars.at(-2).c=11.2;bars.at(-1).c=11;
  assert.ok(check(bars).reason);
});
test('STAR uses 20%, gaps and insufficient history are rejected',()=>{
  const bars=series();
  assert.ok(check(bars,true,'688001').reason);
  bars.at(-4).c=bars.at(-4).h=12;
  assert.equal(check(bars,true,'688001').model,'I4');
  assert.ok(check(bars.slice(-20),true,'688001').reason);
  const cal=bars.slice(-11,-1).map(b=>b.d);cal[8]='2025-12-30';
  assert.match(analyze('688001',bars,cal).reason,/缺失/);
});
test('Use the ex-rights reference on the anchor, and never look back across a later distribution',()=>{
  const {reference}=require('../pullback-rules.js');
  assert.equal(reference(30,{FHcontent:'10派10元送8股转12股'}),9.67);
  assert.equal(reference(10,{FHcontent:'10派0.05元'}),10);
  assert.equal(reference(10,{FHcontent:'配股'}),null);
  const bars=series();
  bars.at(-5).c=10.22;
  bars.at(-4).event={FHcontent:'10派2.2元'};
  assert.equal(check(bars).model,'I4');
  bars.at(-3).event={FHcontent:'10派1元'};
  assert.match(check(bars).reason,/除权/);
});
