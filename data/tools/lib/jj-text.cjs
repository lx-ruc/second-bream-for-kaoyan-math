'use strict';
/**
 * 2009–2026 题库（jj.json）答案/解析文本处理工具。
 *
 * jj.json 的 ans/sol 是「中文 + 裸 LaTeX」混排，没有 $ 定界符
 * （如 `记 u=\dfrac{\ln(1+x)-x}{x}，则底数为 1+u`）。这里按 CJK 字符/标点
 * 切分，把非中文片段作为公式包上 `$...$`，交给 MathJax 渲染。
 */

// 中文汉字、中文标点、全角符号
const CJK_RE = /[　-〿㐀-䶿一-鿿豈-﫿＀-￯]/;
// 含中文的 \text{...}（如 \text{洛必达}），切分前先整体保护，避免被 CJK 拆开
const TEXT_WITH_CJK_RE = /\\(?:text|mbox)\{[^{}]*[一-鿿][^{}]*\}/g;
const PROTECT_START = '';
const PROTECT_END = '';

const ROMAN_LABEL_RE = /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X)\.?$/;
const CIRCLED_NUM_RE = /^[①-⑳]+$/;
const PUNCT_ONLY_RE = /^[\s.,:;!?'"()\[\]{}\/\\|+\-*=<>~^`—–·…]+$/;
const UNICODE_ROMAN_RE = /^[Ⅰ-Ⅻ]+\.?$/;

// 行内公式默认是 text style，\lim_{x\to a} 会把下标排在 lim 右侧；
// 统一补 \limits，让极限的下标（x→a 等）始终位于 lim 正下方。
function forceLimLimits(s) {
  return String(s || '')
    .replace(/\\limsup(?![a-zA-Z])(?!\\limits)/g, '\\limsup\\limits')
    .replace(/\\liminf(?![a-zA-Z])(?!\\limits)/g, '\\liminf\\limits')
    .replace(/\\lim(?![a-zA-Z])(?!\\limits)/g, '\\lim\\limits');
}

function shouldMath(core) {
  if (!core) return false;
  if (/^_+$/.test(core)) return false; // 填空横线 ______
  if (PUNCT_ONLY_RE.test(core)) return false;
  if (ROMAN_LABEL_RE.test(core)) return false; // 小问标号 I. II.
  if (UNICODE_ROMAN_RE.test(core)) return false;
  if (CIRCLED_NUM_RE.test(core)) return false;
  return true;
}

/** 把裸 LaTeX 混排文本包成带 `$...$` 的文本（未做 HTML 转义）。 */
function wrapBareMath(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  const saved = [];
  const protectedSrc = src.replace(TEXT_WITH_CJK_RE, (m) => {
    saved.push(m);
    return PROTECT_START + (saved.length - 1) + PROTECT_END;
  });

  let out = '';
  let buf = '';
  const flush = () => {
    if (!buf) return;
    const m = buf.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const core = m[2];
    if (core && shouldMath(core)) out += m[1] + '$' + core + '$' + m[3];
    else out += buf;
    buf = '';
  };
  for (const ch of protectedSrc) {
    if (CJK_RE.test(ch)) {
      flush();
      out += ch;
    } else {
      buf += ch;
    }
  }
  flush();

  const restoreRe = new RegExp(PROTECT_START + '(\\d+)' + PROTECT_END, 'g');
  return out.replace(restoreRe, (m, i) => saved[Number(i)]);
}


/** 检查一段 TeX 公式的括号/环境/\left-\right 是否配对，返回问题类型或 null。 */
function texBalanceIssue(tex) {
  let depth = 0;
  for (let i = 0; i < tex.length; i += 1) {
    const c = tex[i];
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth < 0) return 'brace';
    }
  }
  if (depth !== 0) return 'brace';

  const envs = [];
  const envRe = /\\(begin|end)\{([^}]+)\}/g;
  let m;
  while ((m = envRe.exec(tex))) {
    if (m[1] === 'begin') envs.push(m[2]);
    else {
      if (!envs.length || envs[envs.length - 1] !== m[2]) return 'env';
      envs.pop();
    }
  }
  if (envs.length) return 'env';

  const lrRe = /\\(left|right)(?![a-zA-Z])/g;
  let nl = 0;
  let nr = 0;
  while ((m = lrRe.exec(tex))) {
    const rest = tex.slice(m.index + m[0].length).replace(/^\s+/, '');
    if (!rest) return 'lr-delim';
    if (m[1] === 'left') nl += 1;
    else nr += 1;
  }
  if (nl !== nr) return 'lr';
  return null;
}

/** 检查 wrapBareMath 产出的文本里是否有配不平的公式片段。 */
function firstUnbalancedMathSegment(wrapped) {
  const re = /\$([^$]*)\$/g;
  let m;
  while ((m = re.exec(wrapped))) {
    const issue = texBalanceIssue(m[1]);
    if (issue) return issue;
  }
  return null;
}

module.exports = { CJK_RE, forceLimLimits, wrapBareMath, texBalanceIssue, firstUnbalancedMathSegment };
