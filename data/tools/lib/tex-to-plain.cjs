'use strict';
/**
 * LaTeX → 可读纯文本（Unicode 符号），用于生成小程序题库数据。
 *
 * 与 scripts/lib/latex-to-text.cjs 的区别：这里覆盖题库数据里实际出现的
 * 全部命令与环境（矩阵/array/cases、\xrightarrow、\stackrel、\rule、
 * \(...\) 与 \[...\] 定界符等），输出可直接在 WXML <text> 中显示。
 * 只求可读，不做排版；公式降级为线性写法。
 */

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const SYMBOLS = {
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', Longrightarrow: '⟹',
  le: '≤', leq: '≤', leqslant: '≤', ge: '≥', geq: '≥', geqslant: '≥',
  ne: '≠', neq: '≠', lt: '<', gt: '>', approx: '≈',
  sim: '∼', simeq: '≃', cong: '≅', equiv: '≡', propto: '∝', ll: '≪', gg: '≫',
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮', oiint: '∯',
  times: '×', div: '÷', cdot: '·', pm: '±', mp: '∓', ast: '∗', star: '⋆',
  circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗', odot: '⊙',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃',
  supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅',
  varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  perp: '⊥', parallel: '∥', angle: '∠', triangle: '△', square: '□',
  blacksquare: '■', blkbox: '■', Box: '□',
  prime: '′', ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  therefore: '∴', because: '∵', degree: '°', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  vert: '|', Vert: '‖', lvert: '|', rvert: '|', lVert: '‖', rVert: '‖', mid: '|',
  diagdown: '╲', backslash: '∖', top: 'ᵀ', searrow: '↘', nearrow: '↗',
  quad: '  ', qquad: '    ', qqua: '    ', space: ' ', hspace: ' ',
};

const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos',
  'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'log', 'lg', 'exp', 'max', 'min',
  'sup', 'inf', 'det', 'dim', 'gcd', 'deg', 'arg', 'ker', 'limsup', 'liminf',
  'lim', 'rank', 'tr', 'grad'];

// 只透传内容、丢掉自身（内容按数学模式再转换）
const PASSTHROUGH = ['mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal',
  'mathbb', 'mathfrak', 'boldsymbol', 'bm', 'operatorname', 'hbox',
  'overline', 'widehat', 'widetilde', 'hat', 'tilde', 'dot', 'ddot',
  'bar', 'vec', 'overrightarrow', 'prescript', 'phantom', 'vphantom',
  'hphantom', 'boxed', 'textstyle', 'scriptstyle', 'rm'];

// 文本类命令：内容原样保留，不转义内部字符
const TEXT_CMDS = ['text', 'textrm', 'textbf', 'textit', 'mbox'];

const DROP = ['limits', 'nolimits', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr',
  'Bigl', 'Bigr', 'Bigm', 'bigm', 'biggl', 'biggr', 'Biggl', 'Biggr',
  'left', 'right', 'middle', 'nonumber', 'notag', 'strut', 'displaystyle',
  'hline'];

const SPACE_CMDS = { ',': ' ', ';': ' ', ':': ' ', '>': ' ', ' ': ' ', '!': '' };

const COMBINING = {
  bar: '\u0304', overline: '\u0305', hat: '\u0302', widehat: '\u0302',
  tilde: '\u0303', widetilde: '\u0303', vec: '\u20d7', overrightarrow: '\u20d7',
  dot: '\u0307', ddot: '\u0308',
};

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷',
  8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ',
  j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ',
  t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', '′': '′', T: 'ᵀ' };

const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇',
  8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ',
  s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };

const MATRIX_ENVS = {
  pmatrix: ['(', ')'],
  bmatrix: ['[', ']'],
  vmatrix: ['|', '|'],
  Vmatrix: ['‖', '‖'],
};

function mapAll(text, table) {
  let out = '';
  for (const ch of text) {
    if (!(ch in table)) return null;
    out += table[ch];
  }
  return out;
}

function readGroup(src, i) {
  // src[i] === '{'，返回 [内容, 下一个位置]
  let depth = 0;
  let start = -1;
  for (let k = i; k < src.length; k += 1) {
    const c = src[k];
    if (c === '\\') { k += 1; continue; }
    if (c === '{') {
      depth += 1;
      if (depth === 1) start = k + 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) return [src.slice(start, k), k + 1];
    }
  }
  return [src.slice(start < 0 ? i : start), src.length];
}

function readOptional(src, i) {
  if (src[i] !== '[') return [null, i];
  let depth = 0;
  for (let k = i; k < src.length; k += 1) {
    const c = src[k];
    if (c === '\\') { k += 1; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === ']' && depth === 0) return [src.slice(i + 1, k), k + 1];
  }
  return [null, i];
}

function readArg(src, i) {
  while (src[i] === ' ') i += 1;
  if (src[i] === '{') return readGroup(src, i);
  if (src[i] === '\\') {
    let k = i + 1;
    if (!/[a-zA-Z]/.test(src[k] || '')) return [src.slice(i, k + 1), k + 1];
    while (k < src.length && /[a-zA-Z]/.test(src[k])) k += 1;
    return [src.slice(i, k), k];
  }
  if (i < src.length) return [src[i], i + 1];
  return ['', i];
}

