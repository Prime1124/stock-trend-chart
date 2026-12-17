'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {market,analyze,follow,target,ratios}=require('../wave-rules.js');

function fixture(){
  const bars=[];
  function push(o,c,h,l,v=100) {
    const d=new Date(Date.UTC(2026,0,1+bars.length)).toISOString().slice(0,10);
    bars.push({d,o,c,h,l,v});
  }
  for(let i=0;i<107;i++) push(10,10,10.1,9.9);
  for(let i=1;i<=8;i++) push(10+.23*(i-1),10+.23*i,10+.25*i,10+.23*(i-1)-.03,180);
  for(let i=0;i<7;i++) push(11.68-i*.11,11.57-i*.11,11.8-i*.11,11.55-i*.11);
  push(10.98,11.01,11.1,10.85);
  push(11,11.05,11.15,10.98);
  push(11.04,11.08,11.2,10.99);
  push(11,12.8,12.82,10.95,300);
  push(12.8,11.9,12.81,11.38);
  push(11.19,11.5,11.55,11.1);
  push(11.6,11.65,12,11.5);
  const index=bars.map(({d},i)=>({d,c:3000+i}));
  return {bars,index};
}
test('Downward tick rounding for all seven body levels',()=>{
  assert.deepEqual(ratios.map(r=>target({o:10,c:11},r)),[10.76,10.7,10.61,10.5,10.38,10.3,10.21]);
  assert.equal(target({o:10.01,c:10.03},50),10.02);
});
test('Require rising index and AEGI on the launch date, not on a later pullback',()=>{
  const {bars,index}=fixture();
  index[128].c=2600;
  const {hits}=analyze(bars,market(index));
  assert.equal(hits.length,1);
  assert.deepEqual([hits[0].a,hits[0].b,hits[0].c,hits[0].i],[106,114,122,125]);
  assert.ok(hits[0].cross>=hits[0].c);
  for(const change of [{v:199},{h:13.1},{l:10.8}]){
    const series=bars.map((b,i)=>i===125?{...b,...change}:b);
    assert.equal(analyze(series,market(index)).hits.length,0);
  }
  index[125].c=3000;
  assert.equal(analyze(bars,market(index)).hits.length,0);
});
test('Do not fill on launch or on an exact touch. Count exchange sessions and handle gap opens.',()=>{
  const {bars,index}=fixture();
  function check(n,wait,closed=true,skip=false){
    const sessions=market(index.slice(0,n));
    const s=bars.slice(0,n).filter((_,i)=>!skip || i!==126);
    return follow(s,analyze(s,sessions).hits[0],sessions,78.6,wait,closed);
  }
  assert.equal(check(126,2,false).stage,'盘中试算');
  assert.equal(check(126,2).stage,'启动确认');
  assert.equal(check(127,1,false).stage,'等待中');
  assert.equal(check(127,1).stage,'已到期');
  assert.equal(check(127,2).touch,true);
  assert.equal(check(128,2).fill,11.19);
  assert.equal(check(129,3).elapsed,2);
  assert.equal(check(128,1,true,true).stage,'已到期');
  assert.equal(check(128,2,true,true).elapsed,2);
});
test('Volume prefilter covers all four launch dates and rechecks the live bar',()=>{
  const {mayLaunch}=require('../wave-rules.js');
  const v=Array(8).fill(100);
  assert.equal(mayLaunch(v,100),false);
  assert.equal(mayLaunch(v,200),true);
  for (let i=5;i<=7;i++){
    const t=v.slice();
    t[i]=200;
    assert.equal(mayLaunch(t,100),true);
  }
  assert.equal(mayLaunch(v.slice(1),100),true);
});
