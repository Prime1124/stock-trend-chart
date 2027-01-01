'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const r=require('../single-rules.js'), data=require('../single-data.json');
const row={code:'600001',hot:.20,rsrank:.15,br:.52,b3:.02,low5:.005,loc:.5,turn:4,adv:20,gap:.01,decay:.5,r20:.11};
test('Main board only; growth, STAR and Beijing cannot become selections',()=>{
  for(const code of ['600100','605001','000001','002001','003010']) assert(r.main(code));
  for(const code of ['300001','688001','920001','830001','200001']) assert(!r.main(code));
});
test('Core outranks stronger extensions; inside core prefer turnover 3–10, then amount',()=>{
  const extra={...row,rsrank:.01,low5:.03,code:'600002'};
  const other={...row,turn:10.01,adv:100,code:'600003'};
  assert.equal(r.pick([extra,other,row]).code,row.code);
  assert.equal(r.pick([extra]).code,extra.code);
  assert.equal(r.pick([{...extra,br:.50}]),null);
  assert.equal(r.pick([row,{...other,turn:3}]).code,other.code);
});
test('A and B are independent, with boundaries included. Only V5 fills an empty slot.',()=>{
  const m={up:true},gap={...row,gap:.02},hot={...row,hot:.10,decay:.25,r20:.08};
  assert.equal(r.decide('V4.4-A',gap,m),null);
  assert.equal(r.decide('V5.1-A',gap,m),m);
  assert.equal(r.decide('V5.1-B',gap,m),gap);
  assert.equal(r.decide('V5.1-B',hot,m),m);
  assert.equal(r.decide('V5.1-A',hot,m),hot);
  assert.equal(r.decide('V4.4-B',{...hot,decay:.251},m)?.code,row.code);
  assert.equal(r.decide('V5.1-A',null,{up:false}),null);
});
test('Market trend requires both strict comparisons and sufficient index history',()=>{
  const a=Array.from({length:65},(_,i)=>({c:i+1}));
  assert(r.trend(a).up);
  assert(!r.trend(a.map(()=>({c:1}))).up);
  assert.throws(()=>r.trend(a.slice(1)));
});
test('Daily choices, outcomes and trade counts reproduce all four archives',()=>{
  assert.equal(data.history.filter(t=>!t.restart).length,103);
  assert.equal(data.history.filter(t=>t.restart&&t.up).length,11);
  for(const v of r.versions) {
    const selected=data.history.filter(t=>t.restart?r.decide(v,null,t):r.decide(v,t,null));
    assert.deepEqual(selected,data.history.filter(t=>t[v]));
    assert.equal(new Set(selected.map(t=>t.date)).size,selected.length);
    const trades=selected.filter(t=>t[v][0]==='买入');
    assert.deepEqual([selected.filter(t=>t.outcome==='up').length,selected.length,
      trades.filter(t=>t[v][1]>0).length,trades.length],data.stats[v].slice(0,4));
  }
});
test('First MA10 recovery after MA20 stabilization uses only prior seed and rising market',()=>{
  const code='600001', a=Array.from({length:30},(_,i)=>({date:i,c:12,l:11,h:12,m20:9+i/100,m10:10+i/100,
    turn:2,adv:1,code,ranked:true,rs:.01}));
  const dates=a.map(t=>t.date), series=new Map([[code,a]]),seeds=new Map([[code,[1]]]);
  a[1].c=10;
  Object.assign(a[28],{l:9.23,c:9.55,h:9.6});
  const match=()=>r.restart(series,dates,seeds,true);
  assert.equal(match()[0].setup,28);
  a[29].l=9;assert.equal(match().length,0);
  a[29].l=11;a[28].l=8;assert.equal(match().length,0);
});