function simpleEnough(text) {
  if (!/^[\wͰ-Ͽ₀-ₜ⁰-ₜ′]+$/u.test(text)) return false;
  return text.length <= 1 || /^\d+$/.test(text);
}

/** 按顶层分隔符切分 TeX（忽略花括号和嵌套环境内部的分隔符）。 */
function splitTop(src, sep) {
  const out = [];
  let depth = 0;
  let envDepth = 0;
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] === '\\' && sep === 'row') {
        if (depth === 0 && envDepth === 0) {
          out.push(src.slice(start, i));
          i += 1;
          // 跳过行距可选参数 [2pt]
          const m = src.slice(i + 1).match(/^\s*\[[^\]]*\]/);
          if (m) i += m[0].length;
          start = i + 1;
        } else {
          i += 1;
        }
        continue;
      }
      const rest = src.slice(i);
      if (/^\\begin\{/.test(rest)) { envDepth += 1; i += 6; continue; }
      if (/^\\end\{/.test(rest)) { envDepth = Math.max(0, envDepth - 1); i += 4; continue; }
      i += 1;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') depth = Math.max(0, depth - 1);
    else if (c === sep && sep === '&' && depth === 0 && envDepth === 0) {
      out.push(src.slice(start, i));
      start = i + 1;
    }
  }
  out.push(src.slice(start));
  return out;
}

/** 提取 \begin{env}...\end{env} 的内容，返回 [body, afterEnd]。 */
function readEnvBody(src, i, env) {
  const bTok = '\\begin{' + env + '}';
  const eTok = '\\end{' + env + '}';
  let depth = 1;
  let j = i;
  while (j < src.length) {
    const bi = src.indexOf(bTok, j);
    const ei = src.indexOf(eTok, j);
    if (ei < 0) return [src.slice(i), src.length];
    if (bi >= 0 && bi < ei) {
      depth += 1;
      j = bi + bTok.length;
    } else {
      depth -= 1;
      if (depth === 0) return [src.slice(i, ei), ei + eTok.length];
      j = ei + eTok.length;
    }
  }
  return [src.slice(i), src.length];
}

