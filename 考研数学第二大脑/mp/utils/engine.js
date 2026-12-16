/**
 * 判定引擎：热度统计、题干匹配、纠偏判定、诊断聚合。
 * 全部跑在本地，不依赖网络和模型。
 */
const KP_DATA = require('../data/kp.js');
const STEM = require('../data/stem.js');
const PRIOR = require('../data/prior.js');
const KP_PRIOR = require('../data/kpPrior.js');
// 1987-2008 的逐考点计数（scripts/build-kp-archive.js 生成）。与 kp.js 是两套语料：
// kp.js 是 2009-2026 的出场记录，这份是 1987-2008 题面逐题判定后压出来的计数。
const KP_ARCH = require('../data/kp-archive.js');
// 第二棵树：官方大纲章节—考点（skill outline.json 转录）。与 kp.js 真题考点树
// 来源不同、并列、不合并、不互校；这里只做查询，不产出任何热度/重要性判断。
const SYLLABUS = require('../data/syllabus.js');
// 启发式评分参数（skill assessment-rubric.json 原样转录）。与事实层 practiceValue
// 并列；启发层的结论不得覆盖真题相似度四带，阈值与权重全从这份数据读，不在此重造。
const RUBRIC = require('../data/rubric.js');

const NODES = KP_DATA.nodes;
const KP_BY_ID = {};
NODES.forEach(function (n) { KP_BY_ID[n.id] = n; });

const VOL_NAME = { '1': '数学一', '2': '数学二', '3': '数学三' };
const RECENT_FROM = 2021; // 近六年 = 2021-2026

// 拍照识别后反查原题的阈值。实测（475 道真题，模拟 12% 漏字 + 3% 乱码）：
// 命中自身的相似度中位 0.639、p05 0.489；错配到其它题的最高相似度 p95 只有 0.415。
// 取 0.55 → 召回 86%、误报 3%。宁可不认，也不能认错题。
const ORIGINAL_MIN = 0.55;

/* ---------------- 基础统计 ---------------- */

function inScope(node, vol) {
  return !!node && node.scope.indexOf(vol) >= 0;
}

function qsOf(node, vol) {
  return node.qs.filter(function (q) { return !vol || q[0] === vol; });
}

/**
 * 考点出场统计。两个口径并列，不能互相替代：
 *  - n6   近六年（2021-2026）：题型调整后的真实权重，判断「现在考不考」看它。
 *  - total 全区间（2009-2026，即 09-26）：18 年到底考了多少次，判断「累计重要性」看它。
 *  - old  = 2009-2020，是 total 与 n6 之差，用来一眼看出「曾经考、现在停了」。
 *  - years/first/last 用来区分「偶尔一年考两题」和「常年稳定出现」。
 */
function heat(node, vol) {
  const qs = qsOf(node, vol);
  let n6 = 0;
  let old = 0;
  let years = 0;
  let first = 0;
  let last = 0;
  const seen = {};
  for (let i = 0; i < qs.length; i++) {
    const y = qs[i][1];
    if (y >= RECENT_FROM) n6++; else old++;
    if (!seen[y]) {
      seen[y] = 1;
      years++;
      if (!first || y < first) first = y;
      if (y > last) last = y;
    }
  }
  return { total: qs.length, n6: n6, old: old, years: years, first: first, last: last };
}

function yearBars(node, vol) {
  const map = {};
  node.qs.forEach(function (q) {
    if (vol && q[0] !== vol) return;
    map[q[1]] = (map[q[1]] || 0) + 1;
  });
  const out = [];
  for (let y = 2009; y <= 2026; y++) out.push({ y: y, n: map[y] || 0, recent: y >= RECENT_FROM });
  return out;
}

const ARCH = KP_ARCH.meta;
const ARCH_FROM = ARCH.from; // 1987
const ARCH_TO = ARCH.to;     // 2008

/**
 * 1987-2008 段的出场次数（逐题判定得来）。
 * vol 不传就三卷合计；传了就只算那一卷。
 */
function archHeat(node, vol) {
  const s = KP_ARCH.kps[node.id];
  if (!s) return { n: 0, years: 0, first: 0, last: 0 };
  const keys = vol ? [vol] : Object.keys(s);
  let n = 0;
  const seen = {};
  let first = 0;
  let last = 0;
  keys.forEach(function (v) {
    const x = s[v];
    if (!x) return;
    n += x.t;
    Object.keys(x.y).forEach(function (y) {
      const yy = parseInt(y, 10);
      seen[yy] = 1;
      if (!first || yy < first) first = yy;
      if (yy > last) last = yy;
    });
  });
  return { n: n, years: Object.keys(seen).length, first: first, last: last };
}

/**
 * 全段（1987-2026）出场统计，四段并列：
 *  - arc  1987-2008：22 年，题面逐题判定的结果（考点库覆盖不到的题不计入）
 *  - old  2009-2020：12 年，现行大纲前半段
 *  - n6   2021-2026：近六年，题型调整后
 *  - all  四十年合计 = arc + old + n6，这是「累计考了多少次」的完整口径
 *
 * 为什么必须分段而不是只报一个 all：arc 是判定的，old/n6 是原题标注的，
 * 两者的可信度不一样。混成一个数会让人以为 40 年的统计精度一样。
 */
