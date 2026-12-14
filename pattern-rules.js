'use strict';

// All prices use the same adjusted basis. The current session is always a separate quote.
const patternRules = (() => {
  const labels = ['超跌擒涨停', '涨停回马枪', '量柱擒涨停', '加速信号'];
  const strong = (bar, previous) => bar.c + 1e-8 >= 1.04 * bar.o && bar.c + 1e-8 >= 1.03 * previous.c;
  const average = bars => bars.reduce((v, b) => v + b.c, 0) / bars.length;
  const price = n => n.toFixed(2);
  const date = bar => bar.d.slice(5).replace('-', '/');
  const percent = n => (n * 100).toFixed(1) + '%';
  function valid(b) {
    return /^\d{4}-\d\d-\d\d$/.test(b.d) && [b.o,b.c,b.h,b.l,b.v].every(x => Number.isFinite(x) && x > 0)
      && b.l <= Math.min(b.o, b.c) && b.h >= Math.max(b.o, b.c);
  }

  function match(history, x, limits) {
    const t = [...history, x], y = history.at(-1), hits = new Map();
    if (!y || !valid(x)) return [];
    const add = (id, level, reason) => {
      if (!hits.has(id)) hits.set(id, { id, level, reason });
    };
    const engulf = y.c < y.o && x.c > x.o && x.o <= y.c && x.c >= y.o;
    // Newest eligible limit wins within each strategy. Other strategies can also match.
    for (let i = t.length - 3; i >= Math.max(60, t.length - 11); i--) {
      const a = t[i];
      if (!limits.has(a.d)) continue;
      const floor = Math.min(...t.slice(i - 60, i).map(b => b.l));
      if (t[i - 1].c > floor * 1.15 + 1e-8) continue;
      const pull = history.slice(i + 1);
      const broken = pull.findIndex(b => b.c < a.l);
      const start = date(a) + ' 涨停底 ' + price(a.l);
      if (broken >= 0 && y.c < a.l && x.c > a.l && pull.slice(broken).every(b => b.c <= a.l)) {
        add(0, a.l, start + ' · ' + date(pull[broken]) + ' 跌破 · 首次收回');
      }
      if (!engulf || t.slice(i + 1).some(b => b.l < a.l)) continue;
      let peak = i;
      for (let k = i + 1; k < history.length; k++) if (t[k].v > t[peak].v) peak = k;
      const high = t[peak];
      if (y.v <= high.v * .5) {
        add(1, a.l, start + ' · 昨量为 ' + date(high) + ' 峰值的 ' + percent(y.v / high.v) + ' · 阳包阴');
      }
      if (peak < history.length - 1 && high.c > high.o &&
          t.slice(peak - 19, peak).every(b => b.v <= high.v) &&
          t.slice(peak + 1).every(b => b.l >= high.l)) {
        add(2, high.l, date(a) + ' 涨停 · ' + date(high) + ' 高量低点 ' + price(high.l) + ' 未破 · 阳包阴');
      }
    }
    if (strong(x, y) && t.length >= 64) {
      const ma = average(t.slice(-60)), bias = x.c / ma - 1;
      for (let n = 3; n <= 5 && bias > 0 && bias < .1 - 1e-10; n++) {
        const i = history.length - n - 1;
        if (i < 59) continue;
        const a = t[i], base = average(t.slice(i - 59, i + 1));
        if (strong(a, t[i - 1]) && a.o <= base && a.c >= base &&
            t.slice(i - 20, i).every(b => a.c > b.h) && y.c < a.c &&
            history.slice(i + 1).every(b => b.v < a.v)) {
          add(3, ma, date(a) + ' 突破 · 缩量 ' + n + ' 天 · 再出大阳 · BIAS60 ' + (100 * bias).toFixed(2) + '%');
        }
      }
    }
    return [...hits.values()].sort((a,b) => a.id - b.id);
  }
  return { labels, valid, strong, match };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = patternRules;
