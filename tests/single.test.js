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
test('V4.1 windows count market sessions including empty days and retain all same-day signals',()=>{
  const dates=Array.from({length:20},(_,i)=>i+1);
  const feed={dates,signals:[20,16,16,15,11,10,1].map(date=>({date}))};
  assert.deepEqual([5,10,20].map(n=>r.windowRows(feed,n).length),[3,5,7]);
});
test('V4.1 returns the full set before sector tightening, breadth filtering and daily pick',()=>{
  const rows=Array.from({length:30},(_,i)=>({...row,code:String(600000+i),industry:1+Math.floor(i/10),
    isMain:true,ranked:true,above:true,technical:{},r5:(30-i)/100,adv:5,turn:i===1?20.1:20}));
  const result=r.cross(rows,1);
  assert.deepEqual(result.pool.map(x=>x.code),['600000','600002']);
  assert.equal(result.first,null);
});
test('Next-close band agrees with the actual first flower, expires on a failed flower or broken low',()=>{
  // Deterministic synthetic prices, no market data fixture needed.
  let seed=288,x=22;
  const bars=Array.from({length:150},(_,i)=>{
    const o=x;
    seed=seed*16807%2147483647;
    x=Math.round((o+(seed/2147483647-.5)*2)*100)/100;
    return {d:'d'+(100+i),o,c:x,l:Math.min(o,x)-.1,h:Math.max(o,x)+.1,adv:1,turn:3};
  });
  const observe=a=>r.observe(a,'600000','测试','1','').at(-1);
  const w=observe(bars).waiting;
  assert.equal(w.left,7);
  assert.deepEqual(w.bands,[[22.95,23.60]]);
  const next=(c,h=24.1,l=c,st=0)=>observe(bars.concat({d:'d250',o:c,h,l,c,adv:1,turn:3,st}));
  for(const c of [22.94,22.95,23.60,23.61]) assert.equal(!!next(c).technical,c>=22.95 && c<=23.60);
  assert(!next(22.95,22.95).technical);
  assert(!next(22.95,22.95).waiting);
  assert(!next(22.95,24.1,19.68).waiting);
  assert.equal(next(22.95,24.1,22.95,1).date,'d249');
});
test('Published V4.1 feed has aligned sessions, unexpired watches and no secondary version gates',()=>{
  const f=require('../single-v41.json');
  assert.equal(f.dates.length,20);
  assert.deepEqual([...new Set(f.dates)].sort(),f.dates);
  assert.equal(f.dates.at(-1),f.date);
  assert.equal(r.windowRows(f,20).length,f.signals.length);
  for(const t of f.signals) assert(r.main(t.code) && t.turn<=20 && t.hot<=.5 && t.rsrank<=1/3+1e-10);
  for(const t of f.watch) {
    assert(r.main(t.code) && t.date===f.date && t.left>0 && t.left<=10 && t.floor<=t.c);
    assert(!f.signals.some(s=>s.code===t.code && s.date===f.date));
    for(const [a,b] of t.bands) assert(a<=b && a>=t.floor && b<=t.c*1.1+.005001);
  }
});
const scoreModel=require('../single-score.js');
const observed={c:10,typical:10.1,m5:9.99,m10:9.87,m20:10.05,left:5,decay:.5,turn:1,
  hot:.35,rsrank:.2,floor:9.11,bands:[],code:'600001'};
