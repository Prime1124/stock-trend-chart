'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fibonacciLevels, fibonacciExtremes} = require('../fibonacci.js');

test('Retracements start at the second anchor and end at the first', () => {
  const levels = fibonacciLevels(10,20);
  assert.deepEqual(levels.map(l=>l.value), [20,17.64,16.18,15,13.82,12.14,10]);
  assert.deepEqual(levels.filter(l=>l.key).map(l=>l.label), ['38.2%','61.8%']);
  assert.deepEqual(fibonacciLevels(20,10).map(l=>l.value),[10,12.36,13.82,15,16.18,17.86,20]);
});

test('Visible highs and lows are ordered by date, including a falling move', () => {
  const bars = [
    {date:'2026-10-09',high:45,low:21},
    {date:'2026-10-12',high:20,low:5},
    {date:'2026-10-13',high:27,low:7}
  ];
  assert.deepEqual(fibonacciExtremes(bars).map(p=>p.value),[45,5]);
  assert.deepEqual(fibonacciExtremes(bars.slice(1)).map(p=>p.value),[5,27]);
  assert.deepEqual(fibonacciExtremes(bars.slice(2)).map(p=>p.side),['low','high']);
});

test('No division lines on flat or empty intervals', () => {
  assert.deepEqual(fibonacciExtremes([]),[]);
  assert.deepEqual(fibonacciExtremes([{date:'2026-10-12',low:9,high:9}]),[]);
});

const {fibonacciSwing} = require('../fibonacci.js');
function series(values) {
  return values.map((value,i) => ({
    date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),
    low:value-1, high:value+1, atr:2
  }));
}
test('Auto chooses the recent rising leg and follows new highs', () => {
  const bars=series([55,45,37,32,35,39,42,43,41,40]);
  const pivots={low:[{i:3}],high:[{i:0}]};
  const pair=fibonacciSwing(bars,pivots);
  assert.equal(pair.kind,'近期波段');
  assert.deepEqual(pair.points.map(p=>p.value),[31,44]);
  bars.at(-1).high=48;
  assert.deepEqual(fibonacciSwing(bars,pivots).points.map(p=>p.value),[31,48]);
});
test('Auto follows a falling leg and discards a breached starting high', () => {
  const bars=series([15,22,30,28,25,21,17,18,20,24,23]);
  const pivots={high:[{i:2}],low:[{i:0}]};
  assert.deepEqual(fibonacciSwing(bars,pivots).points.map(p=>p.value),[31,16]);
  bars.at(-1).high=35;
  assert.deepEqual(fibonacciSwing(bars,pivots).points.map(p=>p.value),[14,35]);
});
test('A small swing uses the last 60 sessions, ignoring an older outlier', () => {
  const bars=series([180,...Array.from({length:60},(_,i)=>80+i*.02)]);
  const result=fibonacciSwing(bars,{low:[{i:1}],high:[{i:0}]});
  assert.equal(result.kind,'近 60 日高低点');
  assert.deepEqual(result.points.map(p=>p.date),[bars[1].date,bars.at(-1).date]);
});
test('Automatic drawing skips a flat or ambiguous range', () => {
  const pivots={low:[],high:[]};
  assert.deepEqual(fibonacciSwing([],pivots).points,[]);
  assert.deepEqual(fibonacciSwing(series([5,5,5]),pivots).points,[]);
  assert.deepEqual(fibonacciSwing([{high:3,low:3,date:'2026-01-01'}],pivots).points,[]);
});