function toPlain(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];

    if (c === '\\') {
      const next = src[i + 1];
      if (next === undefined) { i += 1; continue; }

      if (!/[a-zA-Z]/.test(next)) {
        if (next === '\\') { out += '; '; i += 2; continue; }
        if (next === '{' || next === '}' || next === '|' || next === '%' ||
            next === '$' || next === '&' || next === '#' || next === '_') {
          out += next;
          i += 2;
          continue;
        }
        const mapped = SPACE_CMDS[next];
        out += mapped === undefined ? next : mapped;
        i += 2;
        continue;
      }

      let k = i + 1;
      while (k < src.length && /[a-zA-Z]/.test(src[k])) k += 1;
      const name = src.slice(i + 1, k);
      i = k;

      if (GREEK[name]) { out += GREEK[name]; continue; }
      if (SYMBOLS[name]) { out += SYMBOLS[name]; continue; }
      if (FUNCS.includes(name)) { out += name; continue; }
      if (DROP.includes(name)) {
        // \left. / \right. 的 . 是空定界符，不能输出
        if (name === 'left' || name === 'right') {
          let p = i;
          while (src[p] === ' ') p += 1;
          if (src[p] === '.') i = p + 1;
        }
        continue;
      }

      if (TEXT_CMDS.includes(name)) {
        const [arg, p1] = readArg(src, i);
        out += arg;
        i = p1;
        continue;
      }

      if (COMBINING[name]) {
        const [arg, p1] = readArg(src, i);
        const inner = toPlain(arg);
        out += inner ? inner[0] + COMBINING[name] + inner.slice(1) : '';
        i = p1;
        continue;
      }

      if (PASSTHROUGH.includes(name)) {
        const [arg, p1] = readArg(src, i);
        out += toPlain(arg);
        i = p1;
        continue;
      }

      if (name === 'begin' || name === 'end') {
        const [envRaw, p1] = readArg(src, i);
        const env = envRaw.trim();
        i = p1;
        if (name === 'begin') {
          let bodyStart = i;
          if (env === 'array') {
            // 跳过列格式说明 {cccc|c}
            const [spec, p2] = readArg(src, bodyStart);
            if (spec) bodyStart = p2;
          }
          const [body, after] = readEnvBody(src, bodyStart, env);
          out += formatEnv(env, body);
          i = after;
        }
        continue;
      }

      if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
        const [na, p1] = readArg(src, i);
        const [da, p2] = readArg(src, p1);
        const n = toPlain(na);
        const d = toPlain(da);
        out += `${simpleEnough(n) ? n : `(${n})`}/${simpleEnough(d) ? d : `(${d})`}`;
        i = p2;
        continue;
      }

      if (name === 'binom' || name === 'dbinom') {
        const [na, p1] = readArg(src, i);
        const [da, p2] = readArg(src, p1);
        out += `C(${toPlain(na)},${toPlain(da)})`;
        i = p2;
        continue;
      }

      if (name === 'sqrt') {
        const [order, p1] = readOptional(src, i);
        const [arg, p2] = readArg(src, p1);
        const inner = toPlain(arg);
        const prefix = order ? (mapAll(toPlain(order), SUP) || `^(${toPlain(order)})`) : '';
        out += `${prefix}√${simpleEnough(inner) ? inner : `(${inner})`}`;
        i = p2;
        continue;
      }

      if (name === 'rule') {
        const [, p1] = readArg(src, i);
        const [, p2] = readArg(src, p1);
        out += '____';
        i = p2;
        continue;
      }

      if (name === 'underline') {
        const [arg, p1] = readArg(src, i);
        const inner = toPlain(arg).trim();
        out += inner ? inner : '____';
        i = p1;
        continue;
      }

      if (name === 'tag') {
        const [arg, p1] = readArg(src, i);
        out += ' (' + toPlain(arg).trim() + ')';
        i = p1;
        continue;
      }

      if (name === 'substack') {
        const [arg, p1] = readArg(src, i);
        out += splitTop(arg, 'row').map((r) => toPlain(r).trim()).filter(Boolean).join(', ');
        i = p1;
        continue;
      }

      if (name === 'stackrel' || name === 'overset' || name === 'underset') {
        const [top, p1] = readArg(src, i);
        const [base, p2] = readArg(src, p1);
        out += toPlain(base) + '[' + toPlain(top).trim() + ']';
        i = p2;
        continue;
      }

      if (name === 'xrightarrow' || name === 'xlongequal') {
        const [below, p1] = readOptional(src, i);
        const [above, p2] = readArg(src, p1);
        const label = toPlain(above).trim();
        if (name === 'xlongequal') out += label ? '=[' + label + ']' : '=';
        else out += '→' + (label ? '[' + label + ']' : '');
        if (below) out += '_[' + toPlain(below).trim() + ']';
        i = p2;
        continue;
      }

      if (name === 'pmod') {
        const [arg, p1] = readArg(src, i);
        out += ' (mod ' + toPlain(arg).trim() + ')';
        i = p1;
        continue;
      }

      if (name === 'not') {
        const [arg, p1] = readArg(src, i);
        const inner = toPlain(arg).trim();
        const NOT_MAP = { '∈': '∉', '=': '≠', '≡': '≢', '⊂': '⊄', '→': '↛', '∼': '≁', '≈': '≉' };
        out += NOT_MAP[inner] || ('¬' + inner);
        i = p1;
        continue;
      }

      // 未知命令：丢掉反斜杠，保留名字（比原样输出反斜杠可读）
      out += name;
      continue;
    }

    if (c === '^' || c === '_') {
      const [arg, p1] = readArg(src, i + 1);
      const inner = toPlain(arg);
      const table = c === '^' ? SUP : SUB;
      const mapped = mapAll(inner.trim(), table);
      if (mapped) out += mapped;
      else if (inner.trim().length === 1) out += c + inner.trim();
      else out += `${c === '^' ? '^' : '_'}(${inner})`;
      i = p1;
      continue;
    }

    if (c === '{' || c === '}') { i += 1; continue; }
    if (c === '&') { out += '  '; i += 1; continue; }
    if (c === '~') { out += ' '; i += 1; continue; }
    if (c === '-') { out += '−'; i += 1; continue; }

    out += c;
    i += 1;
  }
  return out;
}

function formatEnv(env, body) {
  const rows = splitTop(body, 'row')
    .map((r) => r.replace(/\\hline/g, '').trim())
    .filter((r) => r !== '');
  const cells = rows.map((r) => splitTop(r, '&').map((c) => toPlain(c).trim()));
  if (MATRIX_ENVS[env]) {
    const [open, close] = MATRIX_ENVS[env];
    return open + cells.map((r) => r.join(', ')).join('; ') + close;
  }
  if (env === 'cases') {
    // cases 的写法是「表达式, & 条件」，按行内空格拼接，避免出现 ",,"
    return '{' + cells.map((r) => r.join(' ')).join('; ') + '}';
  }
  if (env === 'array') {
    const clean = cells.map((r) => r.map((c) => c.replace(/[,，]\s*$/, '')).join(', '));
    return clean.join('; ');
  }
  if (env === 'aligned' || env === 'align' || env === 'align*' || env === 'gathered') {
    return cells.map((r) => r.join(' ')).join('; ');
  }
  return cells.map((r) => r.join(', ')).join('; ');
}

const MATH_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$]+?)\$/g;

/** 把含 $...$ / $$...$$ / \(...\) / \[...\] 的文本转成可读纯文本。 */
function texToPlain(text) {
  if (!text) return '';
  const converted = String(text).replace(MATH_RE, (m, d, b, p, inline) => {
    const body = d !== undefined ? d : b !== undefined ? b : p !== undefined ? p : inline;
    return toPlain(body);
  });
  return converted
    .replace(/\\([_*$%#&{}])/g, '$1') // Markdown 转义：\_ \* 等
    .replace(/\\ /g, ' ') // 行内公式外的 TeX 空格
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { texToPlain, toPlain };
