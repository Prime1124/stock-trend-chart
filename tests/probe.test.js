'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze,minuteSignal}=require('../probe-rules.js');

// Synthetic chronological series, in yuan and lots. The first 119 closes
// put the test wick near MA120 while the base sits below the 35th percentile.
function fixture() {
  const bars=[];
  function push(o,c,h,l,v=100) {
    bars.push({d:new Date(Date.UTC(2026,0,bars.length+1)).toISOString().slice(0,10),o,c,h,l,v});
  }
  for(let i=0;i<119;i++) {
    const x=i<20?12.5:i<91?10.45:10;
    push(x,x,x+.1,x-.1);
  }
  push(10,10.02,10.72,9.95,180); // first
  push(10,9.9,10.02,9.8,65);
  push(9.9,9.76,9.94,9.7,55);
  push(9.76,9.5,9.79,9.4,50); // new low
  push(9.6,10.1,10.2,9.55,110);
  push(10.05,9.92,10.09,9.88,70); // candidate
  push(9.96,10,10.66,9.94,200); // second
  push(10.05,10.84,10.88,10,400); // breakout
  return bars;
}
test('Daily prefixes progress through the three stages without looking ahead',()=>{
  const bars=fixture();
  assert.equal(analyze(bars.slice(0,124)).stage,undefined);
  assert.equal(analyze(bars.slice(0,125)).stage,0);
  assert.equal(analyze(bars.slice(0,126)).stage,1);
  const hit=analyze(bars);
  assert.equal(hit.stage,2);
  assert.equal(hit.level,10.72);
  assert.equal(hit.bottom.l,9.4);
  assert.equal(hit.multiple,2);
});
test('Rejects failed setup, excessive turnover and invalidated lows',()=>{
  for (const [index,edit] of [[119,{h:10.19}],[122,{v:900}],[122,{l:9.84,c:9.86,o:9.85,h:9.9}],
      [123,{h:9.85,c:9.79}],[124,{l:9.3}],[125,{h:11.2}],[125,{v:30}],[126,{l:9.3}]]) {
    const t=fixture();
    Object.assign(t[index],edit);
    assert.notEqual(analyze(t).stage,2,JSON.stringify(edit));
  }
});
test('A high wick alone, insufficient volume or a close at resistance cannot confirm',()=>{
  for (const edit of [{v:399},{c:10.72},{h:11.8},{o:10.78}]) {
    const t=fixture();
    Object.assign(t.at(-1),edit);
    assert.notEqual(analyze(t).stage,2);
  }
});
test('A breakout on day 3 counts, day 4 does not. Earlier closes above resistance invalidate the warning',()=>{
  const t=fixture(),last=t.pop();
  for(let i=1;i<=4;i++){
    const x=analyze([...t,last]);
    assert.equal(x.stage===2,i<=3);
    t.push({...t[124],d:'2026-06-0'+i});
  }
  const prev=fixture();
  prev.splice(-1,0,{...last,v:120});
  assert.notEqual(analyze(prev).stage,2);
});
test('Only completed minutes count, including the lunch break and peak below open',()=>{
  const m=[[1001,100],[999,130],[1010,155]];
  assert.equal(minuteSignal(m,'09:30:59',10),null);
  assert.deepEqual(minuteSignal(m,'09:32:59',10),{time:'09:32',ratio:1.3,above:false});
  assert.equal(minuteSignal(m,'09:33:01',10).ratio,1.55);
  assert.equal(minuteSignal(m,'10:10',10),null);
  const day=[...Array(120).fill([1000,100]),[1001,300]];
  assert.equal(minuteSignal(day,'12:01',10).ratio,1);
  assert.equal(minuteSignal(day,'13:01:00',10).time,'13:01');
});
test('A pending intraday breakout stays under observation until the closing volume is known',()=>{
  const bars=fixture();
  bars.at(-1).v=180;
  assert.equal(analyze(bars,false).stage,1);
  assert.equal(analyze(bars,true).stage,undefined);
});
