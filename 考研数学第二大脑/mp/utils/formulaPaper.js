/**
 * 公式模块的「我考哪张卷」。
 *
 * 为什么单独一个键：既有三处卷别键（ekb.vol 考点页 / ekb.syl.vol 大纲页 /
 * ekb.syltree.vol 大纲树）互相隔离是源码里写死的约定，公式页切卷不该改变
 * 做题页与大纲页的卷别。所以这里用独立键 ekb.paper。
 *
 * 首次进公式模块时若本键为空，只读一次 ekb.vol 作为默认值（学生多半已经在
 * 考点页选过卷），写进 ekb.paper。之后独立演进，**绝不写回** ekb.vol。
 */
const KEY = 'ekb.paper';
const LEGACY_KEY = 'ekb.vol';

const PAPERS = [
  { k: '1', n: '数学一', short: '数一' },
  { k: '2', n: '数学二', short: '数二' },
  { k: '3', n: '数学三', short: '数三' },
];

const PAPER_KEYS = PAPERS.map((p) => p.k);

// formulas.json 里用的是全称
const FULL_TO_KEY = { 数学一: '1', 数学二: '2', 数学三: '3' };

function normalize(value) {
  const v = String(value === undefined || value === null ? '' : value).trim();
  return PAPER_KEYS.includes(v) ? v : '';
}

function nameOf(key) {
  const hit = PAPERS.find((p) => p.k === key);
  return hit ? hit.n : '';
}

/**
 * 读当前卷别。返回 { paper, inherited }。
 * paper 为空字符串表示还没选过。
 */
function read(storage) {
  const own = normalize(storage.get(KEY));
  if (own) return { paper: own, inherited: false };

  const legacy = normalize(storage.get(LEGACY_KEY));
  if (legacy) {
    storage.set(KEY, legacy);
    return { paper: legacy, inherited: true };
  }
  return { paper: '', inherited: false };
}

function write(storage, paper) {
  const v = normalize(paper);
  if (!v) throw new Error(`非法卷别: ${paper}`);
  storage.set(KEY, v);
  return v;
}

/** latex/papers 数组里的全称 → 键 */
function keyOfPaperName(name) {
  return FULL_TO_KEY[name] || '';
}

module.exports = { KEY, LEGACY_KEY, PAPERS, PAPER_KEYS, normalize, nameOf, read, write, keyOfPaperName };