function fullHeat(node, vol) {
  const h = heat(node, vol);
  const a = archHeat(node, vol);
  return {
    arc: a.n,
    arcYears: a.years,
    arcFirst: a.first,
    arcLast: a.last,
    old: h.old,
    n6: h.n6,
    total09: h.total,
    all: a.n + h.total,
    years09: h.years,
    first09: h.first,
    last09: h.last,
    first40: a.n ? (h.first ? Math.min(a.first, h.first) : a.first) : h.first,
    last40: h.last,
  };
}

/**
 * 1987-2026 逐年的出场次数。era 标出这段数据从哪来：
 *  - arc    题面判定（可信度弱一档，图上要用浅色）
 *  - mid    原题标注 2009-2020
 *  - recent 原题标注 2021-2026
 * 分不出来的年份一律给 0，不插值——空白本身就是信息。
 */
function yearBars40(node, vol) {
  const map = {};
  node.qs.forEach(function (q) {
    if (vol && q[0] !== vol) return;
    map[q[1]] = (map[q[1]] || 0) + 1;
  });
  const arch = KP_ARCH.kps[node.id];
  if (arch) {
    (vol ? [vol] : Object.keys(arch)).forEach(function (v) {
      const x = arch[v];
      if (!x) return;
      Object.keys(x.y).forEach(function (y) {
        const yy = parseInt(y, 10);
        map[yy] = (map[yy] || 0) + x.y[y];
      });
    });
  }
  const out = [];
  for (let y = ARCH_FROM; y <= 2026; y++) {
    out.push({
      y: y,
      n: map[y] || 0,
      era: y <= ARCH_TO ? 'arc' : (y >= RECENT_FROM ? 'recent' : 'mid'),
    });
  }
  return out;
}

function listByVol(vol) {
  return NODES.filter(function (n) { return inScope(n, vol); })
    .map(function (n) {
      const h = fullHeat(n, vol);
      const fam = n.fam[vol] || [];
      return {
        id: n.id,
        name: n.name,
        total: h.total09,
        arc: h.arc,
        all: h.all,
        n6: h.n6,
        old: h.old,
        years: h.years09,
        arcYears: h.arcYears,
        first: h.first09,
        last: h.last09,
        first40: h.first40,
        last40: h.last40,
        // span 只描述 09-26（那 18 年的考过年数与首末年份），因为行里的「X 年考过」
        // 说的也是这 18 年。40 年的首末另给 span40，免得两个口径挤在一行里。
        span: h.first09 ? (h.first09 === h.last09 ? String(h.first09) : h.first09 + '-' + h.last09) : '',
        span40: h.years09 || h.arc
          ? (h.first40 === h.last40 ? String(h.first40) : h.first40 + '-' + h.last40)
          : '',
        fams: fam.length,
        jj: !!n.jj[vol],
        band: h.n6 >= 6 ? '热' : (h.n6 >= 3 ? '常' : (h.n6 >= 1 ? '冷' : '停')),
      };
    })
    .sort(function (a, b) { return b.n6 - a.n6 || b.total - a.total; });
}

/* ---------------- 题干相似度匹配 ---------------- */

/**
 * 归一化的两件事，都是为了「同一个人在说同一道题」能被算出来：
 *
 * 1) Unicode 上/下标 → ASCII。库内题干是 Unicode 形态（x²、P₁⁻¹），
 *    模型识别也可能给 LaTeX（x^{2}）或纯文本（x^2），不归一就永远对不上。
 * 2) 去掉 ^ _ 这两个标记。它们不是题目内容，留着只会放大形态差异
 *    （e^(xₙ) vs e^(xn) vs e^{x_n}）。抹掉标记后比的是实际字符。
 *
 * 库内数据实测：含 ^ 的 812 处、含 _ 的 1291 处，属于高频形态，不能不管。
 */
const SCRIPT_REV = (function () {
  const m = {};
  '⁰0 ¹1 ²2 ³3 ⁴4 ⁵5 ⁶6 ⁷7 ⁸8 ⁹9 ⁺+ ⁻- ⁼= ⁽( ⁾) ⁿn ⁱi ₀0 ₁1 ₂2 ₃3 ₄4 ₅5 ₆6 ₇7 ₈8 ₉9 ₙn ᵢi ⱼj ₖk'
    .split(' ').forEach(function (p) {
      if (p.length === 2) m[p.charAt(0)] = p.charAt(1);
    });
  return m;
})();
const SCRIPT_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ₀₁₂₃₄₅₆₇₈₉ₙᵢⱼₖ]/g;

