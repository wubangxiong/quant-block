/* 量化方块 · 收益俄罗斯方块
   真实日线回测 → 累计收益堆成方块 → 回撤时逐行消除 → 6/9 个策略同场演示。
   数据：腾讯日线（失败回退种子化模拟）；策略：本地模板 / DeepSeek 生成。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var round1 = function (v) { return Math.round(v * 10) / 10; };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var pct = function (v) { return (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; };
  var pad2 = function (n) { return n < 10 ? '0' + n : '' + n; };
  var clock = function () {
    var d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  };
  var hashStr = function (s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };

  var COLS = 12;     /* 方阵列数 */
  var ROWS = 20;     /* 方阵行数（最多堆叠高度） */

  var S = {
    code: '600519', name: '', bars: [], sim: false,
    list: [], pool: [], ws: [], step: 1, count: 6,
    chart: null, cursor: 0, playing: false, timer: null, speed: 2, loop: true,
    busy: false, sel: -1, genToken: 0, playToken: 0, _chAt: 0, dtI: -1
  };

  /* ============ 指标 ============ */
  function sma(src, n) {
    var out = new Array(src.length), sum = 0;
    for (var i = 0; i < src.length; i++) {
      sum += src[i];
      if (i >= n) sum -= src[i - n];
      out[i] = i >= n - 1 ? sum / n : null;
    }
    return out;
  }
  function ema(src, n) {
    var k = 2 / (n + 1), out = [], prev = null;
    for (var i = 0; i < src.length; i++) {
      prev = prev == null ? src[i] : src[i] * k + prev * (1 - k);
      out.push(prev);
    }
    return out;
  }
  function rsi(closes, n) {
    var out = new Array(closes.length).fill(null), gain = 0, loss = 0;
    for (var i = 1; i < closes.length; i++) {
      var d = closes[i] - closes[i - 1];
      var g = Math.max(d, 0), l = Math.max(-d, 0);
      if (i <= n) {
        gain += g; loss += l;
        if (i === n) out[i] = 100 - 100 / (1 + (loss === 0 ? 99 : gain / loss));
      } else {
        gain = (gain * (n - 1) + g) / n;
        loss = (loss * (n - 1) + l) / n;
        out[i] = 100 - 100 / (1 + (loss === 0 ? 99 : gain / loss));
      }
    }
    return out;
  }
  function kdj(bars, n) {
    var K = [], D = [], pk = 50, pd = 50;
    for (var i = 0; i < bars.length; i++) {
      var lo = Infinity, hi = -Infinity;
      for (var m = Math.max(0, i - n + 1); m <= i; m++) {
        if (bars[m].low < lo) lo = bars[m].low;
        if (bars[m].high > hi) hi = bars[m].high;
      }
      var rsv = hi === lo ? 50 : (bars[i].close - lo) / (hi - lo) * 100;
      pk = (2 * pk + rsv) / 3;
      pd = (2 * pd + pk) / 3;
      K.push(pk); D.push(pd);
    }
    return { k: K, d: D };
  }
  function boll(closes, n, mult) {
    var mid = sma(closes, n), up = [], lo = [];
    for (var i = 0; i < closes.length; i++) {
      if (mid[i] == null) { up.push(null); lo.push(null); continue; }
      var s = 0;
      for (var m = i - n + 1; m <= i; m++) s += Math.pow(closes[m] - mid[i], 2);
      var sd = Math.sqrt(s / n);
      up.push(mid[i] + mult * sd);
      lo.push(mid[i] - mult * sd);
    }
    return { mid: mid, up: up, lo: lo };
  }
  function atr(bars, n) {
    var out = [], prev = null;
    for (var i = 0; i < bars.length; i++) {
      var tr = i === 0 ? bars[i].high - bars[i].low :
        Math.max(bars[i].high - bars[i].low,
          Math.abs(bars[i].high - bars[i - 1].close),
          Math.abs(bars[i].low - bars[i - 1].close));
      prev = prev == null ? tr : (prev * (n - 1) + tr) / n;
      out.push(prev);
    }
    return out;
  }
  function crossUp(a, b, i) {
    return i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null &&
      a[i] > b[i] && a[i - 1] <= b[i - 1];
  }
  function crossDn(a, b, i) {
    return i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null &&
      a[i] < b[i] && a[i - 1] >= b[i - 1];
  }

  /* ============ 策略模板（10 类） ============ */
  var TEMPLATES = [
    {
      id: 'ma', zh: '双均线', grp: '趋势',
      prm: [{ k: '快线', min: 3, max: 20, step: 1 }, { k: '慢线', min: 12, max: 60, step: 2 }],
      fmt: function (v) { return 'MA(' + v[0] + ',' + v[1] + ')'; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var F = sma(closes, v[0]), L = sma(closes, v[1]);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(crossUp(F, L, i));
          sell.push(crossDn(F, L, i));
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'rsi', zh: 'RSI 反转', grp: '反转',
      prm: [{ k: '周期', min: 6, max: 20, step: 2 }, { k: '超卖', min: 20, max: 40, step: 2 }, { k: '超买', min: 60, max: 80, step: 2 }],
      fmt: function (v) { return 'RSI(' + v[0] + ') ' + v[1] + '/' + v[2]; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var R = rsi(closes, v[0]);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(R[i] != null && R[i] < v[1] && (R[i - 1] == null || R[i - 1] >= v[1]));
          sell.push(R[i] != null && R[i] > v[2]);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'brk', zh: '通道突破', grp: '突破',
      prm: [{ k: '突破窗口', min: 8, max: 40, step: 2 }, { k: '离场窗口', min: 5, max: 24, step: 1 }],
      fmt: function (v) { return '突破 ' + v[0] + ' / 离场 ' + v[1]; },
      calc: function (bars, v) {
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          var hi = -Infinity, lo = Infinity, j;
          for (j = Math.max(0, i - v[0]); j < i; j++) if (bars[j].high > hi) hi = bars[j].high;
          for (j = Math.max(0, i - v[1]); j < i; j++) if (bars[j].low < lo) lo = bars[j].low;
          buy.push(i > v[0] && bars[i].close > hi);
          sell.push(i > v[1] && bars[i].close < lo);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'mom', zh: '动量追击', grp: '动量',
      prm: [{ k: '周期', min: 5, max: 30, step: 1 }, { k: '阈值', min: 1, max: 8, step: 1 }],
      fmt: function (v) { return 'MOM(' + v[0] + ') > ' + v[1] + '%'; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          var m = i >= v[0] ? (closes[i] / closes[i - v[0]] - 1) * 100 : null;
          var p = i > v[0] ? (closes[i - 1] / closes[i - 1 - v[0]] - 1) * 100 : null;
          buy.push(m != null && m > v[1] && (p == null || p <= v[1]));
          sell.push(m != null && m < 0);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'vol', zh: '量价齐升', grp: '量价',
      prm: [{ k: '量比', min: 1.2, max: 3, step: 0.2 }, { k: '涨幅', min: 0.5, max: 4, step: 0.5 }],
      fmt: function (v) { return '量比 ' + v[0] + 'x · 涨 ' + v[1] + '%'; },
      calc: function (bars, v) {
        var vols = bars.map(function (b) { return b.volume; });
        var closes = bars.map(function (b) { return b.close; });
        var V = sma(vols, 20), M5 = sma(closes, 5);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          var chg = i > 0 ? (closes[i] / closes[i - 1] - 1) * 100 : 0;
          buy.push(V[i] != null && vols[i] > V[i] * v[0] && chg > v[1] && closes[i] > bars[i].open);
          sell.push(M5[i] != null && closes[i] < M5[i]);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'boll', zh: '布林回归', grp: '反转',
      prm: [{ k: '周期', min: 10, max: 40, step: 2 }, { k: '倍数', min: 1.5, max: 3, step: 0.1 }],
      fmt: function (v) { return 'BOLL(' + v[0] + ',' + v[1] + ')'; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var B = boll(closes, v[0], v[1]);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(B.lo[i] != null && closes[i] < B.lo[i]);
          sell.push(B.mid[i] != null && closes[i] > B.mid[i]);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'kdj', zh: 'KDJ 金叉', grp: '摆动',
      prm: [{ k: '周期', min: 5, max: 18, step: 1 }],
      fmt: function (v) { return 'KDJ(' + v[0] + ')'; },
      calc: function (bars, v) {
        var K = kdj(bars, v[0]);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(crossUp(K.k, K.d, i) && K.k[i] < 50);
          sell.push(crossDn(K.k, K.d, i) || K.k[i] > 85);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'macd', zh: 'MACD 交叉', grp: '趋势',
      prm: [{ k: '快线', min: 8, max: 16, step: 2 }, { k: '慢线', min: 20, max: 34, step: 2 }],
      fmt: function (v) { return 'MACD(' + v[0] + ',' + v[1] + ')'; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var eF = ema(closes, v[0]), eS = ema(closes, v[1]);
        var dif = eF.map(function (x, i) { return x - eS[i]; });
        var M = { dif: dif, dea: ema(dif, 9) };
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(crossUp(M.dif, M.dea, i));
          sell.push(crossDn(M.dif, M.dea, i));
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'chan', zh: '波动率突破', grp: '突破',
      prm: [{ k: 'ATR周期', min: 10, max: 24, step: 2 }, { k: '倍数', min: 0.8, max: 2, step: 0.2 }],
      fmt: function (v) { return 'ATR(' + v[0] + ') × ' + v[1]; },
      calc: function (bars, v) {
        var closes = bars.map(function (b) { return b.close; });
        var A = atr(bars, v[0]), M = ema(closes, 20);
        var buy = [], sell = [];
        for (var i = 0; i < bars.length; i++) {
          buy.push(closes[i] > M[i] + A[i] * v[1]);
          sell.push(closes[i] < M[i] - A[i] * v[1] * 0.6);
        }
        return { buy: buy, sell: sell };
      }
    },
    {
      id: 'rnd', zh: '随机择时', grp: '娱乐',
      prm: [{ k: '买入概率', min: 5, max: 40, step: 5 }, { k: '持有天数', min: 3, max: 15, step: 1 }],
      fmt: function (v) { return '随机 ' + v[0] + '% · 持 ' + v[1] + ' 天'; },
      calc: function (bars, v) {
        var buy = [], sell = [], hold = 0;
        for (var i = 0; i < bars.length; i++) {
          if (hold > 0) {
            hold--;
            buy.push(false);
            sell.push(hold === 0);
          } else if (Math.random() * 100 < v[0]) {
            hold = v[1];
            buy.push(true);
            sell.push(false);
          } else {
            buy.push(false);
            sell.push(false);
          }
        }
        return { buy: buy, sell: sell };
      }
    }
  ];

  /* ============ 回测 ============ */
  function backtest(m) {
    var bars = S.bars, n = bars.length, sig = m.sig;
    var pos = false, entryPx = 0, entryI = 0, cash = 1, trades = [], marks = [];
    var peak = 1, dd = 0, eq = [];
    for (var i = 0; i < n; i++) {
      var b = bars[i];
      if (pos) {
        var slPx = entryPx * (1 - m.sl / 100), tpPx = entryPx * (1 + m.tp / 100);
        var outPx = 0, why = '';
        if (b.low <= slPx) { outPx = slPx; why = '止损'; }
        else if (b.high >= tpPx) { outPx = tpPx; why = '止盈'; }
        else if (sig.sell[i]) { outPx = b.close; why = '信号'; }
        if (outPx) {
          var pnl = (outPx - entryPx) / entryPx;
          cash *= 1 + pnl;
          trades.push({ inI: entryI, outI: i, inPx: entryPx, outPx: outPx, pnl: pnl * 100, why: why });
          marks.push({ type: 'B', i: entryI, px: entryPx });
          marks.push({ type: 'S', i: i, px: outPx });
          pos = false;
        }
      }
      if (!pos && sig.buy[i] && i < n - 1) {
        pos = true; entryPx = b.close; entryI = i;
      }
      var v = pos ? cash * (1 + (b.close - entryPx) / entryPx) : cash;
      eq.push(v);
      if (v > peak) peak = v;
      var d = (peak - v) / peak * 100;
      if (d > dd) dd = d;
    }
    if (pos) {
      var last = bars[n - 1], lp = (last.close - entryPx) / entryPx;
      cash *= 1 + lp;
      trades.push({ inI: entryI, outI: n - 1, inPx: entryPx, outPx: last.close, pnl: lp * 100, why: '收盘' });
      marks.push({ type: 'B', i: entryI, px: entryPx });
      marks.push({ type: 'S', i: n - 1, px: last.close });
      eq[n - 1] = cash;
    }
    var wins = trades.filter(function (t) { return t.pnl > 0; }).length;
    m.totRet = (cash - 1) * 100;
    m.dd = dd;
    m.trades = trades;
    m.marks = marks;
    m.eq = eq;
    m.win = trades.length ? wins / trades.length * 100 : 0;
    m.score = m.totRet * 1.4 - m.dd * 1.2 + m.win * 0.25 - Math.max(0, trades.length - 40) * 0.4;
    return m;
  }

  function pickVal(p) {
    var span = p.max - p.min;
    return +(Math.round((p.min + span * (0.08 + Math.random() * 0.84)) / p.step) * p.step).toFixed(p.step < 1 ? 1 : 0);
  }

  function makeStrategy(id, tpl) {
    tpl = tpl || TEMPLATES[Math.floor(Math.random() * TEMPLATES.length)];
    var m = { id: id, tpl: tpl, zh: tpl.zh, grp: tpl.grp };
    var tries = 0;
    do {
      m.vals = tpl.prm.map(pickVal);
      m.label = tpl.fmt(m.vals);
      m.sl = round1(1 + Math.random() * 6.5);
      m.tp = round1(3 + Math.random() * 14);
      m.sig = tpl.calc(S.bars, m.vals);
      backtest(m);
      tries++;
    } while (m.trades.length < 2 && tries < 4);
    return m;
  }

  /* 本地参数寻优：同一模板多次随机取参，保留历史表现最好的一组 */
  function bestStrategy(id, tpl, seen) {
    var cands = [], local = {}, tries = 0;
    while (tries < 16 && cands.length < 6) {
      var m = makeStrategy(id, tpl);
      tries++;
      var sig = m.tpl.id + '|' + m.vals.join(',');
      if (seen[sig] || local[sig]) continue;
      local[sig] = 1;
      cands.push(m);
    }
    if (!cands.length) return makeStrategy(id, tpl);
    cands.sort(function (a, b) { return b.score - a.score; });
    var pick = cands[Math.floor(Math.random() * Math.min(3, cands.length))];
    seen[pick.tpl.id + '|' + pick.vals.join(',')] = 1;
    return pick;
  }

  function gradeAll(list) {
    var pool = list || S.list;
    var arr = pool.slice().sort(function (a, b) { return b.score - a.score; });
    var n = arr.length;
    if (!n) return;
    var nS = Math.max(1, Math.round(n * 0.22));
    var nA = Math.max(1, Math.round(n * 0.44));
    for (var i = 0; i < n; i++) arr[i].grade = i < nS ? 'S' : i < nS + nA ? 'A' : 'B';
  }

  /* ============ 行情获取 ============ */
  function prefix(code) {
    if (/^(00|30|20)/.test(code)) return 'sz';
    if (/^(43|8|92)/.test(code)) return 'bj';
    return 'sh';
  }
  function seededRnd(seed) {
    var s = seed >>> 0 || 12345;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function genSimDaily(code) {
    var rnd = seededRnd(hashStr(code));
    var n = 800, dates = [], d = new Date();
    while (dates.length < n) {
      var w = d.getDay();
      if (w !== 0 && w !== 6) dates.push(d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()));
      d.setDate(d.getDate() - 1);
    }
    dates.reverse();
    var px = 20 + rnd() * 120, drift = 0, bars = [];
    for (var i = 0; i < n; i++) {
      drift = drift * 0.94 + (rnd() - 0.5) * 0.02;
      var o = px, c = Math.max(2, o * (1 + (rnd() - 0.5) * 0.035 + drift * 0.15));
      var hi = Math.max(o, c) * (1 + rnd() * 0.012);
      var lo = Math.min(o, c) * (1 - rnd() * 0.012);
      bars.push({
        date: dates[i], open: +o.toFixed(2), close: +c.toFixed(2),
        high: +hi.toFixed(2), low: +lo.toFixed(2),
        volume: Math.round((0.6 + rnd()) * 1e6)
      });
      px = c;
    }
    return bars;
  }
  function parseTencent(json, code) {
    var key = prefix(code) + code;
    var node = json && json.data && json.data[key];
    if (!node) return null;
    var raw = node.qfqday || node.day || [];
    var bars = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (!r || r.length < 5) continue;
      bars.push({
        date: r[0], open: +r[1], close: +r[2], high: +r[3], low: +r[4],
        volume: Math.round(parseFloat(r[5]) * 100) || 0
      });
    }
    if (!bars.length) return null;
    var name = '';
    try { name = node.qt[key][1]; } catch (e) { name = ''; }
    return { bars: bars, name: name || code };
  }
  function jsonpTencent(url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var timer = setTimeout(function () { cleanup(); reject(new Error('timeout')); }, 8000);
      function cleanup() {
        clearTimeout(timer);
        if (s.parentNode) s.parentNode.removeChild(s);
        try { delete window._qblk; } catch (e) { window._qblk = undefined; }
      }
      s.src = url + '&_var=_qblk';
      s.onload = function () {
        var d = window._qblk;
        cleanup();
        if (d) resolve(d); else reject(new Error('empty'));
      };
      s.onerror = function () { cleanup(); reject(new Error('script error')); };
      document.head.appendChild(s);
    });
  }
  function fetchDaily(code) {
    var url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' +
      prefix(code) + code + ',day,,,800,qfq';
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).catch(function () { return jsonpTencent(url); }).then(function (json) {
      var res = parseTencent(json, code);
      if (!res) throw new Error('no data');
      S.sim = false;
      return res;
    }).catch(function () {
      S.sim = true;
      return { bars: genSimDaily(code), name: code };
    });
  }

  /* ============ DeepSeek 生成 ============ */
  var AI_MODEL = 'deepseek-chat';
  var AI_CAP = 10;

  function dsKey() {
    try { return (localStorage.getItem('quant_bricks_ds_key') || '').trim(); } catch (e) { return ''; }
  }
  function marketCtx() {
    var bars = S.bars, n = bars.length, closes = bars.map(function (b) { return b.close; });
    var sum = 0, i;
    for (i = 0; i < n; i++) sum += closes[i];
    var rets = [];
    for (i = 1; i < n; i++) rets.push(closes[i] / closes[i - 1] - 1);
    var ar = 0;
    for (i = 0; i < rets.length; i++) ar += rets[i];
    ar /= rets.length;
    var vr = 0;
    for (i = 0; i < rets.length; i++) vr += Math.pow(rets[i] - ar, 2);
    return {
      n: n, avg: sum / n, hi: Math.max.apply(null, closes), lo: Math.min.apply(null, closes),
      ar: ar * 100, vol: Math.sqrt(vr / rets.length) * 100, last: closes[n - 1]
    };
  }
  function tplCatalog() {
    return TEMPLATES.map(function (t) {
      var ps = t.prm.map(function (p) { return p.k + ' ' + p.min + '-' + p.max + ' 步' + p.step; }).join('，');
      return '- ' + t.id + ' ' + t.zh + '：' + (ps || '无参数');
    }).join('\n');
  }
  function aiPrompt(n, ctx) {
    return '你是A股量化策略分析师。基于下面的行情，从给定模板库中生成 ' + n + ' 个有差异的日线交易策略。\n' +
      '标的：' + (S.name || S.code) + '（' + S.code + '），回测区间 ' + S.bars[0].date + ' ~ ' +
      S.bars[S.bars.length - 1].date + '，共 ' + ctx.n + ' 根日线。\n' +
      '行情特征：均价 ' + ctx.avg.toFixed(2) + '，区间 [' + ctx.lo.toFixed(2) + ',' + ctx.hi.toFixed(2) +
      ']，日均波动 ' + ctx.vol.toFixed(2) + '%，日均收益 ' + ctx.ar.toFixed(3) + '%，最新收盘 ' + ctx.last.toFixed(2) + '。\n\n' +
      '只能使用以下模板（tpl 必须是这些 id，vals 顺序与范围必须严格遵守）：\n' + tplCatalog() + '\n\n' +
      '要求：\n' +
      '1. 目标是做出历史上尽可能强的策略：优先高收益、回撤可控、胜率不低；\n' +
      '2. 风格尽量分散（趋势/反转/突破/动量/量价/摆动都要覆盖），参数不要扎堆重复；\n' +
      '3. sl 为止损百分比，1~8；tp 为止盈百分比，3~20；交易次数尽量控制在 6~40 次；\n' +
      '4. name 为 10 字内中文策略名，why 为 40 字内一句话理由（结合上面的行情特征）；\n' +
      '5. 只返回纯 JSON 数组，不要 markdown，不要注释，长度必须为 ' + n + '，每项格式：\n' +
      '{"tpl":"ma","vals":[5,20],"sl":3,"tp":9,"name":"短均线跟随","why":"震荡市里快线先动"}';
  }
  function aiGenerate(n, ctx) {
    var key = dsKey();
    if (!key) return Promise.reject(new Error('未填写 DeepSeek API Key'));
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 60000);
    return fetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [{ role: 'user', content: aiPrompt(n, ctx) }],
        temperature: 0.9,
        max_tokens: 4096
      }),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) {
        return r.text().then(function (t) {
          throw new Error('HTTP ' + r.status + ' ' + String(t).slice(0, 90));
        });
      }
      return r.json();
    }).then(function (d) {
      var txt = (((d.choices || [])[0] || {}).message || {}).content || '';
      var s = txt.replace(/```json/gi, '').replace(/```/g, '');
      var a = s.indexOf('['), b = s.lastIndexOf(']');
      if (a < 0 || b <= a) throw new Error('返回内容不是 JSON 数组');
      var arr = JSON.parse(s.slice(a, b + 1));
      if (!Array.isArray(arr) || !arr.length) throw new Error('返回数组为空');
      return arr;
    });
  }
  /* 大批量生成：按 AI_CAP 分批并行请求，单批失败不影响其它批次 */
  function aiGenerateMany(total, ctx) {
    var jobs = [], left = total;
    while (left > 0) {
      var k = Math.min(AI_CAP, left);
      jobs.push(aiGenerate(k, ctx).then(function (arr) { return arr; })
        .catch(function (e) { return { __err: e }; }));
      left -= k;
    }
    return Promise.all(jobs).then(function (rs) {
      var list = [], raw = 0, err = null;
      rs.forEach(function (r) {
        if (Array.isArray(r)) { list = list.concat(r); raw += r.length; }
        else if (!err) err = r.__err;
      });
      if (!list.length) throw err || new Error('DeepSeek 无返回');
      return { list: list, raw: raw };
    });
  }
  function aiToStrategy(o, id) {
    if (!o || typeof o !== 'object') return null;
    var tpl = null, i;
    for (i = 0; i < TEMPLATES.length; i++) if (TEMPLATES[i].id === o.tpl) tpl = TEMPLATES[i];
    if (!tpl) return null;
    var vals = [];
    for (i = 0; i < tpl.prm.length; i++) {
      var p = tpl.prm[i];
      var raw = o.vals && o.vals.length ? parseFloat(o.vals[i]) : NaN;
      var v = isFinite(raw) ? raw : pickVal(p);
      v = clamp(v, p.min, p.max);
      v = +(Math.round(v / p.step) * p.step).toFixed(p.step < 1 ? 1 : 0);
      vals.push(v);
    }
    var sl = parseFloat(o.sl), tp = parseFloat(o.tp);
    var m = {
      id: id, tpl: tpl, zh: tpl.zh, grp: tpl.grp, vals: vals, label: tpl.fmt(vals),
      sl: round1(clamp(isFinite(sl) ? sl : 3, 0.5, 20)),
      tp: round1(clamp(isFinite(tp) ? tp : 9, 1, 60)),
      src: 'ai',
      aiName: String(o.name || '').replace(/\s+/g, '').slice(0, 14),
      why: String(o.why || '').replace(/\s+/g, '').slice(0, 48)
    };
    m.sig = tpl.calc(S.bars, vals);
    backtest(m);
    return m;
  }

  /* ============ UI 小工具 ============ */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }
  function pushLog(kind, tag, text) {
    var box = $('logs');
    var line = document.createElement('div');
    line.className = 'lg ' + (kind || '');
    line.innerHTML = '<i>' + clock() + '</i>' + (tag ? '<b>[' + esc(tag) + ']</b> ' : '') + esc(text);
    box.appendChild(line);
    while (box.children.length > 80) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  function setStatus(t) { $('status').textContent = t; }

  /* 日志实时流：演示推进时不断吐出持仓 / 信号 / 行情快照 */
  var logSeq = 0;
  function streamLog(i) {
    var now = Date.now();
    if (now - (S._lgAt || 0) < 320) return;
    S._lgAt = now;
    var b = S.bars[i];
    var pool = S.list.length ? S.list : S.pool;
    if (!b || !pool.length) return;
    var m = pool[(logSeq++) % pool.length];
    var j, markB = null, markS = null;
    if (m.marks) {
      for (j = 0; j < m.marks.length; j++) {
        if (m.marks[j].i !== i) continue;
        if (m.marks[j].type === 'B') markB = m.marks[j]; else markS = m.marks[j];
      }
    }
    if (markB) {
      pushLog('hot', '买入', '#' + m.id + ' ' + (m.aiName || m.zh) + ' 进场 @ ' + b.close.toFixed(2) + ' · ' + b.date);
      return;
    }
    if (markS) {
      pushLog('dn', '卖出', '#' + m.id + ' ' + (m.aiName || m.zh) + ' 离场 @ ' + b.close.toFixed(2) + ' · ' + b.date);
      return;
    }
    for (j = 0; j < m.trades.length; j++) {
      var tr = m.trades[j];
      if (i > tr.inI && i < tr.outI) {
        var fl = (b.close / tr.inPx - 1) * 100;
        pushLog(fl >= 0 ? 'up' : 'dn', '持仓', '#' + m.id + ' ' + (m.aiName || m.zh) +
          ' 浮盈 ' + pct(fl) + ' · ' + b.date);
        return;
      }
    }
    var prev = i > 0 ? S.bars[i - 1].close : b.open;
    var chg = (b.close / prev - 1) * 100;
    var lead = leaderStrategy();
    pushLog('', '行情', b.date + ' 收 ' + b.close.toFixed(2) + ' ' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%' +
      (lead ? ' · 领跑 #' + lead.id + ' ' + pct(curRet(lead)) : ''));
  }

  /* ============ 俄罗斯方块渲染 ============ */
  var PIECES = [
    { m: [[1, 1, 1, 1]], h: 186 },              /* I 青 */
    { m: [[1, 1], [1, 1]], h: 48 },             /* O 黄 */
    { m: [[0, 1, 0], [1, 1, 1]], h: 274 },      /* T 紫 */
    { m: [[0, 1, 1], [1, 1, 0]], h: 138 },      /* S 绿 */
    { m: [[1, 1, 0], [0, 1, 1]], h: 356 },      /* Z 红 */
    { m: [[1, 0, 0], [1, 1, 1]], h: 214 },      /* J 蓝 */
    { m: [[0, 0, 1], [1, 1, 1]], h: 28 }        /* L 橙 */
  ];
  function rotShape(m, turns) {
    var s = m, t, r, c, out;
    turns = ((turns % 4) + 4) % 4;
    for (t = 0; t < turns; t++) {
      out = [];
      for (r = 0; r < s[0].length; r++) {
        out.push([]);
        for (c = s.length - 1; c >= 0; c--) out[r].push(s[c][r]);
      }
      s = out;
    }
    return s;
  }
  function canPlace(board, s, px, py) {
    for (var r = 0; r < s.length; r++) {
      for (var c = 0; c < s[r].length; c++) {
        if (!s[r][c]) continue;
        var x = px + c, y = py + r;
        if (x < 0 || x >= COLS || y >= ROWS) return false;
        if (y >= 0 && board[y * COLS + x]) return false;
      }
    }
    return true;
  }
  function boardHeight(w) {
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) if (w.board[r * COLS + c]) return ROWS - r;
    }
    return 0;
  }
  function evalBoard(board) {
    var holes = 0, bump = 0, heights = [], c, r, h, seen;
    for (c = 0; c < COLS; c++) {
      h = 0; seen = false;
      for (r = 0; r < ROWS; r++) {
        if (board[r * COLS + c]) {
          if (!seen) { seen = true; h = ROWS - r; }
        } else if (seen) holes++;
      }
      heights.push(h);
    }
    for (c = 0; c < COLS - 1; c++) bump += Math.abs(heights[c] - heights[c + 1]);
    var mx = 0;
    for (c = 0; c < COLS; c++) if (heights[c] > mx) mx = heights[c];
    return -holes * 12 - bump * 1.6 - mx * 0.8;
  }
  function dropPiece(w) {
    var p = PIECES[Math.floor(w.rng() * PIECES.length)];
    var best = null, rot, px, py, s, pw, tmp, sc;
    for (rot = 0; rot < 4; rot++) {
      s = rotShape(p.m, rot);
      pw = s[0].length;
      if (pw > COLS) continue;
      for (px = 0; px <= COLS - pw; px++) {
        py = -s.length;
        if (!canPlace(w.board, s, px, py)) continue;
        while (canPlace(w.board, s, px, py + 1)) py++;
        if (py < 0) continue;
        tmp = new Uint8Array(w.board);
        for (var r = 0; r < s.length; r++) {
          for (var c = 0; c < s[r].length; c++) {
            if (s[r][c]) tmp[(py + r) * COLS + px + c] = 1;
          }
        }
        sc = evalBoard(tmp);
        if (!best || sc > best.sc) best = { s: s, px: px, py: py, sc: sc };
      }
    }
    if (!best) return null;
    var cells = [], idx;
    for (var rr = 0; rr < best.s.length; rr++) {
      for (var cc = 0; cc < best.s[rr].length; cc++) {
        if (!best.s[rr][cc]) continue;
        idx = (best.py + rr) * COLS + best.px + cc;
        w.board[idx] = p.h;
        cells.push(idx);
      }
    }
    return { hue: p.h, cells: cells };
  }
  function renderBoard(w) {
    for (var k = 0; k < w.cells.length; k++) {
      var cell = w.cells[k], v = w.board[k];
      if (v) {
        cell.className = 'cell on';
        cell.style.setProperty('--h', v);
      } else {
        cell.className = 'cell';
        cell.style.removeProperty('--h');
      }
      cell.style.removeProperty('--d');
    }
  }
  function resetWell(w) {
    w.board = new Uint8Array(ROWS * COLS);
    w.rng = seededRnd(hashStr('p' + w.m.id));
    w.h = 0;
    renderBoard(w);
  }
  function growWell(w, target, animate) {
    var added = [], guard = 0, p;
    while (boardHeight(w) < target && guard++ < 90) {
      p = dropPiece(w);
      if (!p) break;
      added.push(p);
    }
    if (!added.length) return;
    if (!animate) { renderBoard(w); return; }
    var flat = [];
    added.forEach(function (pc, i) {
      pc.cells.forEach(function (idx) {
        flat.push({ idx: idx, hue: pc.hue, d: Math.min(i, 8) * 0.055 });
      });
    });
    flat.forEach(function (x) {
      var el = w.cells[x.idx];
      el.style.setProperty('--h', x.hue);
      el.style.setProperty('--d', x.d.toFixed(3) + 's');
      el.className = 'cell on drop';
      setTimeout(function () {
        if (el.className.indexOf('drop') < 0) return;
        el.className = w.board[x.idx] ? 'cell on' : 'cell';
      }, 430 + x.d * 1000);
    });
  }
  function shrinkWell(w, target, animate) {
    var k = boardHeight(w) - Math.max(0, target);
    if (k <= 0) return;
    k = Math.min(k, ROWS);
    var doomed = [], nb = new Uint8Array(ROWS * COLS), r, c, idx;
    for (r = ROWS - k; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        idx = r * COLS + c;
        if (w.board[idx]) doomed.push(idx);
      }
    }
    for (r = k; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) nb[r * COLS + c] = w.board[(r - k) * COLS + c];
    }
    w.board = nb;
    if (!animate) { renderBoard(w); return; }
    doomed.forEach(function (i, n) {
      var el = w.cells[i];
      el.className = 'cell on boom';
      el.style.setProperty('--d', ((n % COLS) * 0.012).toFixed(3) + 's');
    });
    w.el.classList.remove('clear');
    void w.el.offsetWidth;
    w.el.classList.add('clear');
    var tok = ++w.tok;
    setTimeout(function () { if (w.tok === tok) renderBoard(w); }, 230);
  }
  function renderArena() {
    var arena = $('arena');
    var n = S.list.length;
    arena.innerHTML = '';
    arena.className = 'arena' + (n <= 3 ? ' n3' : n > 6 ? ' n9' : '');
    S.ws = [];
    S.roAt = 0;
    S.list.forEach(function (m, i) {
      var el = document.createElement('div');
      el.className = 'well';
      el.dataset.i = i;
      el.innerHTML =
        '<div class="well-hd">' +
          '<span class="rk">' + (i + 1) + '</span>' +
          '<b class="nm">' + esc(m.aiName || m.zh) + '</b>' +
          '<span style="flex:none;font-size:8px;color:' +
            (m.grade === 'S' ? '#ffd76a' : m.grade === 'A' ? '#00e5ff' : '#8a5bff') + '">' + m.grade + '</span>' +
          '<em class="rt">+0.0%</em>' +
        '</div>' +
        '<div class="well-bd"><div class="grid"></div><div class="well-ret">+0.0%</div></div>' +
        '<div class="well-ft"><span>' + esc(m.label) + '</span><em>' +
          (m.src === 'ai' ? 'AI' : m.src === 'manual' ? 'HAND' : 'LOCAL') + '</em></div>';
      var grid = el.querySelector('.grid');
      grid.style.gridTemplateColumns = 'repeat(' + COLS + ',minmax(0,1fr))';
      grid.style.gridTemplateRows = 'repeat(' + ROWS + ',minmax(0,1fr))';
      var cells = [];
      for (var k = 0; k < ROWS * COLS; k++) {
        var cell = document.createElement('i');
        cell.className = 'cell';
        grid.appendChild(cell);
        cells.push(cell);
      }
      el.addEventListener('click', function () { openDetail(i); });
      var w = { m: m, el: el, cells: cells, h: 0, peak: 0, tok: 0 };
      w.board = new Uint8Array(ROWS * COLS);
      w.rng = seededRnd(hashStr('p' + m.id));
      S.ws.push(w);
      arena.appendChild(el);
    });
  }

  function computeStep() {
    var peaks = S.list.map(function (m) {
      var p = 0;
      for (var i = 0; i < m.eq.length; i++) {
        var v = (m.eq[i] - 1) * 100;
        if (v > p) p = v;
      }
      return p;
    });
    peaks.sort(function (a, b) { return a - b; });
    var mx = Math.max(6, peaks[Math.floor((peaks.length - 1) * 0.75)] || 0);
    S.step = Math.max(0.5, Math.round(mx / (ROWS - 3) * 10) / 10);
  }

  function setHeight(w, target, instant) {
    target = clamp(Math.round(target), 0, ROWS - 1);
    if (instant) {
      resetWell(w);
      growWell(w, target, false);
      w.h = target;
      return;
    }
    if (target > w.h) growWell(w, target, true);
    else if (target < w.h) shrinkWell(w, target, true);
    w.h = target;
  }

  function curRet(m) { return (m.eq[Math.min(S.cursor, m.eq.length - 1)] - 1) * 100; }

  /* 按当前收益排名重排井位（FLIP 平滑位移动画） */
  function reorderWells(byScore) {
    if (S.ws.length < 2) return;
    var order = S.ws.slice().sort(byScore
      ? function (a, b) { return b.m.score - a.m.score; }
      : function (a, b) { return curRet(b.m) - curRet(a.m); });
    var moved = false, k;
    for (k = 0; k < order.length; k++) if (order[k] !== S.ws[k]) { moved = true; break; }
    if (!moved) return;
    var now = Date.now();
    var animate = now - (S.roAt || 0) > 420;
    S.roAt = now;
    var rects = animate ? new Map() : null;
    if (animate) S.ws.forEach(function (w) { rects.set(w.el, w.el.getBoundingClientRect()); });
    else S.ws.forEach(function (w) {
      w.el.style.transition = 'none';
      w.el.style.transform = '';
      w.el.style.zIndex = '';
    });
    S.ws = order;
    var arena = $('arena');
    S.ws.forEach(function (w) { arena.appendChild(w.el); });
    S.ws.forEach(function (w, idx) {
      var rk = w.el.querySelector('.rk');
      if (rk) rk.textContent = idx + 1;
      if (!animate) return;
      var a = rects.get(w.el);
      if (!a) return;
      var b = w.el.getBoundingClientRect();
      var dx = a.left - b.left, dy = a.top - b.top;
      if (!dx && !dy) return;
      w.el.style.transition = 'none';
      w.el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      w.el.style.zIndex = '4';
      requestAnimationFrame(function () {
        w.el.style.transition = 'transform .42s cubic-bezier(.2,.8,.25,1)';
        w.el.style.transform = '';
        setTimeout(function () {
          w.el.style.transition = '';
          w.el.style.zIndex = '';
        }, 460);
      });
    });
  }

  function applyAt(i, animate) {
    if (!S.list.length) return;
    i = clamp(i, 0, S.bars.length - 1);
    S.cursor = i;
    var bigDrop = null, bigRise = null;
    S.ws.forEach(function (w) {
      var ret = (w.m.eq[i] - 1) * 100;
      var target = clamp(Math.round(Math.max(0, ret) / S.step), 0, ROWS);
      var prev = w.h;
      setHeight(w, target, !animate);
      var rt = w.el.querySelector('.rt');
      rt.textContent = pct(ret);
      rt.style.color = ret >= 0 ? '#ff6b84' : '#1fd6a2';
      var big = w.el.querySelector('.well-ret');
      big.textContent = pct(ret);
      big.style.color = ret >= 0 ? 'rgba(255,107,132,.9)' : 'rgba(31,214,162,.85)';
      big.style.opacity = Math.max(0.12, 0.68 - boardHeight(w) * 0.045).toFixed(2);
      if (animate && target < prev && prev - target > 0) {
        if (!bigDrop || prev - target > bigDrop.n) bigDrop = { w: w, ret: ret, n: prev - target };
      } else if (animate && target > prev && target % 5 === 0 && target > 0) {
        if (!bigRise) bigRise = { w: w, ret: ret, n: target };
      }
      if (ret > w.peak) w.peak = ret;
    });
    if (animate) {
      var evNow = Date.now();
      if (evNow - (S._evAt || 0) > 700) {
        S._evAt = evNow;
        if (bigDrop) {
          pushLog('dn', '回撤', '#' + bigDrop.w.m.id + ' ' + (bigDrop.w.m.aiName || bigDrop.w.m.zh) +
            ' ' + pct(bigDrop.ret) + ' · 消去 ' + bigDrop.n + ' 行');
        } else if (bigRise) {
          pushLog('up', '堆叠', '#' + bigRise.w.m.id + ' ' + (bigRise.w.m.aiName || bigRise.w.m.zh) +
            ' ' + pct(bigRise.ret) + ' · 堆到 ' + bigRise.n + ' 行');
        }
      }
    }
    var base = S.dtI > 0 ? S.dtI : 0;
    var den = Math.max(1, S.bars.length - 1 - base);
    var pc = clamp((i - base) / den * 100, 0, 100);
    $('prog').value = pc;
    $('progTxt').textContent = Math.round(pc) + '%';
    setStatus((S.playing ? '演示中 ' : '已暂停 ') + (i + 1) + '/' + S.bars.length + ' · ' + S.bars[i].date);
    if (i % 3 === 0 || i === S.bars.length - 1) updateRanks(false);
    reorderWells();
    updateChart(i);
    if (animate) streamLog(i);
  }

  /* ============ K 线（跟随游标滚动） ============ */
  function klineSpan() {
    var w = (S.chart && S.chart.getWidth()) || 900;
    return w < 520 ? 56 : w < 760 ? 76 : 96;
  }
  function baseOption() {
    var dates = S.bars.map(function (b) { return b.date; });
    var kd = S.bars.map(function (b) { return [b.open, b.close, b.low, b.high]; });
    var span = Math.min(klineSpan(), S.bars.length - 1);
    return {
      animation: true,
      animationDuration: 0,
      animationDurationUpdate: 60,
      animationEasingUpdate: 'linear',
      backgroundColor: 'transparent',
      grid: { left: 4, right: 54, top: 10, bottom: 18 },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', lineStyle: { color: 'rgba(0,229,255,.28)', type: 'dashed' } },
        backgroundColor: 'rgba(6,12,24,.96)', borderColor: 'rgba(0,229,255,.3)',
        textStyle: { color: '#93a8c9', fontSize: 10 },
        formatter: function (ps) {
          var p = (ps || []).filter(function (x) { return x.seriesType === 'candlestick'; })[0];
          if (!p) return '';
          var b = S.bars[p.dataIndex];
          if (!b) return '';
          var prev = p.dataIndex > 0 ? S.bars[p.dataIndex - 1].close : b.open;
          var chg = (b.close / prev - 1) * 100;
          return '<b>' + b.date + '</b><br/>开 ' + b.open.toFixed(2) + '　高 ' + b.high.toFixed(2) +
            '<br/>低 ' + b.low.toFixed(2) + '　收 <b style="color:' + (chg >= 0 ? '#ff3b5c' : '#1fd6a2') + '">' +
            b.close.toFixed(2) + '</b><br/>涨跌 ' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
        }
      },
      xAxis: {
        type: 'category', data: dates, boundaryGap: true,
        axisLine: { lineStyle: { color: 'rgba(0,229,255,.15)' } },
        axisTick: { show: false },
        axisLabel: { color: '#5a6c96', fontSize: 8, hideOverlap: true, interval: 'auto' }
      },
      yAxis: {
        scale: true, position: 'right',
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: '#5a6c96', fontSize: 8 },
        splitLine: { lineStyle: { color: 'rgba(255,255,255,.05)' } }
      },
      dataZoom: [{
        type: 'inside', startValue: 0, endValue: span,
        zoomOnMouseWheel: false, moveOnMouseWheel: false, moveOnMouseMove: false
      }],
      series: [{
        name: '日线', type: 'candlestick', data: kd, barMaxWidth: 9,
        itemStyle: {
          color: '#ff3b5c', color0: '#1fd6a2',
          borderColor: '#ff3b5c', borderColor0: '#1fd6a2'
        },
        markPoint: {
          symbol: 'pin', symbolSize: 20, animation: false,
          label: { color: '#04101c', fontSize: 8, fontWeight: 'bold' },
          data: []
        },
        markLine: {
          symbol: 'none', silent: true, animation: false,
          lineStyle: { color: 'rgba(0,229,255,.32)', type: 'dashed', width: 1 },
          label: { show: false }, data: []
        }
      }]
    };
  }
  function ensureChart() {
    if (S.chart) return;
    S.chart = echarts.init($('kline'), null, { renderer: 'canvas' });
    S.chart.setOption(baseOption(), true);
    updateChart(Math.min(klineSpan() - 1, S.bars.length - 1));
  }
  function leaderStrategy() {
    var best = null, br = -Infinity;
    for (var i = 0; i < S.list.length; i++) {
      var r = curRet(S.list[i]);
      if (r > br) { br = r; best = S.list[i]; }
    }
    return best;
  }
  function marksData(cur, lo) {
    var out = [];
    var m = S.list[S.sel] || leaderStrategy();
    if (m && m.marks) {
      for (var i = 0; i < m.marks.length; i++) {
        var p = m.marks[i];
        if (p.i < lo || p.i > cur) continue;
        out.push({
          coord: [S.bars[p.i].date, +p.px.toFixed(2)], value: p.type,
          symbol: 'pin', symbolSize: 20,
          itemStyle: { color: p.type === 'B' ? '#ffd76a' : '#00e5ff' },
          label: { color: '#04101c', fontSize: 8, fontWeight: 'bold' }
        });
        if (out.length >= 40) break;
      }
    }
    var b = S.bars[cur];
    if (b) out.push({
      name: '现价', coord: [b.date, b.close], value: b.close.toFixed(2),
      symbol: 'circle', symbolSize: 6,
      itemStyle: { color: '#00e5ff', borderColor: '#04101a', borderWidth: 1, shadowBlur: 8, shadowColor: '#00e5ff' },
      label: {
        show: true, position: 'top', distance: 3, color: '#00e5ff', fontSize: 8,
        backgroundColor: 'rgba(4,9,20,.72)', padding: [1, 3], borderRadius: 3
      }
    });
    return out;
  }
  function updateChart(i) {
    if (!S.chart || !S.bars.length) return;
    var cur = clamp(i, 0, S.bars.length - 1);
    var now = Date.now();
    if (S.playing && now - (S._chAt || 0) < 30) return;
    S._chAt = now;
    var n = S.bars.length;
    var span = Math.min(klineSpan(), n);
    var lo = Math.max(0, cur - span + 1);
    var b = S.bars[cur];
    var prev = cur > 0 ? S.bars[cur - 1].close : b.open;
    var chg = (b.close / prev - 1) * 100;
    S.chart.setOption({
      animationDurationUpdate: S.playing ? Math.max(40, Math.round(66 / S.speed * 0.9)) : 0,
      dataZoom: [{ startValue: lo, endValue: cur }],
      series: [{
        markLine: { data: [{ yAxis: b.close }] },
        markPoint: { data: marksData(cur, lo) }
      }]
    });
    $('quoteTxt').innerHTML = b.date + '　开 ' + b.open.toFixed(2) + '　高 ' + b.high.toFixed(2) +
      '　低 ' + b.low.toFixed(2) + '　收 <b class="' + (chg >= 0 ? 'up' : 'dn') + '">' + b.close.toFixed(2) + '</b> ' +
      (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
    var fm = S.list[S.sel] || leaderStrategy();
    $('klineTag').textContent = fm
      ? '#' + fm.id + ' ' + (fm.aiName || fm.zh) + ' · 买卖点'
      : '行情滚动';
  }
  function showMarks(i) {
    if (!S.chart || !S.list[i]) return;
    S.sel = i;
    var m = S.list[i];
    S.ws.forEach(function (w) { w.el.classList.toggle('sel', w.m === m); });
    var rows = document.querySelectorAll('.rk-row');
    for (var j = 0; j < rows.length; j++) rows[j].classList.toggle('on', +rows[j].dataset.i === i);
    $('klineTag').textContent = '#' + m.id + ' ' + (m.aiName || m.zh) + ' · 买卖点';
    updateChart(S.cursor);
  }

  /* ============ 详情弹窗内迷你 K 线 ============ */
  var dtChart = null;
  function renderDtKline(m) {
    var box = $('dtKlineBox');
    if (!box || !window.echarts) return;
    if (!dtChart) dtChart = echarts.init(box, null, { renderer: 'canvas' });
    var n = S.bars.length, from = Math.max(0, n - 140);
    var dates = [], kd = [];
    for (var i = from; i < n; i++) {
      dates.push(S.bars[i].date);
      kd.push([S.bars[i].open, S.bars[i].close, S.bars[i].low, S.bars[i].high]);
    }
    var pts = m.marks.filter(function (p) { return p.i >= from; }).slice(0, 90).map(function (p) {
      return {
        coord: [S.bars[p.i].date, +p.px.toFixed(2)],
        value: p.type,
        itemStyle: { color: p.type === 'B' ? '#ffd76a' : '#00e5ff' }
      };
    });
    dtChart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      grid: { left: 4, right: 40, top: 6, bottom: 14 },
      xAxis: {
        type: 'category', data: dates, boundaryGap: true,
        axisLine: { lineStyle: { color: 'rgba(0,229,255,.15)' } },
        axisTick: { show: false },
        axisLabel: { color: '#5a6c96', fontSize: 7, hideOverlap: true, interval: Math.max(1, Math.floor(dates.length / 3)) }
      },
      yAxis: {
        scale: true, position: 'right',
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: '#5a6c96', fontSize: 7 },
        splitLine: { lineStyle: { color: 'rgba(255,255,255,.05)' } }
      },
      series: [{
        type: 'candlestick', data: kd, barMaxWidth: 5,
        itemStyle: {
          color: '#ff3b5c', color0: '#1fd6a2',
          borderColor: '#ff3b5c', borderColor0: '#1fd6a2'
        },
        markPoint: {
          symbol: 'pin', symbolSize: 22,
          label: { color: '#04101c', fontSize: 7, fontWeight: 'bold' },
          data: pts
        }
      }]
    }, true);
    setTimeout(function () { if (dtChart) dtChart.resize(); }, 30);
  }

  /* ============ 排行 / 最佳 ============ */
  function updateRanks(byScore) {
    if (!S.list.length) return;
    var arr = S.list.map(function (m, i) { return { i: i, m: m }; });
    arr.sort(function (a, b) {
      return byScore ? b.m.score - a.m.score : curRet(b.m) - curRet(a.m);
    });
    $('ranks').innerHTML = arr.map(function (x, k) {
      var r = curRet(x.m);
      var gc = x.m.grade === 'S' ? '#ffd76a' : x.m.grade === 'A' ? '#00e5ff' : '#8a5bff';
      return '<div class="rk-row' + (x.i === S.sel ? ' on' : '') + '" data-i="' + x.i + '">' +
        '<i>' + (k + 1) + '</i>' +
        '<span><em style="font-style:normal;color:' + gc + '">' + x.m.grade + '</em> #' + x.m.id + ' ' +
        esc(x.m.aiName || x.m.zh) + '</span>' +
        '<b style="color:' + (r >= 0 ? '#ff3b5c' : '#1fd6a2') + '">' + pct(r) + '</b></div>';
    }).join('');
    var best = arr[0], br = curRet(best.m);
    $('bestBox').innerHTML =
      '<div class="b1"><b>#' + best.m.id + ' ' + esc(best.m.aiName || best.m.zh) + '</b>' +
      '<span>' + best.m.grade + ' 级 · ' + esc(best.m.label) + ' · 回撤 -' + best.m.dd.toFixed(1) + '%</span></div>' +
      '<div class="b2" style="color:' + (br >= 0 ? '#ff3b5c' : '#1fd6a2') + '">' + pct(br) + '</div>';
    S.ws.forEach(function (w) { w.el.classList.toggle('lead', w.m === best.m); });
  }

  /* ============ 详情 ============ */
  function openDetail(i) {
    var m = S.list[i];
    if (!m) return;
    $('dtTitle').textContent = '#' + m.id + ' ' + (m.aiName || m.zh);
    $('dtSub').textContent = m.grade + ' 级 · ' + m.label + ' · 止损 ' + m.sl + '% / 止盈 ' + m.tp +
      '% · ' + (m.src === 'ai' ? 'DeepSeek 生成' : m.src === 'manual' ? '手工调参' : '本地模板');
    var wins = m.trades.filter(function (t) { return t.pnl > 0; }).length;
    $('dtMetrics').innerHTML =
      '<div><span>累计收益</span><b style="color:' + (m.totRet >= 0 ? '#ff3b5c' : '#1fd6a2') + '">' + pct(m.totRet) + '</b></div>' +
      '<div><span>最大回撤</span><b style="color:#ffd76a">-' + m.dd.toFixed(1) + '%</b></div>' +
      '<div><span>胜率</span><b>' + m.win.toFixed(0) + '%</b></div>' +
      '<div><span>交易次数</span><b>' + m.trades.length + '</b></div>' +
      '<div><span>盈利笔数</span><b>' + wins + '</b></div>' +
      '<div><span>评分</span><b>' + Math.round(m.score) + '</b></div>';
    $('dtWhy').textContent = m.why ? 'AI 逻辑：' + m.why : '';
    var list = m.trades.slice(-10).reverse();
    $('dtTrades').innerHTML = list.length ?
      '<table><thead><tr><th>买入</th><th>卖出</th><th>收益</th><th>原因</th></tr></thead><tbody>' +
      list.map(function (t) {
        return '<tr><td>' + S.bars[t.inI].date + '</td><td>' + S.bars[t.outI].date + '</td>' +
          '<td class="' + (t.pnl >= 0 ? 'up' : 'dn') + '">' + pct(t.pnl) + '</td><td>' + esc(t.why) + '</td></tr>';
      }).join('') + '</tbody></table>' : '<div style="padding:10px;color:#5a6c96;font-size:10px">无交易</div>';
    $('mask').classList.add('show');
    renderDtKline(m);
    showMarks(i);
  }
  function closeDetail() { $('mask').classList.remove('show'); }

  /* ============ 演示控制 ============ */
  function pauseDemo() {
    S.playing = false;
    clearTimeout(S.timer);
    $('playBtn').textContent = '▶ 开始演示';
    $('playBtn').classList.remove('on');
    if (S.bars.length) setStatus('已暂停 ' + (S.cursor + 1) + '/' + S.bars.length + ' · ' + S.bars[S.cursor].date);
  }
  function startDemo() {
    if (!S.list.length) { toast('先点「AI 生成」'); return; }
    if (S.playing) return;
    if (S.cursor >= S.bars.length - 1) applyAt(S.dtI > 0 ? S.dtI : 0, false);
    S.playing = true;
    $('playBtn').textContent = '⏸ 暂停';
    $('playBtn').classList.add('on');
    var token = ++S.playToken;
    function tick() {
      if (!S.playing || token !== S.playToken) return;
      var next = S.cursor + 1;
      if (next >= S.bars.length) { finishDemo(token); return; }
      applyAt(next, true);
      S.timer = setTimeout(tick, Math.max(16, 66 / S.speed));
    }
    tick();
  }
  function finishDemo(token) {
    S.playing = false;
    $('playBtn').textContent = '▶ 开始演示';
    $('playBtn').classList.remove('on');
    reorderWells(true);
    updateRanks(true);
    var best = S.list.slice().sort(function (a, b) { return b.score - a.score; })[0];
    var bi = S.list.indexOf(best);
    showMarks(bi);
    pushLog('hot', '冲线', '本场最佳 #' + best.id + ' ' + (best.aiName || best.zh) +
      ' · ' + pct(best.totRet) + ' · 回撤 -' + best.dd.toFixed(1) + '% · 胜率 ' + best.win.toFixed(0) + '%');
    toast('本场最佳：#' + best.id + ' ' + (best.aiName || best.zh) + ' ' + pct(best.totRet));
    if ($('loopChk').checked) {
      setTimeout(function () {
        if (!S.playing && token === S.playToken) {
          applyAt(S.dtI > 0 ? S.dtI : 0, false);
          startDemo();
        }
      }, 2800);
    }
  }
  function resetDemo() {
    pauseDemo();
    S.playToken++;
    applyAt(S.dtI > 0 ? S.dtI : 0, false);
    pushLog('warn', '重置', '回到起点，重新演示');
  }

  /* ============ 生成 ============ */
  function afterGen(items, genN, aiUsed, showN) {
    genN = genN || items.length;
    showN = Math.max(1, Math.min(9, showN || 6));
    gradeAll(items);
    items.sort(function (a, b) { return b.score - a.score; });
    S.pool = items.slice();
    S.list = items.slice(0, Math.min(showN, items.length));
    S.busy = false;
    S.sel = -1;
    $('genBtn').disabled = false;
    $('playBtn').disabled = false;
    computeStep();
    renderArena();
    updateRanks(false);
    S.dtI = Math.min(klineSpan() - 1, S.bars.length - 1);
    applyAt(S.dtI, false);
    $('bestTag').textContent = (aiUsed > 0 ? 'AI ' + aiUsed + ' 条' : '本地生成') + ' · ' + genN + ' 选 ' + S.list.length;
    $('klineTag').textContent = S.name + ' · ' + S.bars.length + ' 根' + (S.sim ? ' · 模拟' : '');
    setStatus('已生成 ' + genN + ' 个 · 展示前 ' + S.list.length + ' 名 · 演示准备中');
    pushLog('hot', '开局', genN + ' 个策略回测完赛 · 前 ' + S.list.length + ' 名上榜');
    setTimeout(function () { startDemo(); }, 520);
  }
  /* 只切换展示数量时，直接从已生成的池子里取前 N 名 */
  function redisplay() {
    if (!S.pool || !S.pool.length) return;
    var showN = parseInt($('cntSel').value, 10) || 6;
    if (showN === S.list.length) return;
    pauseDemo();
    S.playToken++;
    clearTimeout(S.timer);
    S.list = S.pool.slice(0, Math.min(showN, S.pool.length));
    S.sel = -1;
    computeStep();
    renderArena();
    updateRanks(false);
    S.dtI = Math.min(klineSpan() - 1, S.bars.length - 1);
    applyAt(S.dtI, false);
    setStatus('展示前 ' + S.list.length + ' 名 · 演示准备中');
    pushLog('', '展示', '切换为前 ' + S.list.length + ' 名');
    setTimeout(function () { startDemo(); }, 320);
  }
  function genLabel() {
    var n = parseInt($('genCnt').value, 10) || 30;
    $('genBtn').textContent = '⚡ AI 生成 ' + n + ' · 展示 ' + $('cntSel').value;
  }
  function generate() {
    if (S.busy) return;
    if (!S.bars.length) { toast('行情还没载入好'); return; }
    S.busy = true;
    pauseDemo();
    S.playToken++;
    clearTimeout(S.timer);
    var genN = clamp(parseInt($('genCnt').value, 10) || 30, 6, 60);
    var showN = parseInt($('cntSel').value, 10) || 6;
    $('genCnt').value = genN;
    var seed = ++S.genToken;
    $('genBtn').disabled = true;
    $('playBtn').disabled = true;
    setStatus('DeepSeek 生成 ' + genN + ' 个中…');
    pushLog('ai', '生成', '请求 DeepSeek 生成 ' + genN + ' 个策略 · ' + S.code);
    aiGenerateMany(genN, marketCtx()).then(function (res) {
      if (S.genToken !== seed) return;
      var items = [], seen = {};
      for (var i = 0; i < res.list.length && items.length < genN; i++) {
        var m = aiToStrategy(res.list[i], items.length + 1);
        if (!m) continue;
        var sig = m.tpl.id + '|' + m.vals.join(',');
        if (seen[sig]) continue;
        seen[sig] = 1;
        items.push(m);
      }
      var used = items.length;
      var seenLocal = {};
      items.forEach(function (m) { seenLocal[m.tpl.id + '|' + m.vals.join(',')] = 1; });
      var toff = Math.floor(Math.random() * TEMPLATES.length), ti = 0;
      while (items.length < genN) {
        items.push(bestStrategy(items.length + 1, TEMPLATES[(toff + ti++) % TEMPLATES.length], seenLocal));
      }
      pushLog('ai', 'AI', '返回 ' + res.raw + ' 条 · 采用 ' + used + ' 条' +
        (used < genN ? ' · 本地寻优补足 ' + (genN - used) + ' 条' : ''));
      afterGen(items, genN, used, showN);
    }).catch(function (err) {
      if (S.genToken !== seed) return;
      pushLog('warn', 'AI', 'DeepSeek 失败：' + err.message + ' · 回退本地寻优');
      toast('DeepSeek 生成失败，已用本地寻优策略');
      var items = [], seenL = {};
      var toff = Math.floor(Math.random() * TEMPLATES.length);
      for (var i = 0; i < genN; i++) {
        items.push(bestStrategy(i + 1, TEMPLATES[(toff + i) % TEMPLATES.length], seenL));
      }
      afterGen(items, genN, 0, showN);
    });
  }

  /* ============ 参数自定义（手工调参） ============ */
  function tplByIndex(k) {
    var i = clamp(parseInt(k, 10) || 0, 0, TEMPLATES.length - 1);
    return TEMPLATES[i];
  }
  function ppInputs() { return $('ppParams').querySelectorAll('input[data-k]'); }
  function renderPpParams() {
    var tpl = tplByIndex($('tplSel').value);
    $('ppParams').innerHTML = tpl.prm.map(function (p) {
      var mid = Math.round((p.min + p.max) / 2 / p.step) * p.step;
      mid = clamp(+mid.toFixed(p.step < 1 ? 1 : 0), p.min, p.max);
      return '<span class="dk-pf"><label>' + p.k + '</label>' +
        '<input class="dk-inp w52" data-k="' + p.k + '" type="number" min="' + p.min +
        '" max="' + p.max + '" step="' + p.step + '" value="' + mid + '"></span>';
    }).join('');
  }
  function syncRr() {
    var sl = parseFloat($('ppSl').value) || 3;
    var tp = parseFloat($('ppTp').value) || 9;
    $('ppRr').textContent = (tp / sl).toFixed(2);
  }
  function initDeck() {
    $('tplSel').innerHTML = TEMPLATES.map(function (t, i) {
      return '<option value="' + i + '">' + t.zh + ' · ' + t.grp + '</option>';
    }).join('');
    $('tplSel').value = '0';
    renderPpParams();
    syncRr();
  }
  function readPp() {
    var tpl = tplByIndex($('tplSel').value);
    var vals = [], ins = ppInputs();
    for (var i = 0; i < ins.length && i < tpl.prm.length; i++) {
      var p = tpl.prm[i];
      var v = parseFloat(ins[i].value);
      if (!isFinite(v)) v = p.min;
      v = clamp(v, p.min, p.max);
      ins[i].value = v;
      vals.push(v);
    }
    var sl = clamp(parseFloat($('ppSl').value) || 3, 0.5, 20);
    var tp = clamp(parseFloat($('ppTp').value) || 9, 1, 60);
    $('ppSl').value = sl;
    $('ppTp').value = tp;
    syncRr();
    return { tpl: tpl, vals: vals, sl: sl, tp: tp };
  }
  function randomPp() {
    var tpl = tplByIndex($('tplSel').value);
    var ins = ppInputs();
    for (var i = 0; i < ins.length && i < tpl.prm.length; i++) ins[i].value = pickVal(tpl.prm[i]);
    $('ppSl').value = round1(1 + Math.random() * 6.5);
    $('ppTp').value = round1(3 + Math.random() * 14);
    syncRr();
  }
  function applyManual() {
    if (!S.bars.length) { toast('行情还没载入好'); return; }
    if (S.busy) { toast('正在生成，请稍候'); return; }
    var c = readPp();
    var m = {
      id: 0, tpl: c.tpl, zh: c.tpl.zh, grp: c.tpl.grp,
      vals: c.vals, sl: c.sl, tp: c.tp, src: 'manual'
    };
    m.label = c.tpl.fmt(c.vals);
    m.sig = c.tpl.calc(S.bars, c.vals);
    backtest(m);
    if (!m.trades.length) { toast('这组参数没产生交易，换个参数试试'); return; }
    var showN = parseInt($('cntSel').value, 10) || 6;
    if (!S.pool.length) S.pool = S.list.slice();
    m.id = S.pool.length + 1;
    S.pool.push(m);
    gradeAll(S.pool);
    S.pool.sort(function (a, b) { return b.score - a.score; });
    S.list = S.pool.slice(0, Math.min(showN, S.pool.length));
    var idx = S.list.indexOf(m);
    S.sel = idx;                       /* 进榜就直接在大图看它的买卖点 */
    pauseDemo();
    S.playToken++;
    clearTimeout(S.timer);
    computeStep();
    renderArena();
    updateRanks(false);
    applyAt(S.cursor, false);
    var rank = S.pool.indexOf(m) + 1;
    $('bestTag').textContent = '手工调参 · 全池第 ' + rank + ' / ' + S.pool.length;
    pushLog(idx >= 0 ? 'hot' : '', '调参', '#' + m.id + ' ' + m.label + ' · 收益 ' + pct(m.totRet) +
      ' · 回撤 -' + m.dd.toFixed(1) + '% · 全池第 ' + rank + ' 名');
    toast(idx >= 0 ? '✓ 已进入前 ' + S.list.length + ' 名展示' : '全池第 ' + rank + ' 名，未进展示区');
    startDemo();
  }

  /* ============ 行情载入 ============ */
  function loadBars(code, done) {
    S.code = code;
    setStatus('载入 ' + code + ' 行情…');
    fetchDaily(code).then(function (res) {
      if (res.bars.length < 60) throw new Error('数据不足');
      S.bars = res.bars;
      S.name = res.name || code;
      $('stockMeta').textContent = S.name + ' · ' + S.bars.length + ' 根日线' + (S.sim ? ' · 模拟' : '');
      if (S.chart) { S.chart.dispose(); S.chart = null; }
      ensureChart();
      S.cursor = 0;
      S.list = [];
      S.pool = [];
      S.ws = [];
      pushLog('ai', '行情', S.name + ' · ' + S.bars.length + ' 根日线' + (S.sim ? '（模拟回退）' : '（腾讯前复权）'));
      setStatus('行情就绪 · 待生成');
      if (done) done();
    }).catch(function (e) {
      toast('行情载入失败：' + e.message);
      pushLog('warn', '行情', '载入失败：' + e.message);
      setStatus('行情载入失败');
    });
  }

  /* ============ 绑定 ============ */
  function bind() {
    $('loadBtn').addEventListener('click', function () {
      var code = ($('codeIn').value || '').trim();
      if (!/^\d{6}$/.test(code)) { toast('请输入 6 位股票代码'); return; }
      loadBars(code, generate);
    });
    $('codeIn').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') $('loadBtn').click();
    });
    $('genBtn').addEventListener('click', generate);
    $('playBtn').addEventListener('click', function () {
      if (S.playing) pauseDemo(); else startDemo();
    });
    $('resetBtn').addEventListener('click', resetDemo);
    $('cntSel').addEventListener('change', function () {
      genLabel();
      redisplay();
    });
    $('genCnt').addEventListener('input', genLabel);
    $('genCnt').addEventListener('change', function () {
      this.value = clamp(parseInt(this.value, 10) || 30, 6, 60);
      genLabel();
    });
    $('tplSel').addEventListener('change', renderPpParams);
    $('ppSl').addEventListener('input', syncRr);
    $('ppTp').addEventListener('input', syncRr);
    $('ppApply').addEventListener('click', applyManual);
    $('ppRandom').addEventListener('click', randomPp);
    $('spdSel').addEventListener('change', function () {
      S.speed = parseFloat(this.value) || 1;
      pushLog('', '速度', S.speed + '× 回放');
    });
    var progRaf = 0;
    $('prog').addEventListener('input', function () {
      pauseDemo();
      S.playToken++;
      var v = +this.value;
      if (progRaf) cancelAnimationFrame(progRaf);
      progRaf = requestAnimationFrame(function () {
        progRaf = 0;
        var base = S.dtI > 0 ? S.dtI : 0;
        applyAt(base + Math.round(v / 100 * (S.bars.length - 1 - base)), false);
      });
    });
    $('ranks').addEventListener('click', function (e) {
      var row = e.target.closest('.rk-row');
      if (row) showMarks(+row.dataset.i);
    });
    $('dtClose').addEventListener('click', closeDetail);
    $('dtClose2').addEventListener('click', closeDetail);
    $('dtKline').addEventListener('click', closeDetail);
    $('mask').addEventListener('click', function (e) { if (e.target === this) closeDetail(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDetail();
      if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
        e.preventDefault();
        if (S.playing) pauseDemo(); else startDemo();
      }
    });
    window.addEventListener('resize', function () { if (S.chart) S.chart.resize(); });
  }

  /* ============ 启动 ============ */
  function boot() {
    bind();
    initDeck();
    pushLog('ai', '引擎', '量化方块启动 · 真实日线回测 · 收益堆叠演示');
    loadBars(S.code, generate);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