test('V4.1 score is a percentile; probability display uses the independent held-out group',()=>{
  const v=scoreModel.evaluate(observed);
  assert(Math.abs(v.raw+2.0570252792034394)<1e-10);
  assert.equal(v.score,95);
  assert.deepEqual(v.group.slice(0,2),[608,4986]);
  assert.deepEqual(v.remaining.slice(0,2),[308,15408]);
  assert.equal(scoreModel.evaluate({...observed,typical:12.1}).score,18);
  assert.equal(scoreModel.evaluate({...observed,left:2}).score,87);
  assert.deepEqual(scoreModel.evaluate({...observed,signal:true,y:1}),v);
  assert.equal(scoreModel.evaluate({...observed,left:0}),null);
  assert.equal(scoreModel.evaluate({...observed,turn:null}),null);
  assert.equal(scoreModel.evaluate({...observed,hot:undefined}).noSector,true);
});
test('V4.1 sorting preserves original distance order, eligibility and global rank',()=>{
  const a=[{...observed,code:'600002',left:2},observed];
  assert.equal(scoreModel.order(a)[0].code,'600001');
  assert.equal(scoreModel.order(a,'expiry')[0].rating.rank,2);
  assert.equal(scoreModel.order(a,'distance')[0].code,'600002');
  assert.equal(a[0].code,'600002');assert(!a[0].rating);
  const sorted=scoreModel.order(require('../single-v41.json').watch);
  assert(sorted.every((r,i)=>!r.rating || (r.rating.rank===i+1 && r.rating.score>=1 && r.rating.score<=100)));
});
const early=require('../single-early.js');
test('Provisional waves are visible before the red bar and invariant to future prices',()=>{
  let seed=288,x=22;
  const bars=Array.from({length:150},(_,i)=>{
    const o=x;
    seed=seed*16807%2147483647;
    x=Math.round((o+(seed/2147483647-.5)*2)*100)/100;
    return {d:'d'+(100+i),o,c:x,l:Math.min(o,x)-.1,h:Math.max(o,x)+.1,adv:1,turn:3};
  });
  const history=(a,code='600000')=>r.observe(a,code,'测试','1','');
  const prefix=bars.slice(0,145);
  const e=history(prefix).at(-1).early;
  assert.equal(e.wave,'d242');
  assert.equal(e.fade,0);
  assert.deepEqual(e,history(bars).find(t=>t.date==='d244').early);
  assert(!history(prefix,'300001').at(-1).early);
  assert.equal(history(prefix.slice(0,-1).concat({...prefix.at(-1),st:1})).at(-1).date,'d243');
  assert.equal(early.threshold(e),20.38);
  function sign(c){
    let value;
    r.observe(prefix.concat({d:'d245',o:c,c,h:c,l:c}),'600000','','1','',(i,s)=>value=s);
    return value;
  }
  assert.equal(sign(20.37),-1);
  assert.equal(sign(20.38),1);
  const day=history(bars.slice(0,147)).at(-1);
  assert(!day.early && day.waiting);
});
test('Frozen cross-section reproduces both model ranks without a symbol-specific rule',()=>{
  const replay=require('../single-early-case.json');
  assert.equal(replay.date,'2026-12-29');
  assert.equal(replay.rows.length,348);
  const row=early.order(replay.rows).find(t=>t.code==='601068');
  assert.deepEqual([row.hit.rank,row.hit.score,row.red.rank,row.red.score],[268,32,228,28]);
  assert.equal(early.threshold(row),3.76);
  assert.deepEqual(early.rate({...row,code:'000001',name:'其他',future:1},'hit'),early.rate(row,'hit'));
  assert.equal(early.order(replay.rows,'red')[0].red.rank,1);
  assert(replay.rows.every(t=>r.main(t.code)&&t.interval>=10&&t.interval<=30&&t.ratio<=.8&&t.depth>0));
});
test('Five daily early-warning cross-sections remain separate from confirmed signals',()=>{
  const feed=require('../single-v41.json');
  assert.deepEqual(feed.warnings.map(w=>w.date),feed.dates.slice(-5));
  for(const {date,rows} of feed.warnings){
    assert.equal(new Set(rows.map(t=>t.code)).size,rows.length);
    assert(rows.every(t=>t.wave<=date && r.main(t.code)));
    assert(early.order(rows).every((t,i)=>t.hit.rank===i+1 && Number.isFinite(t.hit.raw) && Number.isFinite(t.red.raw)));
  }
});

test('V4.1 full set equals formal signals across every supported window',()=>{
  const feed=require('../single-v41.json'), f=r.filter, days=f.verify(feed);
  assert.equal(days.at(-1).length,feed.board);
  const ids=rows=>rows.map(s=>s.date+'-'+s.code).sort();
  for(const n of [1,5,10,20]){
    assert.deepEqual(ids(f.select(days.slice(-n),f.all)),ids(r.windowRows(feed,n)));
  }
  assert.throws(()=>f.verify({...feed,signals:[...feed.signals,{date:feed.date,code:'605999'}]}),/不一致/);
});
test('Selections require every enabled condition on a single day, with no implicit divergence gate',()=>{
  const days=[[{code:'600001',date:'a',mask:1}],[{code:'600001',date:'b',mask:2},{code:'600002',date:'b',mask:3}]];
  const matches=mask=>r.filter.select(days,mask).map(t=>t.code+t.date);
  assert.deepEqual(matches(3),['600002b']);
  assert.deepEqual(matches(2),['600001b','600002b']);
  assert.deepEqual(matches(0),['600001b','600002b','600001a']);
});
test('V4.1 closing update keeps historical masks, including absences and zero conditions',()=>{
  const filters=values=>({version:1,rows:[['600001','A',values]]});
  const prior={dates:['a','b','c'],date:'c',filters:filters('000300000001')};
  const feed={dates:['b','c','d'],date:'d',filters:filters('000200020004'),board:1,signals:[]};
  r.filter.retain(feed,prior);
  assert.deepEqual(feed.filters,filters('000000010004'));
});

