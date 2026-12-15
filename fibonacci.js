'use strict';

// The end of a move is 0% retraced. Returning to the start retraces 100%.
function fibonacciLevels(a, b) {
  return [0, 236, 382, 500, 618, 786, 1000].map(n => ({
    label: (n / 10) + '%', value: (b * (1000 - n) + a * n) / 1000,
    key: n === 382 || n === 618, end: n === 0 || n === 1000
  }));
}

function fibonacciExtremes(bars) {
  if (!bars.length) return [];
  let low = bars[0], high = bars[0];
  for (const b of bars) {
    if (b.low < low.low) low = b;
    if (b.high > high.high) high = b;
  }
  if (low.low === high.high) return [];
  const points = [{ date:low.date, value:low.low, side:'low' },
    { date:high.date, value:high.high, side:'high' }];
  return low.date > high.date ? points.reverse() : points;
}

// A is a confirmed pivot. B can move while the current upswing or downswing develops.
function fibonacciSwing(bars, pivots) {
  const start = Math.max(0, bars.length - 60);
  const candidates = ['low','high'].flatMap(side =>
    pivots[side].filter(p => p.i >= start).map(p => ({i:p.i, side})));
  for (const {i,side} of candidates.sort((a,b) => b.i-a.i)) {
    const up = side === 'low', other = up ? 'high' : 'low';
    const a = bars[i], sign = up ? 1 : -1;
    let j = i;
    for (let k = i + 1; k < bars.length; k++) {
      if (sign * (bars[k][side] - a[side]) < 0) { j = i; break; }
      if (sign * (bars[k][other] - bars[j][other]) >= 0) j = k;
    }
    const b = bars[j], range = sign * (b[other] - a[side]);
    if (j - i >= 4 && range >= Math.max(Math.abs(a[side]) * .05, 2 * a.atr)) {
      return {kind:'近期波段', points:[
        {date:a.date,value:a[side],side}, {date:b.date,value:b[other],side:other}
      ]};
    }
  }
  const points = fibonacciExtremes(bars.slice(start));
  // A daily bar alone cannot tell us in which order its high and low occurred.
  return {kind:'近 ' + (bars.length-start) + ' 日高低点',
    points:points.length && points[0].date !== points[1].date ? points : []};
}

