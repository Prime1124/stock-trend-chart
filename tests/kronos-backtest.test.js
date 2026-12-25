const test=require('node:test');
const assert=require('node:assert/strict');
const grid=require('../kronos-backtest.js');
const bars=Array.from({length:720},(_,i)=>[
  new Date(Date.UTC(2027,1,i-719)).toISOString().slice(0,10),10,11,9,9+(i%7)/4,800
]);

test('same origins per temperature/history, no tuning target reaches validation',()=>{
  for(const deep of [false,true])for(const size of [720,600,400,219,154]){
    const p=grid.plan(bars.slice(-size),deep);
    if(size===154&&deep){assert.equal(p,null);continue;}
    assert.equal(p.train.length,deep?60:30);
    assert.equal(p.test.length,deep?60:25);
    assert.equal(p.last+20,size-1);
    assert.ok(p.train.at(-1)+20<p.test[0]);
    const jobs=grid.batches(p);
    for(const history of p.lengths)for(const temperature of grid.temperatures){
      const list=jobs.filter(j=>j.history===history&&j.temperature===temperature);
      assert.deepEqual(list.flatMap(j=>j.origins),p.train.concat(p.test));
      for(const j of list){
        assert.equal(j.to-1,j.origins.at(-1));
        assert.ok(j.from>=0 && j.origins.length<=6);
        j.origins.forEach((i,k)=>assert.equal(j.from+history-1+k*p.stride,i));
      }
    }
  }
  assert.equal(grid.plan(bars.slice(-153)),null);
  assert.equal(grid.plan(bars.map(r=>['2024-01-01',...r.slice(1)])),null);
  assert.deepEqual(grid.plan(bars).lengths,[60,120,240,400]);
});

test('A1/A4 validate shape and compute nested 5/10/20 means once',()=>{
  const task=grid.batches(grid.plan(bars))[0],symbol='0.001696';
  const data={engine:'Kronos-base',symbol,history:task.history,temperature:task.temperature,dates:task.origins.map(i=>bars[i][0]),
    closes:task.origins.map(()=>Array.from({length:20},(_,i)=>[10+i,11,12]))};
  const cached=grid.validate(data,symbol,task,bars);
  assert.deepEqual(cached.closes[0],[[12,11,12],[14.5,11,12],[19.5,11,12]]);
  assert.equal(grid.validate(cached,symbol,task,bars,true),cached);
  for(const patch of [{engine:'other'},{symbol:'1.600519'},{dates:[]},{history:400},{temperature:0.8},{closes:[]}]){
    assert.throws(()=>grid.validate({...data,...patch},symbol,task,bars));
  }
  data.closes[0][1][0]=NaN;
  assert.throws(()=>grid.validate(data,symbol,task,bars));
});

test('A6/A7 inclusive cutoff, same-session index only, conflict and missing data',()=>{
  const rows=bars.slice(0,22).map((b,i)=>({date:b[0],close:i===19?11:i===20?9:10}));
  const regimes=grid.market(rows);
  assert.equal(regimes.size,3);
  assert.equal(regimes.get(rows[19].date),1);
  assert.equal(regimes.get(rows[20].date),-1);
  assert.equal(regimes.get(rows[21].date),0);
  for(const [price,cut,gate,regime,want] of [
    [10.2,2,true,1,1],[9.8,2,true,-1,-1],[10.19,2,false,null,0],
    [11,0,true,0,0],[11,0,true,undefined,0],[9,0,true,1,0],[9,0,false,1,-1]
  ])assert.equal(grid.signal(10,price,cut,gate,regime).sign,want);
});

test('abstention, non-overlap, same-date comparison and direction counts',()=>{
  const b=bars.map(r=>[r[0],0,0,0,10]);
  const origins=[0,1,2,8,9,10];
  const map=new Map(),base=new Map();
  for(const [k,i] of origins.entries()){
    b[i+5][4]=[11,9,11,11,10,9][k];
    map.set(i,[[[11,9,10.05,9,11,0][k]]]);base.set(i,[[11]]);
  }
  const s=grid.score(b,map,origins,{base,days:5,samples:5,cut:2,gate:false},new Map());
  assert.deepEqual([s.up,s.down,s.upHit,s.downHit,s.nonHits,s.nonN],[1,2,1,1,1,2]);
  assert.equal(s.n,3);assert.equal(s.accuracy,2/3);assert.equal(s.coverage,.5);
  assert.equal(s.matched,2/3);assert.equal(s.original,3/5);
  assert.equal(s.skipped,1);assert.equal(s.flat,1);assert.equal(s.abstain,1);
});

test('validation prices cannot change ranking and thin perfect filters are ineligible',()=>{
  const p=grid.plan(bars), all=new Map(),regimes=new Map();
  const origins=[...p.train,...p.test];
  origins.forEach(i=>regimes.set(bars[i][0],1));
  for(const h of p.lengths)for(const t of grid.temperatures)all.set(grid.key(h,t),new Map(origins.map((i,k)=>[
    i,[5,10,20].map(n=>[5,10,20].map(d=>h===120&&n===10&&t===.8?bars[i+d][4]:bars[i][4]+(k===0?1:-1)))
  ])));
  const b=bars.map(row=>[...row]);b[p.last+5][4]=5;
  const orig=grid.rank(bars,p,all,regimes), changed=grid.rank(b,p,all,regimes);
  assert.equal(orig.rows.length,1152);
  assert.equal(grid.rank(bars,p,all,new Map()).rows.length,576);
  assert.equal(orig.picks.length,3);
  assert.equal(orig.best.history,120);
  assert.equal(orig.best.temperature,.8);
  assert.equal(orig.best.samples,10);
  assert.ok(orig.picks.every(r=>r.train.n>=10));
  assert.notDeepEqual(orig.picks[0].test,changed.picks[0].test);
  const selected=r=>r.rows.map(({test,...rest})=>rest);
  assert.deepEqual(selected(orig),selected(changed));
});