test('V6.1 next close is the first cent satisfying six strict comparisons',()=>{
  const closes=Array(20).fill(10);
  assert.equal(r.v61.flowerPrice(closes,19),10.01);
  for(let i=0;i<75;i++){
    closes.push(10+Math.round(Math.sin(i/4)*40)/100);
    const t=r.v61.flowerPrice(closes,closes.length-1);
    const sum=(z,n)=>z.slice(-n).reduce((a,b)=>a+b,0)/n;
    const [a,b,c]=[5,10,20].map(n=>sum(closes,n));
    const ok=x=>{
      const [u,v,w]=[5,10,20].map(n=>sum([...closes,x],n));
      return u>v+1e-10 && v>w+1e-10 && u>a+1e-10 && v>b+1e-10 && w>c+1e-10 && u-w>a-c+1e-10;
    };
    assert.ok(ok(t) && !ok(t-.01));
  }
});
test('V6.1 selects each version independently and keeps earlier published dates',()=>{
  const dates=['01','02','03','04','05','06'];
  const sessions=new Map(dates.map((date,i)=>[date,[{...row,date,c:10,bits:0xfc01,
    candidate:{trigger:[9.9,10.4,10.2,10,9.8,9.9][i],setup:i===5?'06':'01',missing:i===2?[0,1]:[1],left:9-i},
    hot:i===0?.6:.2}]]));
  const f=prior=>r.v61.forCount(r.v61.select(dates,sessions,prior)).map(t=>t.date+t.tags);
  assert.deepEqual(f(),['06ABC','04C','03B','02A']);
  const hits=r.v61.select(dates.slice(0,3),sessions);
  sessions.get('02')[0].candidate.trigger=9.8;
  assert.deepEqual(f({date:'03',v61:{hits}}),['06ABC','04C','03B','02A']);
  assert.equal(r.v61.versions(4,0),'ABC');
  assert.equal(r.v61.versions(5,2.001),'A');
});
test('MA trends end at the requested close and retain missing history',()=>{
  const c=Array.from({length:150},(_,i)=>i+1),bars=c.map(d=>({d}));
  const q=r.v61.maChart(bars,c,139);
  assert.equal(q.dates.length,20);
  assert.equal(q.dates.at(-1),140);
  assert.deepEqual(q.series.map(a=>a.at(-1)),[139,125.5,98.5,80.5]);
  assert.ok(r.v61.maChart(bars,c,90).series[3].every(x=>x===null));
});
test('V6.1 snapshots have dated MA histories, signed distances and unique first entries',()=>{
  const feed=require('../single-v41.json'), seen=new Set();
  for(const x of feed.v61.hits){
    assert.ok(feed.dates.includes(x.date));
    assert.equal(x.chart.dates.at(-1),x.date);
    assert.ok(x.chart.series.length===4 && x.chart.series.every(line=>line.length===20));
    assert.ok(Math.abs(x.distance-100*(x.trigger/x.c-1))<1e-7);
    assert.ok(x.left>0 && x.left<=10);
    for(const tag of x.tags){
      assert.ok(r.v61.versions(6-x.missing.length,x.distance).includes(tag));
      const id=x.code+x.setup+tag+(tag==='A'?x.missing.length:'');
      assert.ok(!seen.has(id));seen.add(id);
    }
  }
});
test('V6.1-A captures first exact 3, 4 and 5 per setup, with independent B/C across updates',()=>{
  const dates=['01','02','03','04','05','06','07'];
  const sessions=new Map(dates.map((date,i)=>[date,[{...row,date,c:10,bits:0xfc01,
    candidate:{trigger:[10.4,10.3,10.1,10,9.8,10.3,10.4][i],setup:i===6?'07':'01',
      missing:Array(6-[3,3,4,4,5,3,3][i]).fill(0),left:9-i}}]]));
  const prior={date:'03',dates:dates.slice(0,3),v61:{hits:r.v61.select(dates.slice(0,3),sessions)}};
  const all=r.v61.select(dates,sessions);
  assert.deepEqual(all,r.v61.select(dates,sessions,prior));
  const entries=n=>r.v61.forCount(all,n).map(x=>x.date+x.tags);
  assert.deepEqual(entries(3),['07A','04C','03B','01A']);
  assert.deepEqual(entries(4),['04C','03AB']);
  assert.deepEqual(entries(5),['05A','04C','03B']);
  assert.deepEqual(entries(),entries(5));
  assert.equal(r.v61.versions(2,3),'');
});
