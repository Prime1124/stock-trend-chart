'use strict';
// Input cache is private. Publish only the derived signal file and site manifest.
const fs=require('node:fs'), path=require('node:path'), readline=require('node:readline');
const rules=require('../single-rules.js'), archive=require('../single-data.json');
const dir=process.argv[2], file=path.join(__dirname,'../single-v41.json');
const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
const index=read('cal.tmp').data.sh000001.day.filter(x=>+x[5]>0).map(x=>({d:x[0],c:+x[2]}));
const date=index.at(-1).d, start=index.at(-75).d, names=read('names.json');
if(!index.every((b,i)=>b.c>0 && (!i || b.d>index[i-1].d))) throw Error('指数日历无效');
const prior=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
if(prior && prior.date>date) throw Error('拒绝回退');
const groups=new Map(), universe=new Map();
for(const [id,list] of Object.entries(archive.groups)) for(const code of list.match(/.{6}/g)) groups.set(code,id);
const updates=fs.readdirSync(dir).filter(f=>/^close-\d{4}-\d\d-\d\d.json$/.test(f))
  .sort().map(f=>({d:f.slice(6,16),rows:read(f)})).filter(t=>t.d<=date);
let code,bars=[];
function add(){
  if(!code || !bars.length) return;
  for(const {d,rows} of updates) {
    if(d<=bars.at(-1).d || !rows[code]) continue;
    const r=rows[code], factor=r.pre/bars.at(-1).c;
    if(Math.abs(factor-1)>1e-7) for(const b of bars) for(const key of ['o','c','h','l']) b[key]*=factor;
    bars.push({...r,d});
    names[code]=r.name;
  }
  const a=rules.observe(bars,code,names[code],groups.get(code),start);
  if(a.length) universe.set(code,a);
}
(async()=>{
  for await (const line of readline.createInterface({input:fs.createReadStream(path.join(dir,'bars.csv'))})){
    const [k,day,o,c,h,l,turn,adv,st,est]=line.split(',');
    if(k!==code){add();code=k;bars=[]}
    const d=day.slice(0,10);
    if(d<=date) bars.push({d,o:+o,c:+c,h:+h,l:+l,turn:turn?+turn:NaN,adv:+adv,st:+st,
      estimated:!!+est || d==='2026-12-29' || d==='2026-12-30'});
  }
  add();
  const feed=rules.evaluate(universe,index.slice(-75),archive,prior?.date<date?prior:null).v41;
  if(feed.groups<40 || feed.board<2800 || (prior && feed.board<.95*prior.board)) throw Error('行情覆盖不足');
  // Preserve as-of rankings through subsequent ex-dates and changes in ST status.
  const previous=new Map((prior?.warnings||[]).map(w=>[w.date,w]));
  feed.warnings=feed.warnings.map(w=>w.date<date && previous.has(w.date)?previous.get(w.date):w);
  if(feed.warnings.length!==5 || feed.warnings.at(-1).date!==date) throw Error('预警日期不完整');
  if(prior && prior.date<date){
    if(!feed.dates.includes(prior.date)) throw Error('需补齐缺失的收盘日');
    feed.signals=feed.signals.filter(r=>r.date>prior.date).concat(prior.signals.filter(r=>feed.dates.includes(r.date)));
  }
  rules.filter.retain(feed,prior);
  rules.v61.attachCharts(feed,universe);
  const latest=updates.at(-1);
  feed.note='行业分类截至 '+archive.industryDate+'。'+
    (feed.dates[0]<='2026-12-31'?'2026-12-29 至 31 日用月末 ST 名单，29、30 日换手按成交量推算。':'')+
    (latest?'腾讯收盘快照，20 日均成交额仅核对正值。':'')+
    (feed.signals.some(r=>r.estimated)||feed.watch.some(r=>r.estimated)?'部分历史换手或成交额为估计值。':'');
  console.log(date,feed.board,feed.groups,[5,10,20].map(n=>rules.windowRows(feed,n).length),feed.watch.length,feed.warnings.map(w=>w.rows.length));
  fs.writeFileSync(file,JSON.stringify(feed,(k,v)=>typeof v==='number'?+v.toFixed(10):v)+'\n');
})();
