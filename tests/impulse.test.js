'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {detect,project}=require('../impulse.js');
const bar=(l,h,i)=>({date:'2026-12-'+String(i+1).padStart(2,'0'),open:l,high:h,low:l,close:h,atr:.2});
const build=arr=>arr.map(([l,h],i)=>bar(l,h,i));
const sample=build([[10.95,11.74],[11.72,12.12],[11.35,11.98],[11.2,11.66],[11.38,12.07],[11.94,12.58],[12.15,12.46],[12.23,12.6],[12.45,12.67],[12.19,12.78],[11.82,12.29],[11.88,12.51],[12.05,12.48],[12.18,12.42],[12,12.38],[12.39,12.76],[12.43,12.67],[12.31,12.6],[12.41,12.63],[12.29,12.6],[12.37,12.9]]);
sample.at(-1).close=12.85;
const rounded=plan=>plan.future.map(p=>+p.value.toFixed(2));
test('the published example is recovered from OHLC, without symbol or date lookup',()=>{
  const m=detect(sample);
  assert.deepEqual(m.nodes.map(p=>p.value),[10.95,12.78,11.82]);
  assert.deepEqual(rounded(project(m,'equal')),[13.65,12.95,14.78]);
  assert.deepEqual(rounded(project(m,'extended')),[14.78,13.65,15.48]);
  const risk=project(m,'fail');
  assert.equal(risk.invalid,11.82);
  assert.equal(risk.future.at(-1).value,risk.invalid);
  assert.equal(risk.future.some(p=>p.n===5),false);
});
test('falling waves use mirrored geometry and upper invalidation',()=>{
  const r=sample.map(b=>({...b,open:30-b.open,close:30-b.close,high:30-b.low,low:30-b.high}));
  const m=detect(r,60,-1);
  assert.equal(m.side,-1);
  assert.deepEqual(rounded(project(m,'equal')),[16.35,17.05,15.22]);
  assert.equal(project(m,'fail').invalid,18.18);
});
test('unconfirmed extremes stay tentative and range changes do not carry old pivots',()=>{
  assert.ok(detect(sample.slice(0,10),60,1).tentative);
  assert.ok(detect(sample.slice(0,11),60,1).tentative);
  assert.equal(detect(sample.slice(0,12),60,1).nodes.length,2);
  assert.ok(detect(sample,6).reason);
  for(const b of [[],Array(20).fill(bar(10,10,0)),sample.concat([bar(0,1,4)])])assert.deepEqual(project(detect(b),'equal').future,[]);
});
test('invalidated second low removes the old third wave and its projections',()=>{
  const m=detect(sample.concat([bar(11.4,12.4,21)]),60,1);
  assert.match(m.reason,/失效/);
  assert.equal(project(m,'equal').future.length,0);
});
test('an exceeded price is marked observed and the next retracement uses the new high',()=>{
  const m=detect(sample.concat([bar(12.8,14,21)]),60,1);
  const r=project(m,'equal');
  assert.ok(r.future[0].observed);
  assert.deepEqual(rounded(r),[14,13.17,15]);
  assert.ok(!project(m,'extended').future[0].observed);
});
test('later stages do not redraw confirmed history, complete impulses stop',()=>{
  const third=sample.concat(build([[12.8,14.1],[13.46,13.89],[13.2,13.65]]));
  const fourth=third.concat(build([[13.38,13.75],[13.4,13.9]]));
  const fifth=fourth.concat(build([[13.9,15.1],[14.3,14.7],[14.25,14.6]]));
  for(const [series,n] of [[third,4],[fourth,5],[fifth,6]]){
    const m=detect(series,60,1);
    assert.equal(m.nodes.length,n);
    assert.deepEqual(rounded(project(m,'equal')),rounded(project(m,'extended')));
    assert.equal(project(m,'equal').future.length,6-n);
  }
});
test('a deep second wave cannot produce an overlapping fourth',()=>{
  const m=detect(sample,60,1);
  m.nodes[2].value=11.4;
  const r=project(m,'equal');
  assert.deepEqual(r.future.map(p=>p.n),[3]);
  assert.match(r.message,/第 4 浪/);
});
