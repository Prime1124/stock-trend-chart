const test = require('node:test');
const assert = require('node:assert/strict');
const grid = require('../kronos-backtest.js');

const bars = Array.from({length:720},(_,i)=>[
  new Date(Date.UTC(2027,1,i-719)).toISOString().slice(0,10),10,11,9,9+(i%7)/4,800
]);
test('rolling windows use common origins, exclude future data and leave a gap',()=>{
  for(const length of [720,710,640,500,400,260,154]){
    const rows=bars.slice(-length);
    const p=grid.plan(rows);
    assert.equal(p.train.length,30);
    assert.equal(p.test.length,25);
    assert.equal(p.last+20,length-1);
    assert.ok(p.train.at(-1)+20<p.test[0]);
    assert.ok(rows[p.first][0]>='2025-09-10');
    const jobs=grid.batches(p);
    for(const h of p.lengths) {
      const list=jobs.filter(j=>j.history===h);
      assert.deepEqual(list.flatMap(j=>j.origins),p.train.concat(p.test));
      for(const j of list){
        assert.equal(j.to-1,j.origins.at(-1));
        assert.ok(j.from>=0 && j.origins.length<=6);
        j.origins.forEach((i,k)=>assert.equal(j.from+h-1+k*p.stride,i));
      }
    }
  }
  assert.equal(grid.plan(bars.slice(-153)),null);
  assert.equal(grid.plan(bars.map(r=>['2024-01-01',...r.slice(1)])),null);
  assert.deepEqual(grid.plan(bars).lengths,[60,120,240,400]);
  assert.equal(grid.plan(bars).stride,5);
});
test('1 and 3 path averages weight each date once, with flat and invalid data excluded',()=>{
  const b=bars.map(row=>[...row]);b[0][4]=b[1][4]=b[2][4]=10;
  b[5][4]=11;b[6][4]=10;b[7][4]=9;
  const paths=[11,11,11,9,9].map(v=>[v,v,v]);
  const map=new Map([[0,paths],[1,paths],[2,[[-1,1,1]]]]);
  for(const [s,ratio] of [0.6,0.7,1].entries()){
    const stats=grid.score(b,map,[0,1,2],0,s);
    assert.equal(stats.accuracy,ratio);
    assert.equal(stats.n,1);
    assert.equal(stats.flat,1);
    assert.equal(stats.skipped,1);
    assert.equal(stats.bull,1);
    assert.equal(stats.bear,s===2?null:0);
  }
});
test('tuning winners are invariant to changed validation prices',()=>{
  const p=grid.plan(bars);
  const all=new Map(p.lengths.map(h=>[h,new Map([...p.train,...p.test].map(i=>[
    i,Array.from({length:5},()=>[5,10,20].map(d=>h===120?bars[i+d][4]:10))
  ]))]));
  const b=bars.map(row=>[...row]);b[p.last+5][4]=5;
  const orig=grid.rank(bars,p,all), changed=grid.rank(b,p,all);
  assert.equal(orig.rows.length,36);
  assert.equal(orig.picks.length,3);
  assert.equal(orig.best.history,120);
  assert.notDeepEqual(orig.picks[0].test,changed.picks[0].test);
  const selected=r=>r.rows.map(q=>[q.history,q.days,q.samples,q.train]);
  assert.deepEqual(selected(orig),selected(changed));
});
test('cache validation rejects mixed symbol, date, model, history, shape and nonfinite values',()=>{
  const task=grid.batches(grid.plan(bars))[0], symbol='0.001696';
  const data={engine:'Kronos-base',symbol,history:task.history,dates:task.origins.map(i=>bars[i][0]),
    closes:task.origins.map(()=>Array.from({length:5},()=>[10,11,12]))};
  assert.equal(grid.validate(data,symbol,task,bars),data.closes);
  for(const x of [{engine:'other'},{symbol:'1.600519'},{dates:[]},{history:400},{closes:[]}]){
    assert.throws(()=>grid.validate({...data,...x},symbol,task,bars));
  }
  data.closes[0][1][0]=NaN;
  assert.throws(()=>grid.validate(data,symbol,task,bars));
});