function createFibonacci({state, canvas, ctx, draw, price, segment, $}) {
  const toggle = $('fibToggle'), tools = $('fibTools'), hint = $('fibHint'), levels = $('fibLevels');
  const snap = $('fibSnap'), clean = $('fibClean'), position = $('fibPosition');
  let storageKey, enabled = false, drawing = false, consumed = false;
  let saved = [], first = null, cursor = null, grip = null;
  let automatic = true, manual = [], swing = {kind:'',points:[]};
  const active = () => enabled && !drawing && saved.length === 2;
  const distinct = pair => pair.length === 2 && price(pair[0].value) !== price(pair[1].value);
  const describe = pt => pt.date + '  ' + price(pt.value);
  const label = pt => pt.side === 'high' ? '高点' : pt.side === 'low' ? '低点' : '';

  function store() {
    try {
      // Persist only deliberate choices. A quote refresh must never overwrite manual anchors.
      localStorage.setItem(storageKey, JSON.stringify({saved:manual, enabled, automatic}));
    } catch { hint.textContent += ' · 当前浏览器无法保存画线'; }
  }
  function sync() {
    const key = 'stock.fib.v1.' + state.loadedSymbol + '.' + state.loadedAdjustment;
    toggle.disabled = !state.bars.length;
    if (key !== storageKey) {
      storageKey = key;
      enabled = automatic = true;
      drawing = consumed = false;
      first = cursor = grip = null;
      manual = [];
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (Array.isArray(data?.saved) && data.saved.length === 2 && data.saved.every(p =>
          p && Number.isFinite(p.value) && state.allBars.some(b => b.date === p.date)) && distinct(data.saved)) {
          manual = data.saved;
          automatic = data.automatic === true;
        }
        if (data?.enabled === false) enabled = false;
      } catch { /* Storage is optional. */ }
    }
    const refreshed = manual.map(p => {
      const bar = state.allBars.find(b => b.date === p.date);
      return bar && ['high','low'].includes(p.side) ? {...p, value:bar[p.side]} : p;
    });
    if (distinct(refreshed)) manual = refreshed;
    swing = fibonacciSwing(state.bars, state.pivots);
    if (!distinct(swing.points)) swing.points = [];
    if (!grip && !drawing) saved = automatic ? swing.points : manual;
    update();
  }
  function update(message) {
    toggle.setAttribute('aria-pressed', String(enabled));
    tools.hidden = !enabled;
    levels.hidden = position.hidden = !active();
    canvas.classList.toggle('fib-drawing', enabled && drawing);
    canvas.classList.toggle('fib-ready', active());
    canvas.classList.toggle('fib-auto', active() && automatic);
    canvas.classList.remove('fib-grab', 'fib-moving');
    $('fibFollow').setAttribute('aria-pressed', String(!drawing && automatic));
    $('fibRecall').hidden = !manual.length || !automatic || drawing;
    $('fibReverse').disabled = $('fibZoom').disabled = !active();
    $('fibClear').disabled = !saved.length && !first;
    $('fibReset').textContent = drawing ? '取消' : '手动画线';
    $('fibClear').textContent = automatic ? '隐藏' : '清除';
    snap.parentElement.hidden = automatic && !drawing;
    if (!enabled) return;
    if (message) hint.textContent = message;
    else if (first) hint.textContent = 'A  ' + describe(first) + ' · 请选择终点 B';
    else if (drawing) hint.textContent = '在日 K 图上点选起点 A 和终点 B，或直接拖动。';
    else if (!active()) hint.textContent = '暂时无法判断高低点的先后或价格没有变化，等待新行情。';
    else {
      const [a,b] = saved;
      hint.textContent = (automatic ? swing.kind : '自选波段') + ' · ' +
        (a.value < b.value ? '上涨回撤' : '下跌反弹') +
        '　A ' + label(a) + ' ' + describe(a) + '　B ' + label(b) + ' ' + describe(b);
    }
    if (active()) {
      const entries = fibonacciLevels(saved[0].value, saved[1].value);
      const [lo,hi] = entries.filter(l => l.key).sort((a,b) => a.value-b.value);
      const latest = state.bars.at(-1).close;
      const relative = latest < Number(price(lo.value)) ? '下方' : latest > Number(price(hi.value)) ? '上方' : '内';
      position.textContent = '最新价 ' + price(latest) + '，位于 38.2% 至 61.8% 分割区间（' +
        price(lo.value) + ' – ' + price(hi.value) + '）' + relative + '。';
      levels.replaceChildren(...entries.map(level => {
        const span = document.createElement('span'), b = document.createElement('b');
        if (level.key) span.className = 'fib-key';
        b.textContent = price(level.value);
        span.append(level.label, b);
        return span;
      }));
    }
  }
  function reset(next, picking) {
    enabled = next;
    drawing = picking;
    first = cursor = grip = null;
    saved = automatic ? swing.points : manual;
    update();
    store();
    draw();
  }
  function finish(pair) {
    if (!distinct(pair)) {
      cursor = null;
      update('起点和终点价格相同，请选择不同的价格。');
      draw();
      return;
    }
    automatic = false;
    manual = pair;
    reset(true, false);
  }
  function cancel() {
    if (enabled && (drawing || grip)) reset(true, false);
  }
  toggle.onclick = () => reset(!enabled, false);
  $('fibFollow').onclick = () => { automatic = true; reset(true, false); };
  $('fibRecall').onclick = () => { automatic = false; reset(true, false); };
  $('fibZoom').onclick = () => {
    const indexes = saved.map(p => state.bars.findIndex(b => b.date === p.date));
    if (indexes.includes(-1)) return update('端点超出分析区间，请先扩大分析区间。');
    const start = Math.max(-1, Math.min(...indexes) - 8);
    const last = automatic ? state.bars.length - 1 : Math.max(...indexes);
    const end = Math.min(state.chart.fullEnd, last + 12);
    if ($('fibZoom').textContent === '查看全图') {
      state.view = null;
      state.focusStructure = false;
    } else state.view = {start,end};
    draw();
  };
  $('fibAuto').onclick = () => {
    const c = state.chart;
    const pair = fibonacciExtremes(state.bars.slice(c.firstVisible, c.lastVisible + 1));
    if (pair.length) finish(pair);
    else update('可见区间内没有足够的价格变化，请平移或缩小图表。');
  };
  $('fibReverse').onclick = () => finish([...saved].reverse());
  $('fibReset').onclick = () => reset(true, !drawing);
  $('fibClear').onclick = () => {
    if (!automatic) manual = [];
    automatic = true;
    reset(false, false);
  };
  clean.onchange = () => { cursor = null; draw(); };
  snap.onchange = () => { cursor = null; draw(); };

  function xy(p) {
    const i = state.bars.findIndex(b => b.date === p.date);
    const c = state.chart;
    return {x: i < 0 ? c.left - 20 : c.x(i), y: c.y(p.value)};
  }
  function local(e) {
    const r = canvas.getBoundingClientRect();
    return {x:e.clientX - r.left, y:e.clientY - r.top};
  }
  function hit(e) {
    if (!active() || automatic) return -1;
    const m = local(e), c = state.chart;
    let nearest = e.pointerType === 'touch' ? 22 : 11, index = -1;
    saved.forEach((p,i) => {
      const pos = xy(p), gap = Math.hypot(pos.x - m.x, pos.y - m.y);
      if (pos.x >= c.left && pos.x <= c.right && pos.y >= c.top && pos.y <= c.priceBottom && gap < nearest) {
        index = i;
        nearest = gap;
      }
    });
    return index;
  }
  function pick(e) {
    const c = state.chart, m = local(e);
    if (m.x < c.left || m.x > Math.min(c.right,c.boundary) || m.y < c.top || m.y > c.priceBottom) return null;
    const index = Math.max(0, Math.min(state.bars.length - 1, Math.round(c.xStart + (m.x - c.left) / c.step)));
    const value = c.max - (m.y - c.top) * (c.max - c.min) / (c.priceBottom - c.top);
    if (!snap.checked) return {date:state.bars[index].date, value:Number(price(value))};
    // Thin candles can be harder to target than their wicks, especially on touch screens.
    const radius = Math.ceil((e.pointerType === 'touch' ? 10 : 5) / c.step);
    let best, distance = Infinity;
    for (let i = Math.max(c.firstVisible,index-radius); i <= Math.min(c.lastVisible,index+radius); i++) {
      const b = state.bars[i];
      for (const side of ['high','low']) {
        const d = Math.hypot((c.x(i)-m.x)*1.4,c.y(b[side])-m.y);
        if (d < distance) {
          distance = d;
          best = {date:b.date, value:b[side], side};
        }
      }
    }
    return best;
  }
  function draft() {
    if (grip?.index >= 0 && cursor) return saved.map((p,i) => grip.index === i ? cursor : p);
    if (!drawing) return saved;
    return [first, cursor].filter(Boolean);
  }

  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    consumed = false;
    if (!enabled || !state.chart) return;
    const index = hit(e);
    if (!drawing && index < 0) return;
    consumed = true;
    e.stopImmediatePropagation();
    const point = pick(e);
    if (!point && index < 0) {
      update('请在历史日 K 的价格区域内选点。');
      return;
    }
    grip = {id:e.pointerId, index, x:e.clientX, y:e.clientY, point, moved:false};
    canvas.setPointerCapture(e.pointerId);
    if (index >= 0) canvas.classList.add('fib-moving');
    cursor = index >= 0 ? saved[index] : point;
    draw();
  }, true);
  canvas.addEventListener('pointermove', e => {
    if (!enabled || !state.chart || !e.isPrimary) return;
    if (!grip && !drawing) {
      canvas.classList.toggle('fib-grab',hit(e) >= 0);
      return;
    }
    e.stopImmediatePropagation();
    if (grip) {
      if (grip.id !== e.pointerId) return;
      if (!grip.moved && Math.hypot(e.clientX-grip.x,e.clientY-grip.y) < 5) return;
      grip.moved = true;
      if (!first && grip.index < 0) first = grip.point;
    }
    cursor = pick(e);
    draw();
  }, true);
  canvas.addEventListener('pointerup', e => {
    if (grip?.id !== e.pointerId) return;
    const done = grip;
    grip = null;
    const point = done.moved ? pick(e) : done.point;
    cursor = null;
    if (done.index >= 0) {
      if (done.moved && point) return finish(saved.map((p,i) => i === done.index ? point : p));
    } else if (point && first) return finish([first,point]);
    else if (point) first = point;
    update();
    draw();
  }, true);
  canvas.addEventListener('lostpointercapture', e => {
    if (grip?.id !== e.pointerId) return;
    grip = cursor = null;
    update();
    draw();
  });
  canvas.addEventListener('pointerleave', () => {
    if (!grip && cursor) { cursor = null; draw(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !enabled || $('stockWorkspace').hidden || (!drawing && !grip)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }, true);

  function paint() {
    const boxes = [];
    if (!enabled) return boxes;
    const zoomText = state.view && active() && saved.every(p => {
      const i = state.bars.findIndex(b => b.date === p.date);
      return i >= state.view.start && i <= state.view.end;
    }) ? '查看全图' : '放大波段';
    if ($('fibZoom').textContent !== zoomText) $('fibZoom').textContent = zoomText;
    const c = state.chart, pair = draft(), points = pair.map(xy);
    const {left,right,top,priceBottom} = c;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left,top,right-left,priceBottom-top);
    ctx.clip();
    ctx.font = '12px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (distinct(pair)) {
      const [a,b] = points;
      const entries = fibonacciLevels(pair[0].value,pair[1].value);
      const band = entries.filter(l => l.key).map(l => c.y(l.value));
      ctx.fillStyle = '#f9be4712';
      ctx.fillRect(left,Math.min(...band),right-left,Math.abs(band[1]-band[0]));
      segment(a.x,a.y,b.x,b.y,'#ffd893ca',1.25,[4,4]);
      for (const level of entries) {
        const y = c.y(level.value);
        segment(left,y,right,y,level.key ? '#ffca67' : level.end ? '#ecddbaac' : '#94b7deaa',
          level.key ? 1.45 : 1, level.key || level.end ? [] : [4,3]);
      }
      // Keep key levels readable even when a very short swing compresses the scale.
      entries.sort((a,b) => Number(b.key)-Number(a.key) || Number(b.end)-Number(a.end));
      for (const level of entries) {
        const y = c.y(level.value);
        if (y < top || y > priceBottom) continue;
        const compact = right-left < 460;
        const text = level.label + (compact ? '' : '  ' + price(level.value));
        const width = Math.ceil(ctx.measureText(text).width) + 10, height = 17;
        const cy = Math.min(priceBottom-9,Math.max(top+9,y));
        const x = [right-width-2,left+2].find(x =>
          points.every(p => Math.abs(p.y-cy)>16 || p.x<x-9 || p.x>x+width+9) &&
          boxes.every(r => Math.abs(cy-r.y-height/2)>=height+1 || x>r.x+r.width || r.x>x+width));
        if (x === undefined) continue;
        boxes.push({x,y:cy-height/2,width,height});
        ctx.fillStyle = level.key ? '#533b1b' : '#1d2c41';
        ctx.fillRect(x,cy-height/2,width,height);
        ctx.fillStyle = level.key ? '#ffdc8f' : '#dae5f4';
        ctx.fillText(text,x+5,cy+.5);
      }
    }
    points.forEach(({x,y},i) => {
      if (x < left || x > right || y < top || y > priceBottom) return;
      ctx.beginPath();
      ctx.arc(x,y,5.5,0,2*Math.PI);
      ctx.fillStyle = '#131b29';
      ctx.fill();
      ctx.strokeStyle = '#ffcd74';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      const text = (i ? 'B ' : 'A ') + price(pair[i].value);
      const width = ctx.measureText(text).width+9;
      const px = x+width+8 > right ? x-width-8 : x+8;
      const py = y < top+24 ? y+7 : y-23;
      if (boxes.some(b => b.x < px+width && b.x+b.width > px && b.y < py+17 && b.y+b.height > py)) return;
      boxes.push({x:px,y:py,width,height:17});
      ctx.fillStyle = '#ffda90';
      ctx.fillRect(px,py,width,17);
      ctx.fillStyle = '#221b10';
      ctx.fillText(text,px+4,py+9);
    });
    ctx.restore();
    return boxes;
  }
  return {sync, paint, cancel, clean:() => enabled && clean.checked, suppressClick:() => consumed};
}
if (typeof module !== 'undefined' && module.exports) module.exports = {fibonacciLevels, fibonacciExtremes, fibonacciSwing};
