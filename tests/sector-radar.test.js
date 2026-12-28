'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const r=require('../sector-resonance');
const radar=require('../sector-radar');
const date='2026-01-09';
const stock=(i,change=1)=>({date,code:'00000'+i,symbol:'sz00000'+i,name:'股票'+i,price:10,amount:100,change});
const board=(id,score,members)=>({date,board:{id,name:'行业'+id},strength:{score,available:100,complete:true,ratio:1.2,stage:'震荡期'},
  lead:stock(1),members,up:[{c:'000001'}],failed:[]});
const normal={p60:28,p120:18,tags:r.tags(28,18),volume:1.3};
test('ranking includes sub-threshold sectors, breaks ties stably and excludes cached rows',()=>{
  const rows=Array.from({length:24},(_,i)=>board(i,30+i,[]));
  rows.push({...board(40,100,[]),cached:true});
  const top=radar.top(rows);
  assert.equal(top.length,20);
  assert.equal(top[0].score,53);
  assert.equal(top.at(-1).score,34);
});
test('near alerts tolerate only one bounded gap and state a separate E9 failure',()=>{
  const assess=(score,extra={},pass=true)=>radar.assess({...normal,change:1,boards:[{score}],...extra},{pass});
  assert.deepEqual(assess(75),{warm:false,near:false,missing:[]});
  assert.deepEqual(assess(75,{},false).missing,['E9 未通过']);
  assert.ok(assess(60).warm && !assess(69).near && assess(70).near);
  assert.ok(assess(74,{},false).warm && assess(74,{},false).near);
  assert.ok(!assess(74,{volume:1.1}).near);
  assert.ok(assess(75,{volume:2.1}).near && !assess(75,{volume:2.11}).near);
  assert.ok(assess(75,{change:3.1}).near && !assess(75,{change:4}).near);
  assert.ok(assess(75,{tags:[],p120:27}).near && !assess(75,{tags:[],p120:28}).near);
});
test('unique original funnel and independent 60–74 alerts never promote extra codes',()=>{
  const valid=[board(1,75,[stock(1),stock(2),stock(3,3.2),stock(4)]),
    board(2,74,[stock(2),stock(5),{...stock(6),name:'ST股'}]),board(3,59,[stock(7)])];
  const plan=radar.plan(r,valid,date);
  assert.deepEqual(plan.strict,r.collect(valid,date));
  assert.deepEqual(plan.strict.map(s=>s.code),['000002','000004']);
  const m=new Map([...plan.stocks.keys()].map(k=>[k,{...normal,volume:k==='000004'?1.15:1.5}]));
  const stats=radar.summarize(plan,m,{pass:true},{formal:[stock(2)],watch:[],pending:[]},valid,3,0);
  assert.deepEqual(stats.steps.map(v=>v[1]),[3,1,4,3,2,2,1,1,1,1]);
  assert.deepEqual(stats.warm.map(v=>v.code),['000005']);
  assert.deepEqual(stats.near.map(v=>v.code),['000003','000004','000005']);
  assert.equal(stats.near[2].missing[0],'行业还差 1 分');
});
test('ten sessions retain local close over backfill and deduplicate S7 overlaps without including previews',()=>{
  const days=Array.from({length:10},(_,i)=>'2026-01-'+(10+i));
  const q={...stock(1),tags:['R8']};
  const first=radar.entry(days[0],{pass:false},{watch:[q],formal:[]},
    [{...q,matches:[{models:['F','B']},{models:['B']}]}],{warm:[{...q,preview:'暂评'}],near:[]},'本机收盘',false);
  assert.equal(first.items.length,1);
  assert.deepEqual(first.items[0].labels,['E9 观察 · R8','S7-F × R8','S7-B × R1']);
  const result=radar.merge([first,{date}],days,[{...first,source:'历史补算',items:[]},{date:days[9]}]);
  assert.deepEqual(result,[first,{date:days[9]}]);
});
test('performance uses next open, skips locked entries and never moves missing exits forward',()=>{
  const days=['周四','周五','下周一','二','三','四','五'];
  const bars=days.map((date,i)=>({date,open:10,close:10+i,vol:10}));
  const calc=()=>radar.performance('000001',bars,days,0);
  assert.equal(calc().buy,days[1]);
  assert.deepEqual(calc().returns.map(Math.round),[20,40,60]);
  bars[2].vol=0;
  assert.equal(calc().returns[0],'缺价');
  bars[1].open=11;
  assert.match(calc().status,/涨停/);
  bars[1].vol=0;
  assert.match(calc().status,/停牌/);
  assert.equal(radar.performance('000001',bars,days,6).status,'待开盘');
});
test('backfill uses prior-session candidates for S7, excludes future prices and persists newest first',async()=>{
  const index=Array.from({length:40},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),close:10}));
  const calendar=index.slice(-20).map(b=>b.date);
  const days=calendar.slice(-10);
  const history=Array.from({length:150},(_,i)=>({date:new Date(Date.UTC(2026,0,i-109)).toISOString().slice(0,10),
    vol:100,low:10,high:i<70?20:16,open:11,close:11.8}));
  history.at(-3).vol=140;
  history.at(-2).high=60;
  const records=[];
  await radar.backfill({days,records,calendar,index,series:new Map([['000002',history]]),rows:[board(1,75,[])],
    poolsFor:async()=>({up:[],failed:[]}),rank:null,strength:{volume:()=>1.4},
    prior:{matches:()=>true,reconstruct:(_row,d,_p,_s,_r,_st,prior)=>{
      const row=board(1,d===calendar.at(-2)?80:75,[{...stock(2),date:d}]);
      row.date=d;
      Object.assign(row.strength,{base:75,available:prior.every(p=>p.value===75)?100:90});
      return row;
    }},rule:r,batch:async(a,s,fn)=>Promise.all(a.map(fn)),signal:new AbortController().signal,
    getBars:async()=>history,save:day=>records.push(day),partial:false});
  assert.equal(records.length,9);
  assert.equal(records[0].date,days.at(-2));
  assert.equal(records[1].items[0].performance.buy,days.at(-2));
  assert.deepEqual(records[0].items[0].labels,['S7-F × R8','S7-B × R1']);
  assert.ok(records[1].items[0].labels[0].startsWith('E9 观察'));
});
test('backup adjusts historical OHLC by ex-date, keeps share volume and rejects missing factors',()=>{
  const bars=['2026-08-05','2026-08-06'].map(day=>({day,open:20,close:22,low:18,high:24,volume:32000}));
  const factors={total:2,data:[{d:'2026-08-06',f:'1'},{d:'1900-01-01',f:'2'}]};
  const [before,after]=radar.adjustSina(bars,factors);
  assert.deepEqual(before,{date:'2026-08-05',open:10,close:11,low:9,high:12,vol:320});
  assert.equal(after.close,22);
  assert.throws(()=>radar.adjustSina(bars,{total:1,data:factors.data.slice(0,1)}));
  assert.throws(()=>radar.adjustSina(bars,{total:2,data:[]}));
});
test('a timed-out industry request discards late JSONP and leaves the retry intact',async()=>{
  const page=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
  const src=page.slice(page.indexOf('let sinaFundsRequest ='),page.indexOf('function mainFlowSnapshot'));
  const win={},timers=[];
  const ctx={window:win,URL,URLSearchParams,document:{head:{append(){}},createElement:()=>({remove(){}})},
    setTimeout:fn=>timers.push(fn),clearTimeout:()=>{}};
  require('node:vm').runInNewContext(src,ctx);
  const request=()=>ctx.readSinaFunds('https://example.org/','prices',{});
  const first=request();
  timers[0]();
  await assert.rejects(first,/超时/);
  const second=request();
  win.__marketFunds1('stale');
  assert.equal(win.__marketFunds1,undefined);
  win.__marketFunds2('fresh');
  assert.equal(await second,'fresh');
  assert.equal(win.__marketFunds2,undefined);
});
