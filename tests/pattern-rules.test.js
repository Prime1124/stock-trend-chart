'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {match, valid} = require('../pattern-rules.js');
function bar(i, o = 10, c = 10, l = Math.min(o,c), v = 100) {
  const d = new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10);
  return {d, o, c, h:Math.max(o,c), l, v};
}
const prior = Array.from({length:60}, (_,i)=>bar(i));
const start = bar(60,10,11,10,250);
const dates = new Set([start.d]);
const run = (mid,x) => match([...prior,start,...mid],x,dates).map(h=>h.id);
test('① Requires a close below and a first recovery strictly above the low within 10 sessions',()=>{
  const pull = [bar(61,10.2,9.9)], x = bar(62,9.91,10.01);
  assert.deepEqual(run(pull,x),[0]);
  assert.deepEqual(run(pull,{...x,c:10}),[]);
  assert.deepEqual(run([bar(61,10.2,10,9.9)],x),[]);
  assert.deepEqual(run([...pull,bar(62,10,10.1),bar(63,10,9.9)],bar(64,9.9,10.1)),[]);
  const long = Array.from({length:10},(_,i)=>bar(i+61,9.9,9.95));
  assert.deepEqual(run(long.slice(0,9),bar(70,10,10.1)),[0]);
  assert.deepEqual(run(long,bar(71,10,10.1)),[]);
});
test('②③ Half-volume threshold, held high-volume low and changing intraday quotes',()=>{
  const y = bar(61,10.8,10.4,10.1,125), x = bar(62,10.4,10.8,10);
  assert.deepEqual(run([y],x),[1,2]);
  assert.deepEqual(run([y],{...x,c:10.79}),[]);
  assert.deepEqual(run([{...y,v:126}],x),[2]);
  assert.deepEqual(run([y],{...x,l:9.98}),[]);
  assert.deepEqual(run([bar(61,10.6,11,10.5,300),bar(62,10.8,10.4,10.1,125)],bar(63,10.4,10.8,10)),[1]);
});
test('④ 3–5 lower-volume sessions, breakout and deviation constraints',()=>{
  for (const n of [2,3,4,5,6]) {
    const mid=Array.from({length:n},(_,i)=>bar(61+i,10.45,10.3,10.1,99));
    const a=bar(60,9.9,10.55,9.9,200);
    const history=[...prior,a,...mid], x=bar(61+n,10.3,10.8);
    const screen=quote=>match(history,quote,new Set()).map(h=>h.id);
    assert.deepEqual(screen(x),n>=3&&n<=5?[3]:[]);
    assert.deepEqual(screen({...x,c:10.5}),[]);
    assert.deepEqual(screen(bar(61+n,10.3,11.5)),[]);
    mid[0].v=200;
    assert.deepEqual(screen(x),[]);
  }
});
test('No result on malformed snapshot or insufficient history',()=>{
  assert.equal(valid({...start,v:0}),false);
  assert.equal(valid({...start,l:NaN}),false);
  assert.equal(valid({...start,h:10}),false);
  assert.deepEqual(match([start,bar(61,10.8,10.4)],bar(62,10.4,10.9),dates),[]);
});