function normText(s) {
  return (s || '')
    .replace(SCRIPT_RE, function (c) { return SCRIPT_REV[c] || c; })
    .replace(/[\^_]/g, '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。、；：？！“”‘’（）【】《》「」,.;:?!"'`]/g, '')
    .toLowerCase();
}

function grams(s, n) {
  n = n || 2;
  const t = normText(s);
  const set = {};
  for (let i = 0; i + n <= t.length; i++) set[t.substr(i, n)] = 1;
  return set;
}

let _idx = null;
function index() {
  if (_idx) return _idx;
  const arr = [];
  Object.keys(STEM).forEach(function (k) {
    const parts = k.split('|');
    const kp = parts[0], vol = parts[1];
    STEM[k].forEach(function (q) {
      const g = grams(q.s);
      const keys = Object.keys(g);
      if (keys.length >= 8) arr.push({ kp: kp, vol: vol, y: q.y, o: q.o, s: q.s, keys: keys, set: g });
    });
  });
  _idx = arr;
  return arr;
}

function jaccard(a, b) {
  let inter = 0;
  const small = a.keys.length < b.keys.length ? a : b;
  const big = small === a ? b : a;
  for (let i = 0; i < small.keys.length; i++) {
    if (big.set[small.keys[i]]) inter++;
  }
  return inter / (a.keys.length + b.keys.length - inter);
}

/**
 * 返回 top3 考点候选。
 * 相似度是真实算出来的，不调模型；但结果必须由用户确认。
 */
function matchStem(text) {
  const g = grams(text);
  const keys = Object.keys(g);
  if (keys.length < 6) return [];
  const probe = { keys: keys, set: g };
  const arr = index();
  const best = {};
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    const s = jaccard(probe, it);
    if (!best[it.kp] || s > best[it.kp].sim) {
      best[it.kp] = { kp: it.kp, sim: s, y: it.y, o: it.o, vol: it.vol };
    }
  }
  const list = Object.keys(best).map(function (k) { return best[k]; })
    .filter(function (x) { return x.sim > 0.08; })
    .sort(function (a, b) { return b.sim - a.sim; })
    .slice(0, 3);
  const top = list[0] ? list[0].sim : 0;
  const second = list[1] ? list[1].sim : 0;
  // 置信度：领先幅度比绝对相似度更能说明问题
  const conf = Math.min(1, top * 1.6 + (top - second) * 1.2);
  return list.map(function (x, i) {
    const n = KP_BY_ID[x.kp];
    return {
      kp: x.kp,
      name: n ? n.name : '',
      sim: Math.round(x.sim * 100),
      conf: i === 0 ? Math.round(conf * 100) : 0,
      sample: x.y + ' ' + VOL_NAME[x.vol] + ' 第' + x.o + '题',
    };
  });
}

/** 在题库里找最接近的一道题（无阈值）。findOriginal / practiceValue 共用。 */
function closestInBank(text, vol) {
  const g = grams(text);
  const keys = Object.keys(g);
  if (keys.length < 6) return null;
  const probe = { keys: keys, set: g };
  const arr = index();
  let best = null;
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (vol && it.vol !== vol) continue;
    const s = jaccard(probe, it);
    if (!best || s > best.sim) best = { it: it, sim: s };
  }
  if (!best) return null;
  const it = best.it;
  const n = KP_BY_ID[it.kp];
  return {
    kp: it.kp,
    kpName: n ? n.name : '',
    vol: it.vol,
    y: it.y,
    o: it.o,
    stem: it.s,
    sim: best.sim, // 0-1 原始值，调用方自己取整
    heat: n ? heat(n, it.vol) : { total: 0, n6: 0 },
    label: it.y + ' ' + VOL_NAME[it.vol] + ' 第' + it.o + '题',
  };
}

/**
 * 找「这道题就是库里的哪一道」。
 * 匹配不是满分：OCR 转写有噪音，所以阈值必须留出容错空间（实测见 README）。
 * 命中后用库里的标准题干替换识别结果——这是让拍照录入可用的关键一步。
 */
function findOriginal(text, vol) {
  const best = closestInBank(text, vol);
  if (!best || best.sim < ORIGINAL_MIN) return null;
  const out = {};
  for (const k in best) {
    if (k !== 'heat') out[k] = best[k];
  }
  out.sim = Math.round(best.sim * 100);
  return out;
}

/* ---------------- 刷题价值判定 ---------------- */

// 分带阈值用题库自身标定（2026-11-08，1224 题全量两两比对）：
//   同考点不同题 5873 对：p50 0.128 / p90 0.281 / p95 0.338，≥0.55 仅 0.5%（近乎原题的变式）
//   跨考点 14365 对：p95 0.139 / p99 0.226 —— 低于 0.23 与巧合分不开
// 判据只有相似度统计，没有模型观点——「值不值得刷」由真题库说了算。
const PRACTICE_EXAM = 0.55;   // 原题级（= ORIGINAL_MIN）
const PRACTICE_WORTH = 0.34;  // 同考点真题对的 p95：比 95% 的同考点不同题都更接近真题
const PRACTICE_EDGE = 0.23;   // 跨考点噪声 p99：再低就是对不上任何真题考法

/**
 * 刷题价值判定：这道题与真题库最接近到什么程度，值不值得投入。
 * 是 findOriginal 的无阈值版 + 分带解读，供录入前的「先纠偏后做题」。
 */
function practiceValue(text, vol) {
  const best = closestInBank(text, vol);
  if (!best) return null;
  const sim = Math.round(best.sim * 100);
  const h = best.heat;
  let band, title, desc;
  if (best.sim >= PRACTICE_EXAM) {
    band = 'exam';
    title = '真题级 · 值得精刷';
    desc = '与 ' + best.label + ' 相似度 ' + sim + '%，就是这道真题（或其轻微变式）。';
  } else if (best.sim >= PRACTICE_WORTH) {
    band = 'worth';
    title = '同考法 · 值得刷';
    desc = '最接近 ' + best.label + '（' + sim + '%）。这个接近程度超过 95% 的同考点真题对，考法在真题射程内。';
  } else if (best.sim >= PRACTICE_EDGE) {
    band = 'edge';
    title = '考法存疑 · 挑着做';
    desc = '最接近 ' + best.label + '（' + sim + '%）。考点沾边，但考法与真题有距离，做过对答案即可，别深究。';
  } else {
    band = 'skip';
    title = '真题不考 · 建议跳过';
    desc = '与全部真题最接近也只有 ' + sim + '%（低于跨考点噪声线）。近 18 年没这么考过，做它是在花时间。';
  }
  return {
    band: band, title: title, desc: desc, sim: sim,
    kp: best.kp, kpName: best.kpName, vol: best.vol, y: best.y, o: best.o,
    label: best.label, n6: h.n6, total: h.total,
  };
}

/* ---------------- 纠偏判定 ---------------- */
/**
 * @param {string} kpId
 * @param {string} vol
 * @param {number|null} famN  选中的思路族编号；0 表示「都不是」（族外解法）；null 表示还没选
 */
function judge(kpId, vol, famN) {
  const node = KP_BY_ID[kpId];
  if (!node) return { kind: 'error', title: '考点不存在', desc: '' };
  if (!inScope(node, vol)) {
    return {
      kind: 'off',
      title: '超纲 · 直接跳过',
      desc: '这个考点不在' + VOL_NAME[vol] + '的考试范围内，做它是在花时间。',
      heat: heat(node, vol),
    };
  }
  const h = heat(node, vol);
  const fams = node.fam[vol] || [];
  if (!fams.length) {
    return {
      kind: 'nodata',
      title: '只记掌握度 · 不出纠偏',
      desc: '这个考点还没有逐题精讲，没有标准思路族可比对。先把它记进题库，等语料补上再判定。',
      heat: h,
    };
  }
  if (famN === null || famN === undefined) {
    return { kind: 'pending', title: '等你选完思路', desc: '', heat: h, fams: fams };
  }
  if (famN === 0) {
    return {
      kind: 'off-method',
      title: '偏离 · 族外解法',
      desc: '你用的解法不落在这个考点的 ' + fams.length + ' 条标准思路里。考研极少奖励偏门技巧，先回到标准解法，别在这条路上加练。',
      heat: h,
      fams: fams,
    };
  }
  const fam = fams.filter(function (f) { return f.n === famN; })[0];
  if (h.n6 >= 3) {
    return {
      kind: 'ok-hot',
      title: '贴合 · 高频考点',
      desc: '思路「' + fam.t + '」在射程内，这个考点近六年考了 ' + h.n6 + ' 次。这类题值得反复练到不用想。',
      heat: h, fams: fams, fam: fam,
    };
  }
  if (h.n6 >= 1) {
    return {
      kind: 'ok-cold',
      title: '贴合 · 低频考点',
      desc: '思路对，但这个考点近六年只考了 ' + h.n6 + ' 次。掌握思路即可，不必刷同类题。',
      heat: h, fams: fams, fam: fam,
    };
  }
  return {
    kind: 'ok-gone',
    title: '贴合 · 近六年未考',
    desc: '思路是对的，但这个考点 2021 年以来没再出现。有余力再做，优先级排在后面。',
    heat: h, fams: fams, fam: fam,
  };
}

/* ---------------- 诊断聚合 ---------------- */

const HALF_LIFE_DAYS = 83;

// 跨考点聚合「卡在哪」不能靠思路族原文比对——每个考点的措辞都是另写的。
// 按方法标签归并，才能得到「你在泰勒展开上卡了 3 次」这种结论。
const METHODS = [
  '拉格朗日中值定理', '拉格朗日乘数法', '柯西中值定理', '积分中值定理', '单调有界准则',
  '等价无穷小', '夹逼准则', '洛必达法则', '泰勒公式', '泰勒展开', '分部积分', '换元积分',
  '轮换对称性', '对称性', '极坐标', '球坐标', '柱坐标', '格林公式', '高斯公式', '斯托克斯公式',
  '幂级数', '傅里叶级数', '特征值', '特征向量', '相似对角化', '二次型', '正定性',
  '初等变换', '全概率公式', '贝叶斯', '分布函数', '最大似然', '矩估计', '区间估计', '假设检验',
  '一阶线性微分方程', '常数变易法', '隐函数求导', '参数方程', '旋转体', '形心', '方向导数',
  '条件极值', '零点定理', '介值定理', '夹逼', '洛必达', '泰勒', '拉格朗日', '罗尔',
].sort(function (a, b) { return b.length - a.length; });

function tagsOf(text) {
  let rest = text || '';
  const out = [];
  for (let i = 0; i < METHODS.length; i++) {
    const m = METHODS[i];
    if (rest.indexOf(m) >= 0) {
      out.push(m);
      rest = rest.split(m).join('');
    }
    if (out.length >= 3) break;
  }
  return out;
}

function decay(ts) {
  const days = Math.max(0, (Date.now() - ts) / 86400000);
  return Math.pow(0.5, days / HALF_LIFE_DAYS);
}

/**
 * @param {Array} records  本地记录
 */
function diagnose(records) {
  const groups = {};
  records.forEach(function (r) {
    const key = r.kp + '|' + r.vol;
    if (!groups[key]) groups[key] = { kp: r.kp, vol: r.vol, list: [] };
    groups[key].list.push(r);
  });

  const rows = Object.keys(groups).map(function (k) {
    const g = groups[k];
    // 考点树换版后旧记录可能指向已不存在的考点：热度归零，别让诊断页整个挂掉
    const node = KP_BY_ID[g.kp];
    const h = node ? heat(node, g.vol) : { total: 0, n6: 0 };
    let sum = 0, wsum = 0;
    g.list.forEach(function (r) {
      const w = decay(r.ts);
      sum += r.mastery * w;
      wsum += w;
    });
    const mastery = wsum ? sum / wsum : 0;
    const heatScore = Math.min(100, h.n6 / 8 * 100);
    return {
      kp: g.kp,
      vol: g.vol,
      name: node ? node.name : g.kp,
      n: g.list.length,
      n6: h.n6,
      total: h.total,
      mastery: mastery,
      prio: heatScore * (1 - mastery),
      gone: h.n6 === 0,
      last: Math.max.apply(null, g.list.map(function (r) { return r.ts; })),
    };
  }).sort(function (a, b) { return b.prio - a.prio; });

  // 反复卡点：同一种方法在不止一道题上卡住，跨考点看
  const stuck = {};
  records.forEach(function (r) {
    if (r.mastery > 0.6) return;
    const tags = tagsOf(r.famText);
    const keys = tags.length ? tags : (r.famText ? [r.famText.slice(0, 10)] : []);
    keys.forEach(function (key) {
      if (!stuck[key]) stuck[key] = { text: key, n: 0, kps: {}, kpNames: {}, sample: r.famText || '' };
      const s = stuck[key];
      s.n++;
      s.kps[r.kp] = 1;
      const node = KP_BY_ID[r.kp];
      if (node) s.kpNames[node.name] = 1;
    });
  });
  const stuckList = Object.keys(stuck).map(function (k) {
    const s = stuck[k];
    return {
      text: s.text, n: s.n, kps: Object.keys(s.kps).length,
      names: Object.keys(s.kpNames), sample: s.sample, tagged: METHODS.indexOf(s.text) >= 0,
    };
  }).sort(function (a, b) { return b.n - a.n || b.kps - a.kps; });

  let sum = 0;
  records.forEach(function (r) { sum += r.mastery; });
  const avg = records.length ? sum / records.length : 0;
  const offCount = records.filter(function (r) { return r.kind === 'off-method'; }).length;

  return {
    rows: rows,
    stuck: stuckList,
    total: records.length,
    kpCount: rows.length,
    avg: avg,
    offCount: offCount,
    top: rows[0] || null,
  };
}

/* ---------------- 考频先验 ---------------- */

function priorRows(kw, band) {
  const k = (kw || '').trim();
  return PRIOR.filter(function (r) {
    if (k && r[0].indexOf(k) < 0 && r[1].indexOf(k) < 0 && r[2].indexOf(k) < 0) return false;
    return true;
  }).slice(0, 200).map(function (r) {
    return { chap: r[0], pt: r[1], name: r[2], fr: r[3], diff: r[4], target: r[5] };
  });
}

/**
 * 考频页的 92 考点排序视图（读 data/kpPrior.js，不再渲染 239 行表）。
 *
 * 两个「名次」必须分清，界面上也要写清楚：
 *  - rank    三卷 92 考点合并名次，来自评分脚本（同分并列、跳号），永不随卷别/搜索变化；
 *  - volRank 本卷序号，按当前卷过滤后从 1 重排；搜索只隐藏行，不重编任何名次。
 *
 * 评分只用于排序——这里不输出任何「该学/不该学」的判断。
 * 考点归属 scope/chap 来自 kp.json，评分数据本身没有卷别字段。
 */
function priorKpRows(vol, kw) {
  const k = (kw || '').trim();
  const inVol = KP_PRIOR.kp.filter(function (r) { return inScope(r, vol); });
  // rank 由 (-S, name) 派生；同 rank（同分并列）再按 name 排，与 Web 后端一致。
  inVol.sort(function (a, b) {
    return a.rank - b.rank || (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0));
  });
  return inVol.map(function (r, i) {
    return {
      id: r.id,
      name: r.name,
      rank: r.rank,                 // 三卷合并名次（全局，不变）
      volRank: i + 1,               // 本卷序号（切卷重排，搜索不动）
      chapName: r.chap[vol] || '',
      F: r.F, D: r.D, S: r.S,
      py: r.py, pn: r.pn, hard: r.hard, nrow: r.nrow,
    };
  }).filter(function (r) {
    return !k || r.name.indexOf(k) >= 0;
  });
}

/* ---------------- 官方大纲树（第二棵树，与真题考点树并列） ---------------- */
/**
 * 查询口径对齐 skill 的 `brain.py outline`：
 *  - 章号/章名按各卷官方原文分别保留（titles 是 {卷: 章名}）；
 *  - 卷种边界只看 outline.json 的 exams / points_by_exam，这里不硬编码任何
 *    「数二不考 X」「数一独有 Y」判断；
 *  - 数二/数三把多元微分与二重积分合为一章、数一拆两章，是数据本身的结构，
 *    不是本文件的分支逻辑；
 *  - notes 是 skill 内置说明（非大纲条文），由页面显式标注。
 */

/** 章的考试内容条目：common + 该卷专属；无卷种时按 brain.py 口径加［卷］前缀 */
function syllabusPoints(ch, exam) {
  const pts = (ch.pointsCommon || []).slice();
  const extra = ch.pointsByExam || {};
  if (exam) {
    (extra[exam] || []).forEach(function (p) { if (p) pts.push(p); });
  } else {
    (ch.exams || []).forEach(function (e) {
      (extra[e] || []).forEach(function (p) {
        if (!p) return;
        const tag = '［' + e + '］' + p;
        if (pts.indexOf(tag) < 0) pts.push(tag);
      });
    });
  }
  return pts;
}

/** 章名按卷取官方原文；多卷并列时与 brain.py 一样逐卷写出 */
function syllabusTitleOf(ch, exam) {
  const t = ch.titles || {};
  if (exam) return t[exam] || t[SYLLABUS.exams[0]] || ch.code;
  return (ch.exams || []).map(function (e) {
    return t[e] ? (e + ' ' + t[e]) : '';
  }).filter(Boolean).join(' / ');
}

function syllabusView(ch, exam) {
  const pts = syllabusPoints(ch, exam);
  return {
    code: ch.code,
    title: syllabusTitleOf(ch, exam),
    titles: ch.titles || {},
    exams: (ch.exams || []).slice(),
    subjectKey: ch.subjectKey,
    subjectName: ch.subjectName,
    points: pts,
    pointCount: pts.length,
    notes: ch.notes || '',
    standalone: true,
  };
}

/** 非独立章编码（H9/H10/L7）的科目归属，按编码前缀推导，与 brain.py 一致 */
function syllabusCodeOnlyView(item) {
  const c = item.code.charAt(0);
  const subjectKey = c === 'H' ? 'calc' : (c === 'L' ? 'linear' : 'prob');
  const sub = SYLLABUS.subjects.filter(function (s) { return s.key === subjectKey; })[0];
  return {
    code: item.code,
    title: item.name,
    titles: {},
    exams: (item.exams || []).slice(),
    subjectKey: subjectKey,
    subjectName: sub ? sub.name : '',
    points: [],
    pointCount: 0,
    notes: item.note || '',
    standalone: false,
  };
}

/** 按卷/科目列章。examType 省略则三卷并列；subject 取 calc/linear/prob。 */
function syllabusChapters(examType, subject) {
  const exam = examType || '';
  const out = [];
  SYLLABUS.chapters.forEach(function (ch) {
    if (subject && ch.subjectKey !== subject) return;
    if (exam && (ch.exams || []).indexOf(exam) < 0) return;
    out.push(syllabusView(ch, exam));
  });
  return out;
}

/** 按 H/L/P 编码查一章；codeOnly 也返回，standalone=false 且 points 为空。 */
function syllabusChapter(code, examType) {
  if (!code) return null;
  const up = String(code).trim().toUpperCase();
  const exam = examType || '';
  let hit = null;
  SYLLABUS.chapters.forEach(function (ch) {
    if (ch.code.toUpperCase() === up) hit = syllabusView(ch, exam);
  });
  if (hit) return hit;
  const co = (SYLLABUS.codeOnly || []).filter(function (x) {
    return x.code.toUpperCase() === up;
  })[0];
  return co ? syllabusCodeOnlyView(co) : null;
}

/**
 * 关键词搜考点。haystack 与 brain.py outline --query 一致：
 * 编码 + 各卷章名 + 该卷考试内容条目 + notes。
 * 返回值额外带 matchedPoints（命中的条目原文），供页面只展示命中项。
 */
function syllabusQuery(kw, examType) {
  const k = (kw || '').trim();
  if (!k) return [];
  const exam = examType || '';
  const out = [];
  SYLLABUS.chapters.forEach(function (ch) {
    if (exam && (ch.exams || []).indexOf(exam) < 0) return;
    const titlesHay = Object.keys(ch.titles || {}).map(function (e) {
      return ch.titles[e];
    }).join(' ');
    const pts = syllabusPoints(ch, exam);
    const hay = [ch.code, titlesHay].concat(pts).concat([ch.notes || '']).join(' ');
    if (hay.indexOf(k) < 0) return;
    const v = syllabusView(ch, exam);
    v.matchedPoints = pts.filter(function (p) { return p.indexOf(k) >= 0; });
    out.push(v);
  });
  return out;
}

/* ---------------- 启发式参考层（F1–F6，事实层优先） ---------------- */
/**
 * 本层只回答「按 skill 的 F1–F6 判据，这道题值不值得花时间」，不得回答
 * 「这个考点重不重要」——后者只能由 practiceValue 的真真题相似度四带给出。
 * 两层结论冲突时以事实层为准，UI 必须写明这条裁决（conflictWithFact）。
 *
 * 所有权重/阈值/占比/免责声明都来自 data/rubric.js（assessment-rubric.json 原样），
 * 本文件不写第二套常量；卷种边界来自 data/syllabus.js 的 exams，不硬编码。
 */

/** 卷号三种写法归一到大纲引擎的中文卷名；默认取 SYLLABUS.exams[0]（skill 默认数一）。 */
function examNameOf(v) {
  if (!v) return SYLLABUS.exams[0];
  const s = String(v).trim();
  if (SYLLABUS.exams.indexOf(s) >= 0) return s;
  const idx = { '1': 0, '2': 1, '3': 2, '一': 0, '二': 1, '三': 2 }[s.replace(/^数学/, '')];
  return idx !== undefined && SYLLABUS.exams[idx] ? SYLLABUS.exams[idx] : s;
}

function toList(v) {
  if (Array.isArray(v)) return v.filter(Boolean).map(function (x) { return String(x).trim(); });
  if (!v) return [];
  return String(v).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

function clamp01(x) { return Math.min(1, Math.max(0, x)); }
function roundN(x, d) { const p = Math.pow(10, d); return Math.round(x * p) / p; }

/** 与 brain.py 的 top_tag 一致：H2.3 → H2，L7 → L7。 */
function topTagOf(tag) { return String(tag || '').split('.')[0].toUpperCase(); }

/** 从 rubric 的 coverage_formula 字面解析系数；解析不到就报错，绝不猜一个数。 */
function coverageCoefs() {
  const nums = (String(RUBRIC.coverage_formula || '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (nums.length < 2 || !isFinite(nums[0]) || !isFinite(nums[1])) {
    throw new Error('rubric.coverage_formula 无法解析系数: ' + RUBRIC.coverage_formula);
  }
  return { base: nums[0], factor: nums[1] };
}

/** 六位 0/1 的均值。非 1 一律记 0（skill：拿不准判 0）；位数不对直接 0，不折算。 */
function fidelityScore(flags) {
  if (!Array.isArray(flags) || flags.length !== 6) return 0;
  let n = 0;
  for (let i = 0; i < 6; i++) if (Number(flags[i]) === 1) n++;
  return n / 6;
}

/**
 * 启发式评估。opts: examType / tags / minutes / format / fidelity /
 * transfer / personal / practiceBand（+ 可选 level / veto）。
 *
 * 返回 verdict 用英文码 worth / optional / skip；reason 为中文依据，
 * 始终带「启发式」属性与 disclaimer，供 UI 原样展示、允许用户推翻。
 */
function assessValue(opts) {
  const o = opts || {};
  const exam = examNameOf(o.examType);
  const tags = toList(o.tags);
  const mainTag = tags[0] || '';
  const mainCode = topTagOf(mainTag);
  const notes = [];
  const veto = [];

  // 显式否决项只接受 rubric.veto 里真实存在的 code，不自行扩权
  const validVeto = (RUBRIC.veto || []).map(function (v) { return v.code; });
  toList(o.veto).forEach(function (c) {
    if (validVeto.indexOf(c) >= 0 && veto.indexOf(c) < 0) veto.push(c);
  });

  // 卷种校验只查主 tag（派单口径）。边界完全由 syllabus.js 的 exams 派生：
  // 数三贴 P8 / 数二贴 H7 / 非数一贴 L7 都由数据自己拦，代码里没有卷种专属判断。
  if (mainCode) {
    const ch = syllabusChapter(mainCode, exam);
    if (!ch) {
      veto.push('卷种错配');
      notes.push(mainTag + ' 的编码 ' + mainCode + ' 不在大纲编码表内，需核对');
    } else if ((ch.exams || []).indexOf(exam) < 0) {
      veto.push('卷种错配');
      notes.push(mainTag + '（' + ch.code + ' ' + (ch.title || '') + '）不属于' + exam +
        '（该章适用：' + (ch.exams || []).join('、') + '）');
    }
  } else {
    notes.push('未给主考点大纲编码，本层不做卷种校验（不替用户猜考点）');
  }

  // 五维原始分
  const fidelity = fidelityScore(o.fidelity);

  // 大纲没有逐条 level 字段（outline.json meta.scope 明确层级差异写在 notes），
  // 所以缺省 0.6 中性值并显式标注；只有调用方明确给了 rubric.levels 的键才采用。
  let mastery = 0.6;
  if (o.level && RUBRIC.levels && RUBRIC.levels[o.level] !== undefined) {
    mastery = RUBRIC.levels[o.level];
  } else {
    notes.push('层级未逐条标注，取中性值');
  }

  const ratios = (RUBRIC.subject_ratio || {})[exam] || {};
  const vals = Object.keys(ratios).map(function (k) { return ratios[k]; });
  const maxRatio = vals.length ? Math.max.apply(null, vals) : 0;
  const rSubj = mainCode ? (ratios[mainCode.charAt(0)] || 0) : 0;
  const coef = coverageCoefs();
  const coverage = coef.base + coef.factor * (maxRatio ? rSubj / maxRatio : 0);

  let transfer;
  if (typeof o.transfer === 'number' && isFinite(o.transfer)) transfer = clamp01(o.transfer);
  else if (o.transfer && RUBRIC.transfer && RUBRIC.transfer[o.transfer] !== undefined) transfer = RUBRIC.transfer[o.transfer];
  else { transfer = RUBRIC.transfer.mid; notes.push('迁移价值未指定，按 skill 默认 mid'); }

  let personal, personalNote;
  if (typeof o.personal === 'number' && isFinite(o.personal)) {
    personal = clamp01(o.personal);
    personalNote = '调用方提供 personal=' + o.personal + '，截断到 [0,1] 后为 ' + personal;
  } else {
    personal = RUBRIC.personal.neutral;
    personalNote = '无 vault 个人数据，personal 取 rubric 中性值 ' + personal + '（非用户实测数据）';
  }

  const raw = {
    mastery: mastery, coverage: coverage, fidelity: fidelity,
    transfer: transfer, personal: personal,
  };
  const weights = {};
  let R = 0;
  (RUBRIC.dimensions || []).forEach(function (d) {
    weights[d.key] = d.weight;
    R += (raw[d.key] || 0) * d.weight * 100;
  });
  R = roundN(R, 1);

  // C = 预计总耗时（含订正复盘）。缺省按 rubric.default_minutes[format]；
  // 最后兜底 15 是 brain.py assess 的既定口径，不是这里新定的数。
  const defs = RUBRIC.default_minutes || {};
  let C = (typeof o.minutes === 'number' && isFinite(o.minutes) && o.minutes > 0)
    ? o.minutes : (defs[o.format] || defs['解答'] || 15);
  if (!isFinite(C) || C <= 0) C = 15;

  const th = RUBRIC.thresholds || {};
  let verdict, reason;
  if (veto.length) {
    verdict = 'skip';
    reason = '启发式：命中硬否决 ' + veto.join('、');
  } else if (fidelity <= th.hard_fidelity) {
    verdict = 'skip';
    reason = '启发式：贴近度 ' + Math.round(fidelity * 6) + '/6 ≤ ' + th.hard_fidelity + '，偏离真题命题特征';
  } else if (R < th.optional_score) {
    verdict = 'skip';
    reason = '启发式：收益 ' + R + ' < ' + th.optional_score + '，投入产出不划算';
  } else if (R >= th.worth_score && fidelity >= th.worth_fidelity) {
    verdict = 'worth';
    reason = '启发式：值得做（收益 ' + R + ' ≥ ' + th.worth_score +
      ' 且贴近度 ' + Math.round(fidelity * 6) + '/6 ≥ ' + th.worth_fidelity + '）';
  } else {
    verdict = 'optional';
    reason = '启发式：可选（收益或贴近度未同时达到「值得做」门槛，建议限时做或只做通法部分）';
  }
  if (notes.length) reason += '；' + notes.join('；');

  // 判定权裁决：事实层（真题相似度四带）优先。只有两个方向明确的矛盾才置 true。
  const band = o.practiceBand || '';
  const conflictWithFact = (verdict === 'worth' && (band === 'edge' || band === 'skip')) ||
    (verdict === 'skip' && (band === 'exam' || band === 'worth'));

  return {
    fidelity: roundN(fidelity, 3),
    R: R,
    C: C,
    value: roundN(R / C, 2),
    per10: roundN(R / C * 10, 1),
    verdict: verdict,
    reason: reason,
    scores: {
      mastery: roundN(mastery, 3),
      coverage: roundN(coverage, 3),
      fidelity: roundN(fidelity, 3),
      transfer: roundN(transfer, 3),
      personal: roundN(personal, 3),
      weights: weights,
      notes: notes,
    },
    personalNote: personalNote,
    veto: veto,
    disclaimer: RUBRIC.disclaimer || '',
    conflictWithFact: conflictWithFact,
  };
}

module.exports = {
  NODES: NODES,
  KP_BY_ID: KP_BY_ID,
  VOL_NAME: VOL_NAME,
  RECENT_FROM: RECENT_FROM,
  inScope: inScope,
  heat: heat,
  archHeat: archHeat,
  fullHeat: fullHeat,
  yearBars: yearBars,
  yearBars40: yearBars40,
  ARCH_FROM: ARCH_FROM,
  ARCH_TO: ARCH_TO,
  ARCH_META: ARCH,
  listByVol: listByVol,
  matchStem: matchStem,
  findOriginal: findOriginal,
  practiceValue: practiceValue,
  judge: judge,
  diagnose: diagnose,
  priorRows: priorRows,
  priorKpRows: priorKpRows,
  syllabusChapters: syllabusChapters,
  syllabusChapter: syllabusChapter,
  syllabusQuery: syllabusQuery,
  fidelityScore: fidelityScore,
  assessValue: assessValue,
  decay: decay,
  tagsOf: tagsOf,
};
