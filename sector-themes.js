'use strict';

window.sectorThemes = (() => {
  const api = 'https://flash-api.xuangubao.cn/api/';
  const quotes = 'https://api-ddc-wscn.xuangubao.cn/market/real';
  const fields = 'prod_name,last_px,px_change_rate,turnover_value,circulation_value,update_time,trade_status';
  const exchange = { SS: 'sh', SZ: 'sz', BJ: 'bj' };
  const isShare = symbol => /^(?:6\d{5}\.SS|[03]\d{5}\.SZ|[489]\d{5}\.BJ)$/.test(symbol);
  const stamp = seconds => new Date((seconds + 28800) * 1000).toISOString();
  const clockNumber = seconds => seconds ? Number(stamp(seconds).slice(11, 19).replaceAll(':', '')) : 0;
  let composition = new Map(), catalog = new Map(), catalogDate, revision = 0;

  async function read(url, signal) {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]), cache: 'no-store' });
    if (!response.ok) throw new Error('选股宝 HTTP ' + response.status);
    const json = await response.json();
    if (json.code !== 20000) throw new Error('选股宝 · ' + json.message);
    return json.data;
  }

  async function list(kind, signal) {
    const current = ++revision;
    const [directory, pools] = await Promise.all([
      read(api + 'surge_stock/plates', signal),
      Promise.allSettled(['limit_up', 'limit_up_broken'].map(key => read(api + 'pool/detail?pool_name=' + key, signal)))
    ]);
    signal.throwIfAborted();
    if (!Array.isArray(directory?.items) || !directory.timestamp) throw new Error('题材目录未返回有效交易日');
    const date = stamp(directory.timestamp).slice(0, 10);
    const stocksByBoard = date === catalogDate ? new Map(composition) : new Map();
    const poolReady = {}, grouped = new Map();
    for (const [index, result] of pools.entries()) {
      const kind = index ? 'failed' : 'up';
      const rows = result.status === 'fulfilled' ? result.value : null;
      poolReady[kind] = Array.isArray(rows) && rows.every(row => row.first_limit_up > 0 && stamp(row.first_limit_up).startsWith(date));
      if (!poolReady[kind]) {
        console.warn('选股宝' + (index ? '炸板' : '涨停') + '池未取得', result.reason || '日期或格式不匹配');
        continue;
      }
      for (const row of rows) {
        for (const plate of row.surge_reason?.related_plates || []) {
          const name = plate.plate_name;
          if (!grouped.has(name)) grouped.set(name, new Map());
          const stocks = grouped.get(name);
          const eventAt = index ? row.last_break_limit_up : row.last_limit_up;
          if (stocks.has(row.symbol) && stocks.get(row.symbol).at > eventAt) continue;
          stocks.set(row.symbol, { at: eventAt,
            limit: { kind, boards: row.limit_up_days, first: clockNumber(row.first_limit_up),
              broken: clockNumber(row.last_break_limit_up) } });
        }
      }
    }
    const boards = directory.items.filter(p => p.id > 0).map(p => ({
      id: p.id, name: p.name, description: p.description || '', date, poolReady,
      upCount: poolReady.up ? [...(grouped.get(p.name)?.values() || [])].filter(x => x.limit.kind === 'up').length : null,
      change: null
    }));

    const memberships = await Promise.allSettled(boards.map(async board => {
      let stocks = stocksByBoard.get(board.id);
      if (!stocks) {
        const data = await read(api + 'plate/plate_set?id=' + encodeURIComponent(board.id), signal);
        if (!Array.isArray(data?.stocks)) throw new Error('题材成分未取得');
        stocks = data.stocks.map(stock => stock.symbol).filter(isShare);
        stocksByBoard.set(board.id, stocks);
      }
      const active = [...(grouped.get(board.name)?.keys() || [])].filter(isShare);
      return [...new Set([...stocks, ...active])];
    }));
    signal.throwIfAborted();
    const symbols = [...new Set(memberships.flatMap(result => result.status === 'fulfilled' ? result.value : []))];
    const prices = new Map(), errors = new Map();
    const jobs = [];
    for (let start = 0; start < symbols.length; start += 250) {
      const chunk = symbols.slice(start, start + 250);
      jobs.push(read(quotes + '?prod_code=' + chunk.join(',') + '&fields=' + fields, signal).then(page => {
        if (!page?.snapshot || !Array.isArray(page.fields) || !fields.split(',').every(name => page.fields.includes(name))) {
          throw new Error('成分股报价字段不完整');
        }
        for (const ticker of chunk) {
          const values = page.snapshot[ticker];
          if (!Array.isArray(values)) {
            errors.set(ticker, '成分股报价不完整');
            continue;
          }
          const row = Object.fromEntries(page.fields.map((key, i) => [key, values[i]]));
          if (!(row.update_time > 0) || row.trade_status === 'HALT' || row.delisting_date > 0) continue;
          const code = ticker.slice(0, 6), at = stamp(row.update_time);
          prices.set(ticker, { symbol: exchange[ticker.slice(-2)] + code, code, name: row.prod_name, price: row.last_px,
            change: row.px_change_rate, amount: row.turnover_value, floatCap: row.circulation_value,
            date: at.slice(0, 10), time: at.slice(11, 19) });
        }
      }).catch(error => {
        signal.throwIfAborted();
        for (const ticker of chunk) errors.set(ticker, error.message);
      }));
    }
    await Promise.all(jobs);
    signal.throwIfAborted();
    if (current !== revision) throw new DOMException('题材行情请求已被替换', 'AbortError');
    const next = new Map();
    boards.forEach((board, i) => {
      const result = memberships[i];
      const error = result.status === 'rejected' ? result.reason.message : result.value.map(ticker => errors.get(ticker)).find(Boolean);
      const members = [];
      if (error) {
        board.error = error;
      } else {
        const activity = grouped.get(board.name);
        let totalChange = 0, traded = 0;
        for (const ticker of result.value) {
          const quote = prices.get(ticker);
          if (!quote) continue;
          const sameDay = quote.date === date;
          members.push({ ...quote, limit: sameDay ? activity?.get(ticker)?.limit : undefined });
          if (sameDay && quote.amount > 0 && quote.price > 0 && Number.isFinite(quote.change)) {
            totalChange += quote.change;
            traded++;
          }
        }
        if (traded) board.change = totalChange / traded;
      }
      next.set(board.id, members);
    });
    catalogDate = date;
    composition = stocksByBoard;
    catalog = next;
    return boards;
  }

  async function members(id, signal) {
    signal.throwIfAborted();
    return catalog.get(id);
  }

  return { list, members };
})();
