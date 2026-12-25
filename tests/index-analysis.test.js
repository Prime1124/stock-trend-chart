const test=require('node:test');
const assert=require('node:assert/strict');
const study=require('../index-analysis.js');
const grid=require('../kronos-backtest.js');

test('exchange qualifiers distinguish the index and bank, bare codes need lookup',()=>{
  for(const [q,symbol] of [
    ['000001.SH','1.000001'],['sh000001','1.000001'],['000001.SZ','0.000001'],
    ['SZ.399006','0.399006'],['001696.sz','0.001696'],['920123.BJ','0.920123'],
    ['000001',null],['sh399001',null],['000001.BJ',null],['沪深300',null]
  ])assert.equal(study.qualified(q),symbol);
});
const candles=Array.from({length:120},(_,i)=>({
  close:100+i,high:101+i,low:99+i,vol:1000,date:String(i)
}));
test('technical readings have no look-ahead and neutralize flat prices',()=>{
  const series=study.indicators(candles),first=series[0];
  assert.equal(series.length,61);
  assert.deepEqual(study.indicators(candles.slice(0,60)),[first]);
  assert.equal(first.ma20,149.5);
  assert.equal(first.ma60,129.5);
  assert.equal(first.trend,1);
  assert.equal(first.rsi,100);
  assert.equal(first.ratio,1);
  const flat=study.indicators(candles.map(b=>({...b,high:10,low:10,close:10}))).at(-1);
  assert.deepEqual([flat.trend,flat.dif,flat.dea,flat.width,flat.rsi,flat.k,flat.d],[0,0,0,0,50,50,50]);
  const levels=study.levels(candles,series.at(-1),[]);
  assert.equal(levels.resistance[0].value,220);
  assert.ok(levels.support.every(l=>l.value<219));
});
test('similar windows require completed horizons and skip overlapping returns',()=>{
  const series=candles.slice(-61).map(b=>({...b,features:[1,0,1,0,0],trend:1}));
  for(const days of [5,10,20]){
    const x=study.similar(series,days);
    assert.equal(x.n,60/days);
    assert.equal(x.n,x.up);
    assert.ok(x.avg>0);
    assert.equal(study.similar(series.slice(-days),days).avg,null);
  }
  series.at(-1).features=[-1,-1,1,0,0];
  assert.equal(study.similar(series,5).n,0);
});
test('breadth excludes missing data and identifies partial coverage',()=>{
  const shares=new Map([1,-2,0,null,'-',NaN].map((f3,i)=>[i,{f3}]));
  assert.deepEqual(study.breadth({shares,complete:false}),{up:1,down:1,flat:1,n:3,partial:true});
});
test('index grid uses fractional thresholds and own daily MA20, stock grid unchanged',()=>{
  const bars=Array.from({length:720},(_,i)=>[
    new Date(Date.UTC(2027,1,i-719)).toISOString().slice(0,10),10,11,9,9+(i%7)/4,800
  ]);
  const plan=grid.plan(bars,true),forecasts=new Map();
  const origins=plan.train.concat(plan.test);
  const regime=grid.market(bars.map(([date,,,,close])=>({date,close})));
  for(const history of plan.lengths)for(const temp of grid.temperatures){
    forecasts.set(grid.key(history,temp),new Map(origins.map(i=>[i,Array.from({length:3},()=>[10.2,10.3,10.4])])));
  }
  for(const isIndex of [true,false]){
    const {rows,picks}=grid.rank(bars,{...plan,isIndex},forecasts,regime);
    assert.equal(rows.length,isIndex?2016:1152);
    assert.deepEqual([...new Set(rows.map(r=>r.cut))].sort((a,b)=>a-b),isIndex?[0,.5,1,1.5,2,3,5]:[0,2,3,5]);
    assert.equal(picks.length,3);
  }
  assert.equal(grid.signal(4000,4020,.5,true,1).sign,1);
  assert.equal(grid.signal(4000,4019,.5,true,1).sign,0);
  assert.equal(grid.signal(4000,4020,.5,true,-1).sign,0);
});
