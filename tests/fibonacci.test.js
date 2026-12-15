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
