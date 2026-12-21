const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare, summarize, extreme } = require('../kronos.js');

test('Kronos uses complete daily candles and converts lots to shares', () => {
  const bars = [1,2,3].map(d => ({date:'2026-06-0'+d,open:10,close:11,high:12,low:9,vol:d===2?0:8}));
  const {history,provisional}=prepare(bars,'2026-06-03T14:59:50');
  assert.equal(provisional,true);
  assert.deepEqual(history,[['2026-06-01',10,12,9,11,800]]);
  assert.equal(prepare(bars,'2026-06-03T15:00:00').history.length,2);
});

test('Kronos summarizes independent samples and rejects stale or invalid output', () => {
  const input={symbol:'0.001696',bars:[['2026-06-01']],samples:3,days:1};
  const result={symbol:input.symbol,engine:'Kronos-base',asof:'2026-06-01',
    paths:[[[10,11,9,10]],[[10,12,9,11]],[[10,10,9,9]]]};
  const {avg,spread}=summarize(result,input);
  assert.deepEqual(avg,[[10,11,9,10]]);
  assert.deepEqual(spread,[[9,11]]);
  for(const patch of [{symbol:'1.600519'},{asof:'2026-05-31'},{paths:[]}])
    assert.throws(()=>summarize({...result,...patch},input));
  result.paths[0][0][1]=8;
  assert.throws(()=>summarize(result,input));
});

test('Kronos flags outliers per path using the previous simulated close',()=>{
  const paths=[[[10,11,10,11],[11,12,10,11]],[[10,11.1,10,11.1],[11,13,10,12]]];
  assert.equal(extreme(paths,10,0.1),1);
  assert.equal(extreme(paths,10,0.2),0);
});
