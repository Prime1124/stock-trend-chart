function createSectorQuotes(readSinaFunds) {
  'use strict';
  const base = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/';
  const jsonp = (method, params) => readSinaFunds(base + 'jsonp_v2.php/', method, params);
  const membership = new Map();
  let directory;
  let directoryReadAt = 0;

  async function list(kind, signal) {
    if (!directory || Date.now() - directoryReadAt >= 30 * 60_000) {
      const payload = await jsonp('Market_Center.getHQNodes');
      const groups = payload[1]?.find(group => group[0] === 'A股')?.[1];
      if (!Array.isArray(groups)) throw new Error('新浪板块目录格式异常');
      directory = new Map(groups.map(group => [group[0], group[1]]));
      directoryReadAt = Date.now();
    }
    signal?.throwIfAborted();
    const groups = kind === 'concept' ? ['热门概念'] : ['申万一级', '申万二级'];
    return groups.flatMap((group, i) => {
      if (!directory.get(group)?.length) throw new Error('新浪板块目录不完整');
      return directory.get(group).map(([name, , id]) => ({ id, name, level: kind === 'industry' ? i + 1 : null }));
    });
  }

  async function readMembership(id, signal) {
    const cached = membership.get(id);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.symbols;
    const read = (method, params) => jsonp('Market_Center.' + method, { node: id, ...params });
    const page = n => read('getHQNodeDataSimple', { sort: 'symbol', asc: 1, num: 100, page: n });
    const [first, count] = await Promise.all([page(1), read('getHQNodeStockCountSimple')]);
    signal?.throwIfAborted();
    const total = Number(count);
    if (!Number.isInteger(total) || total < 1 || !Array.isArray(first)) throw new Error('新浪未提供该板块成分股');
    const rows = [...first];
    for (let n = 2; n <= Math.ceil(total / 100); n += 4) {
      const pages = await Promise.all(Array.from({ length: Math.min(4, Math.ceil(total / 100) - n + 1) }, (_, i) => page(n + i)));
      signal?.throwIfAborted();
      if (pages.some(result => !Array.isArray(result))) throw new Error('新浪成分股分页不完整');
      rows.push(...pages.flat());
    }
    if (new Set(rows.map(row => row.symbol)).size !== total) throw new Error('新浪成分股数量不完整');
    const symbols = rows.filter(row => /^(sh6\d{5}|sz[03]\d{5}|bj\d{6})$/.test(row.symbol))
      .map(row => (row.symbol.startsWith('sh') ? '1.' : '0.') + row.code);
    membership.set(id, { at: Date.now(), symbols });
    return symbols;
  }

  async function members(id, signal, backup) {
    const symbols = await readMembership(id, signal);
    async function batch(codes) {
      try {
        const rows = await publicTencentQuotes(codes, signal);
        if (new Set(rows.map(r=>r.symbol)).size !== codes.length) throw new Error('腾讯成分股行情未返回完整');
        return rows;
      } catch (e) {
        signal.throwIfAborted();
        if (!backup) throw e;
        return backup(codes, signal);
      }
    }
    const batches = [];
    for (let i = 0; i < symbols.length; i += 200) batches.push(batch(symbols.slice(i, i + 200)));
    return (await Promise.all(batches)).flat().map(row => {
      const stamp = Number.isFinite(row.at) ? new Date(row.at + 8 * 3600000).toISOString() : '';
      return {
        symbol: publicTicker(row.symbol), code: row.symbol.slice(2), name: row.name,
        price: row.price, change: row.changePercent, amount: row.amount, floatCap: row.floatCap,
        date: stamp.slice(0, 10), time: stamp.slice(11, 19), source: row.source || '腾讯'
      };
    });
  }

  return { list, members, readMembership };
}
