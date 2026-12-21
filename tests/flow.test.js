'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze,defaults,rebound}=require('../flow-rules.js');

function build(...events) {
  const history=Array.from({length:60},()=>[10,10,100,11,9.9]);
  return [...history,...events].map(([o,c,v,h=Math.max(c,o),l=Math.min(c,o)],i)=>({
    d:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),o,c,h,l,v
  }));
}
const spike=[10,10.5,200,10.6,9.9];
const wash=[10.4,10.25,140,10.5,10];
const match=(bars,id,opts)=>analyze(bars,opts).hits.find(h=>h.id===id);
test('M1 low position and the strictly trailing five-day mean, inclusive midpoint and volume threshold',()=>{
  const bars=build(spike,wash);
  const h=match(bars,'M1');
  assert.deepEqual([h.days,h.level,h.a.multiple,h.ratio],[1,10.25,2,70]);
  assert.ok(!match(bars,'M1',{low:5}));
  assert.ok(!match(bars,'M1',{body:6}));
  assert.ok(!match(bars,'M1',{volume:2.5}));
  assert.ok(!match(bars,'M1',{shrink:60}));
  bars.at(-1).c=10.24;
  assert.ok(!match(bars,'M1'));
  assert.ok(!match(build(spike,[10.25,10.24,90],wash),'M1'));
});
test('Do not treat the live bar as an anchor. Require 60 prior sessions and enforce the adjustment window',()=>{
  assert.ok(!analyze(build(spike)).hits.length);
  assert.ok(analyze(build(spike,wash).slice(1)).short);
  for(const n of [7,8]) {
    const bars=build(spike,...Array(n).fill(wash));
    assert.equal(!!match(bars,'M1'),n===7);
    assert.ok(match(bars,'M1',{days:10}));
  }
});
test('M2 requires an actual close above the entire platform and the spike, with at least one adjustment day',()=>{
  const breakout=[10.4,10.7,210,10.8,10.3];
  assert.ok(!match(build(spike,breakout),'M2'));
  assert.ok(match(build(spike,wash,breakout),'M2'));
  assert.ok(!match(build(spike,wash,[10.4,10.6,200,11]),'M2'));
  assert.ok(!match(build(spike,[10.45,10.33,200,10.7,10.2],breakout),'M2'));
  assert.ok(!match(build(spike,[10.4,10.3,100,10.5,9.4],breakout),'M2'));
});
test('M3 requires two separate spikes and two upper-wick sessions. Daily candidates do not confirm minute sequence',()=>{
  const probe=[10,10.1,200,10.42,9.97],next=[10.1,10.2,260,10.58,10];
  const r=analyze(build(probe,next,wash));
  assert.equal(r.candidate.probes.length,2);
  assert.ok(!r.hits.length);
  assert.ok(!analyze(build(probe,[10.1,10.2,150,10.58,10],wash)).candidate);
  assert.ok(!analyze(build(probe,[10.1,10.2,260,10.28,10],wash)).candidate);
  assert.ok(!analyze(build(probe,next)).candidate);
});
test('M3 drawdown must precede sufficient recovery within the window, including gaps from previous close',()=>{
  const pts=(...xs)=>xs.map(p=>[p,200]);
  const b=rebound(pts(970,991),10);
  assert.deepEqual([b.from,b.to,b.recover],[1,2,70]);
  assert.ok(!rebound(pts(991,970),10));
  assert.ok(!rebound(pts(970,990),10));
  assert.ok(!rebound(pts(970,975,976,995),10,{minutes:2}));
  assert.ok(!rebound([],10));
});
test('M4 needs two distinct shrink periods, a higher midpoint and support for both phases',()=>{
  const b=[10.4,11,350,11.1],after=[11,10.8,140];
  const bars=build(spike,wash,b,after);
  const h=match(bars,'M4');
  assert.deepEqual([h.a.mid,h.b.mid,h.firstRatio,h.ratio],[10.25,10.7,70,40]);
  assert.ok(!match(build(spike,b,after),'M4'));
  assert.ok(!match(build(spike,wash,b),'M4'));
  assert.ok(!match(build(spike,wash,[10,10.5,350],after),'M4'));
  assert.ok(!match(build(spike,wash,b,[11,10.65,140]),'M4'));
  assert.ok(!match(build(spike,[10.4,10.3,145],b,after),'M4'));
  assert.ok(!match(build(spike,wash,b,[11,10.8,246]),'M4'));
  assert.deepEqual(analyze(bars,{...defaults,low:60}).hits.map(h=>h.id).sort(),['M1','M4']);
});
test('M3 scan separates confirmed, missing, truncated and reversed intraday sequences',async()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const bars=build([10,10.1,200,10.42,9.97],[10.1,10.2,260,10.58,10],[10.2,10.18,65,10.25,9.78]);
  const codes=['000001','000002','000003','000004'];
  const usable=codes.map(code=>({symbol:'0.'+code,previous:10.2}));
  const today=bars.at(-1);
  const api={
    parallel:async(items,n,signal,fn)=>{for(const x of items)await fn(x);},
    histories:new Map(),ticker:code=>'0.'+code,quotes:async()=>({usable,counts:{}}),
    calendar:async()=>({date:today.d,indexBars:bars,closed:false}),
    readHistory:async q=>api.histories.set(q.symbol,{bars:bars.slice(0,-1),fallback:false}),
    quoteBar:()=>({...today}),time:()=> '09:32:15'
  };
  const env={flowRules:require('../flow-rules.js'),createPatternData:()=>api};
  vm.runInNewContext(fs.readFileSync(require.resolve('../flow-data.js'),'utf8'),env);
  const svc=env.createFlowData({intraday:async symbol=>{
    if(symbol.endsWith('2'))throw Error('missing');
    if(symbol.endsWith('4'))return [[980,15]];
    return symbol.endsWith('1')?[[980,15],[1010,12]]:[[1010,12],[980,15]];
  }},()=>{});
  const s=await svc.scan(codes,defaults,new AbortController().signal,()=>{});
  assert.equal(s.rows.length,1);
  assert.equal(s.rows[0].q.symbol,'0.000001');
  assert.equal(s.rows[0].hits[0].id,'M3');
  assert.equal(s.pending.length,2);
  assert.equal(s.misses.length,1);
  assert.equal(s.misses[0].q.symbol,'0.000003');
});
