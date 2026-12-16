#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 syllabus-index.json 渲染为单文件 HTML（内联 KaTeX），可离线打开。

结构：章 → 【考法组（按真题考点，每条考法只出现一次）】 + 【大纲考点 → 真题】
为什么考法按真题考点分组：精讲语料只覆盖 92 个真题考点，大纲有 241 条，
过去把一份精讲的考法复制到它覆盖的每个大纲考点上（最多 11 行重复），
看起来就成了「按章节汇总」。现在每份考法挂一次，标出它覆盖哪些大纲考点。
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
EXTERNAL = os.path.join(ROOT, 'data', 'external')
KATEX = os.path.join(ROOT, '考研数学第二大脑', 'v2', 'node_modules', 'katex', 'dist')
OUT = os.path.join(ROOT, '设计', '大纲真题索引.html')

idx = json.load(open(os.path.join(EXTERNAL, 'syllabus-index.json'), encoding='utf-8'))
katex_js = open(os.path.join(KATEX, 'katex.min.js'), encoding='utf-8').read()
katex_css = open(os.path.join(KATEX, 'katex.min.css'), encoding='utf-8').read()
data_json = json.dumps(idx, ensure_ascii=False).replace('</', '<\\/')

HTML = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>考研数学 · 大纲真题索引（数一/数二/数三 · 1987–2026）</title>
<style>__KATEX_CSS__
:root{--bg:#fff;--fg:#1f2328;--muted:#6b7280;--line:#e5e7eb;--soft:#f6f8fa;--accent:#534AB7;--accent2:#0F6E56}
*{box-sizing:border-box}
html,body{max-width:100%;overflow-x:hidden}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",Arial,sans-serif}
header{position:sticky;top:0;z-index:20;background:var(--bg);border-bottom:1px solid var(--line);padding:10px 20px}
h1{font-size:15px;font-weight:600;margin:0 0 8px}
h1 small{font-weight:400;color:var(--muted);font-size:12px}
.tabs{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.tab{padding:4px 13px;border:1px solid var(--line);border-radius:999px;background:var(--bg);cursor:pointer;font-size:13px}
.tab.on{background:var(--accent);border-color:var(--accent);color:#fff}
.tab small{opacity:.75;margin-left:4px}
.ctl{margin-left:auto;display:flex;gap:8px;align-items:center;font-size:12px;color:var(--muted);flex-wrap:wrap}
.ctl button{padding:3px 9px;border:1px solid var(--line);border-radius:6px;background:var(--bg);cursor:pointer;font-size:12px}
.ctl input[type=text]{padding:3px 8px;border:1px solid var(--line);border-radius:6px;font-size:12px;width:170px}
.ctl label{display:flex;gap:4px;align-items:center;white-space:nowrap}
main{padding:10px 20px 80px;max-width:1080px;margin:0;width:100%}
.summary{font-size:12px;color:var(--muted);margin-bottom:6px}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:11.5px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:7px;padding:7px 11px;margin-bottom:10px;line-height:1.7}
.legend b{font-weight:500;color:inherit;background:none;padding:0}
.legend b.lg1,.legend b.lg2,.legend b.lg3,.legend b.lg4{display:inline-block;border-radius:9px;padding:0 6px;line-height:16px;margin-right:3px;font-size:10.5px;color:#fff}
.legend .lg1{background:var(--accent)}
.legend .lg2{background:#BA7517}
.legend .lg3{background:var(--accent2);border-radius:5px}
.legend .lg4{background:#D85A30;border-radius:4px}
.part{margin:20px 0 6px;font-weight:600;color:var(--accent)}
.chap{border:1px solid var(--line);border-radius:8px;margin:7px 0}
.chap-h{display:flex;align-items:center;gap:9px;padding:8px 12px;cursor:pointer;user-select:none}
.chap-h:hover{background:var(--soft)}
.tw{width:11px;color:var(--muted);font-size:10px;transition:transform .15s}
.chap.open .tw{transform:rotate(90deg)}
.chap-h .nm{font-weight:600;min-width:0;overflow-wrap:anywhere}
.chap-h .n{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap}
.chap-b{display:none;padding:0 12px 10px 26px}
.chap.open .chap-b{display:block}
.sec{font-size:12px;color:var(--muted);margin:10px 0 3px;font-weight:500;display:flex;align-items:center;gap:7px}
.sec:before{content:"";width:6px;height:6px;border-radius:2px;background:var(--accent2)}
.sec .hint{font-weight:400;color:#9ca3af}
.famg{border:1px solid var(--line);border-left:3px solid var(--accent2);border-radius:0 7px 7px 0;margin:5px 0;background:#fbfdfc}
.famg-h{display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;font-size:13px;min-width:0}
.famg-h:hover{background:#F0FAF6}
.famg-h .twi{width:10px;color:var(--muted);font-size:9px;transition:transform .15s}
.famg.open .famg-h .twi{transform:rotate(90deg)}
.famg-h .nm{font-weight:500;min-width:0;overflow-wrap:anywhere}
.famg-h .m{font-size:10.5px;color:#0F6E56;background:#E1F5EE;border-radius:9px;padding:0 6px;white-space:nowrap}
.famg-h .cov{margin-left:auto;font-size:11px;color:var(--muted);white-space:nowrap}
.famg-b{display:none;padding:0 10px 9px}
.famg.open .famg-b{display:block}
.brief{overflow-wrap:anywhere;background:#F1F5F9;border-left:3px solid #64748B;border-radius:0 6px 6px 0;padding:8px 11px;font-size:12.5px;line-height:1.75;color:#334155;margin:4px 0 6px}
.brief b{color:#1f2328}
ol.fam{margin:0;padding-left:0;list-style:none;counter-reset:m}
ol.fam li{counter-increment:m;border:1px solid var(--line);border-radius:7px;padding:7px 10px 7px 34px;margin:5px 0;position:relative;background:#fff}
ol.fam li:before{content:counter(m);position:absolute;left:9px;top:7px;width:17px;height:17px;line-height:17px;text-align:center;border-radius:50%;background:#E1F5EE;color:#0F6E56;font-size:10.5px;font-weight:600}
ol.fam .t{font-weight:500;display:block;margin-bottom:1px}
ol.fam .x{font-size:12.5px;color:#3f4652;line-height:1.7}
ol.fam .mq{display:inline-block;margin-top:5px;font-size:11px;color:#0F6E56;background:#E1F5EE;border-radius:4px;padding:1px 7px}
ol.fam .mq b{font-weight:600}
ol.fam .mq.none{color:#9ca3af;background:var(--soft)}
.atom{margin:5px 0;border-left:2px solid var(--line);padding-left:9px}
.atom.bucket{border-left-color:#D85A30;background:#FAECE7;border-radius:0 6px 6px 0;padding:5px 8px 5px 9px}
.atom-h{display:flex;align-items:center;gap:7px;cursor:pointer;padding:3px 0;min-width:0;flex-wrap:wrap}
.atom-h:hover .kp{color:var(--accent)}
.atom-h .kp{font-weight:500;min-width:0;overflow-wrap:anywhere;flex:0 1 auto}
.atom-h .cnt{font-size:11px;color:#fff;background:var(--accent);border-radius:9px;padding:0 6px;line-height:16px;flex:none}
.atom-h .cnt.ex{background:#BA7517;font-size:10px}
.atom.empty .cnt{background:#c4c4c4}
.atom.empty .kp{color:#9ca3af;font-weight:400}
.atom-h .yr{font-size:11px;color:var(--muted);white-space:nowrap;flex:none;margin-left:auto}
.famref{font-size:10.5px;color:#0F6E56;background:#E1F5EE;border-radius:3px;padding:1px 5px;cursor:pointer;white-space:nowrap;flex:none}
.famref:hover{background:#9FE1CB}
.atom.bucket .kp:after{content:"⚠ 兜底桶";font-size:10px;color:#993C1D;margin-left:6px;font-weight:400}
.body{display:none;margin:3px 0 8px}
.atom.open .body{display:block}
.qh{font-size:12px;color:var(--muted);margin:6px 0 2px}
.q{padding:6px 8px;border-top:1px dashed var(--line);font-size:13px}
.q.ex{background:#FDF6E7}
.q .meta{display:inline-flex;gap:6px;align-items:center;font-size:11px;color:var(--muted);margin-right:8px;flex-wrap:wrap;max-width:100%}
.q .yr{color:var(--fg);font-weight:600}
.q .ty{background:var(--soft);border-radius:3px;padding:0 5px}
.d1,.d2{color:#6b7280}.d3{color:#854F0B}.d4{color:#993C1D}.d5{color:#A32D2D}
.shared{color:#534AB7;font-size:10px}
.exb{font-size:10px;color:#854F0B;border:0.5px solid #EF9F27;border-radius:3px;padding:0 4px}
.via{font-size:10px;color:var(--muted)}
.nofam{font-size:12px;color:var(--muted);background:var(--soft);border-radius:6px;padding:6px 10px;margin:4px 0}
.foot{font-size:12px;color:var(--muted);margin-top:36px;border-top:1px solid var(--line);padding-top:12px;line-height:1.8}
.katex{font-size:1.02em}
</style>
</head>
<body>
<header>
<h1>考研数学 · 大纲真题索引 <small>章 → 考法（按真题考点）→ 大纲考点 → 真题 · 1987–2026</small></h1>
<div class="tabs" id="tabs"></div>
<div class="ctl">
  <input type="text" id="kw" placeholder="搜题干 / 年份 / 考点 / 考法">
  <label><input type="checkbox" id="incEx" checked>含题干兼考</label>
  <label><input type="checkbox" id="onlyFam">只看有考法</label>
  <label><input type="checkbox" id="hideEmpty" checked>隐藏空考点</label>
  <button id="expAll">全部展开</button>
  <button id="colAll">全部收起</button>
</div>
</header>
<main>
<div class="summary" id="summary"></div>
<div class="legend">
  <span><b class="lg1">34</b> 该大纲考点下的真题数</span>
  <span><b class="lg2">+9</b> 其中 9 道由题干关键词补挂（源题库漏标）</span>
  <span><b class="lg3">考法 5</b> 该考法组有 5 条考法（在章节顶部，按真题考点归组）</span>
  <span><b class="lg4">⚠ 兜底桶</b> 源题库把这个考点当默认标签，题数不代表真实热度</span>
</div>
<div id="tree"></div>
<div class="foot" id="foot"></div>
</main>
<script>__KATEX_JS__</script>
<script>
const IDX = __DATA__;
const PAPERS = ['数学一','数学二','数学三'];
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const escNum = v => esc(Number.isFinite(Number(v)) ? Number(v) : '');
const clampStars = v => Math.max(0, Math.min(5, Math.trunc(Number(v)) || 0));
let cur = '数学一';

const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
function _takeback(o){
  /* 从已输出文本末尾回退一整段数学记号（字母数字、配对括号），用于 ^ _ 前补全底数 */
  let i = o.length;
  while (i > 0) {
    const c = o[i - 1];
    if (/[A-Za-z0-9]/.test(c)) { i--; continue; }
    if (c === ')') {
      let d = 1, j = i - 2;
      while (j >= 0) { if (o[j] === ')') d++; else if (o[j] === '(') { d--; if (!d) { j--; break; } } j--; }
      if (d === 0) { i = j + 1; continue; }
      break;
    }
    break;
  }
  return i;
}
function autoMath(s){
  /* 思路族里 LaTeX 裸写、无 $ 包裹。这里把它包成 $...$：
     1) 以反斜杠命令起头 → 进入数学；
     2) 遇到 ^ 或 _ → 把前面的底数回退进来（f(x)^{g(x)} 这种不含反斜杠的式子）；
     3) 数学片段内按**花括号深度**判断，汉字在花括号外才算正文结束，
        这样 \text{① 证有界（…）} 里的中文不会被切断。 */
  let out = '', cur = '', depth = 0, inMath = false;
  const flush = () => { const t = cur.trim(); if (t) out += '$' + t + '$'; cur = ''; };
  for (const ch of String(s || '')) {
    if (!inMath) {
      if (ch === '\\') { inMath = true; depth = 0; cur = ch; }
      else if (ch === '^' || ch === '_') {
        const i = _takeback(out);
        cur = out.slice(i) + ch; out = out.slice(0, i);
        inMath = true; depth = 0;
      }
      else out += ch;
      continue;
    }
    if (ch === '{') { depth++; cur += ch; }
    else if (ch === '}') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (depth === 0 && CJK.test(ch)) { inMath = false; flush(); out += ch; }
    else {
      cur += ch;
      if (depth === 0 && cur.length > 400) { inMath = false; flush(); }
    }
  }
  flush();
  return out;
}
function fixMath(s){
  // 1) 常见 Unicode 符号 → LaTeX（源文档里混用）
  s = s.replace(/[\u2212\u2013\u2014]/g,'-')
       .replace(/\u221e/g,'\\infty')
       .replace(/\u2264/g,'\\le').replace(/\u2265/g,'\\ge').replace(/\u2260/g,'\\ne')
       .replace(/\u00d7/g,'\\times').replace(/\u00b7/g,'\\cdot')
       .replace(/\u00b1/g,'\\pm').replace(/\u2192/g,'\\to').replace(/\u21d2/g,'\\Rightarrow')
       .replace(/\u03c0/g,'\\pi').replace(/\u03b8/g,'\\theta').replace(/\u03c6/g,'\\varphi');
  // 2) 只修实测存在的粘连：\infty 后紧跟字母（源文档笔误 -\inftyx^{x}）。
  //    不做通用「命令前缀拆分」——那会把 \left 拆成 \le ft、把 \cdots 拆成 \cdot s。
  s = s.replace(/\\infty(?=[a-zA-Z])/g,'\\infty ');
  return s;
}
function renderTex(s){
  let out='', i=0, m; const re=/\$([^$]+)\$/g;
  while((m=re.exec(s))){
    out += esc(s.slice(i,m.index));
    try{ out += katex.renderToString(fixMath(m[1]),{throwOnError:false,displayMode:false}); }
    catch(e){ out += esc(m[1].replace(/\\[a-zA-Z]+/g, t=>t.slice(1))); }
    i = m.index + m[0].length;
  }
  return out + esc(s.slice(i));
}
function rt(s){ return renderTex(autoMath(s)); }

function tabs(){
  const el=$('#tabs'); el.innerHTML='';
  for(const p of PAPERS){
    const st=IDX.meta.stats[p];
    const b=document.createElement('button');
    b.className='tab'+(p===cur?' on':'');
    b.innerHTML=`${esc(p)}<small>${st.chapters}章·${st.questions}题</small>`;
    b.onclick=()=>{cur=p;tabs();tree();};
    el.appendChild(b);
  }
}

let gid=0;
function groupBlock(name, g){
  const d=document.createElement('div');
  d.className='famg'; d.id='g'+(gid++);
  d.innerHTML=`<div class="famg-h"><span class="twi">▶</span><span class="nm">${esc(name)}</span>`+
    `<span class="m">考法 ${g.methods.length}</span>`+
    `<span class="cov">覆盖 ${g.atoms.length} 个大纲考点</span></div>`+
    `<div class="famg-b"></div>`;
  const b=d.querySelector('.famg-b');
  let h='';
  h += `<div class="nofam">此考法组的单位为「真题考点」，精讲语料只到这一层，故一份考法覆盖下列 ${g.atoms.length} 个大纲考点：${esc(g.atoms.join('、'))}</div>`;
  if(g.brief) h += `<div class="brief"><b>主线 · </b>${rt(g.brief)}</div>`;
  if(g.methods.length){
    h += '<ol class="fam">';
    for(const m of g.methods){
      const qs = m.qs || [];
      const qline = qs.length
        ? `<span class="mq">对应真题 ${qs.map(q=>`<b>${escNum(q.y)}</b>·${escNum(q.no)}`).join('、')}</span>`
        : `<span class="mq none">该考法在精讲中未逐条标注真题</span>`;
      h += `<li><span class="t">${rt(m.title)}</span><span class="x">${rt(m.text)}</span>${qline}</li>`;
    }
    h += '</ol>';
  }
  b.innerHTML=h;
  d.querySelector('.famg-h').onclick=()=>d.classList.toggle('open');
  return d;
}

function tree(){
  const hideEmpty=$('#hideEmpty').checked, incEx=$('#incEx').checked, onlyFam=$('#onlyFam').checked;
  const kw=$('#kw').value.trim().toLowerCase();
  const P=IDX.papers[cur], st=IDX.meta.stats[cur];
  $('#summary').innerHTML = `${esc(cur)} · ${st.chapters} 章 · ${st.atoms} 个大纲考点 · <b>${st.questions}</b> 道真题 · ${st.atoms-st.empty_atoms} 个有题 / ${st.empty_atoms} 个未出题` +
    (st.extra_entries?` · <span style="color:#854F0B">另 ${st.extra_entries} 条题干兼考</span>`:'');
  const root=$('#tree'); root.innerHTML='';
  gid=0;
  let nGroup=0, nMethod=0;
  for(const [part,chaps] of Object.entries(P)){
    const ph=document.createElement('div'); ph.className='part'; ph.textContent=part; root.appendChild(ph);
    for(const [chap,atoms] of Object.entries(chaps)){
      const rows=[]; let cnt=0;
      for(const [kp,node] of Object.entries(atoms)){
        if(onlyFam && (!node.fam_kps || !node.fam_kps.length)) continue;
        let qs = incEx ? node.qs : node.qs.filter(q=>!q.extra);
        if(kw){
          const hitKp = kp.toLowerCase().includes(kw);
          const hitFam = (node.methods||[]).some(m=>(m.title+m.text).toLowerCase().includes(kw)) ||
                         (node.fam_kps||[]).some(d=>d.toLowerCase().includes(kw));
          qs = qs.filter(q=> hitKp||hitFam||(q.year+'').includes(kw)||q.stem.toLowerCase().includes(kw));
          if(!hitKp && !hitFam && !qs.length) continue;
        }
        cnt += qs.length;
        rows.push([kp,node,qs]);
      }
      const shown=rows.filter(r=>!hideEmpty || r[2].length);
      if(!shown.length) continue;

      // —— 先按「真题考点」归组，一份考法只出现一次 ——
      const groups=new Map();
      for(const [kp,node] of shown){
        for(const d of (node.fam_kps||[])){
          if(!groups.has(d)) groups.set(d,{methods:[],brief:'',atoms:[]});
          const g=groups.get(d);
          if(!g.atoms.includes(kp)) g.atoms.push(kp);
          if(!g.methods.length){
            const own=(node.methods||[]).filter(m=>m.kp===d);
            g.methods = own.length?own:(node.methods||[]);
            if((node.fam_kps||[]).length===1) g.brief=node.brief||'';
          }
        }
      }

      const c=document.createElement('div'); c.className='chap';
      const ys=rows.flatMap(r=>r[2].map(q=>q.year));
      c.innerHTML=`<div class="chap-h"><span class="tw">▶</span><span class="nm">${esc(chap)}</span>`+
        `<span class="n">${cnt} 题${ys.length?' · '+Math.min(...ys)+'–'+Math.max(...ys):''}${groups.size?' · '+groups.size+' 组考法':''}</span></div><div class="chap-b"></div>`;
      c.querySelector('.chap-h').onclick=()=>c.classList.toggle('open');
      const body=c.querySelector('.chap-b');

      if(groups.size){
        const sec=document.createElement('div'); sec.className='sec';
        sec.innerHTML=`本章考法 <span class="hint">按真题考点归组，每组只出现一次 · 共 ${groups.size} 组</span>`;
        body.appendChild(sec);
        for(const [name,g] of groups){
          body.appendChild(groupBlock(name,g));
          nGroup++; nMethod += g.methods.length;
        }
      }

      const sec2=document.createElement('div'); sec2.className='sec';
      sec2.innerHTML=`大纲考点 <span class="hint">点开看该考点下的真题</span>`;
      body.appendChild(sec2);

      for(const [kp,node,qs] of shown){
        const raw = incEx ? node.qs.length : node.qs.filter(q=>!q.extra).length;
        const a=document.createElement('div');
        a.className='atom'+(raw?'':' empty')+(node.bucket?' bucket':'');
        const nEx=qs.filter(q=>q.extra).length;
        const refs=(node.fam_kps||[]).map(d=>({d})).map(o=>{
          const gi=[...groups.keys()].indexOf(o.d);
          return `<span class="famref" data-g="g">考法·${esc(o.d)}</span>`;
        }).join('');
        const yrs=qs.map(q=>q.year);
        a.innerHTML=`<div class="atom-h"><span class="cnt">${qs.length}</span>`+
          (nEx?`<span class="cnt ex" title="其中 ${nEx} 道由题干关键词补挂">+${nEx}</span>`:'')+
          `<span class="kp">${esc(kp)}</span>${refs}`+
          `<span class="yr">${yrs.length?Math.min(...yrs)+'–'+Math.max(...yrs):''}</span></div><div class="body"></div>`;
        // 绑定考法跳转
        if(groups.size){
          const keys=[...groups.keys()];
          a.querySelectorAll('.famref').forEach((el,i)=>{
            const d=(node.fam_kps||[])[i];
            el.onclick=e=>{
              e.stopPropagation();
              const target=[...body.querySelectorAll('.famg')].find(x=>x.querySelector('.famg-h .nm').textContent===d);
              if(target){ target.classList.add('open'); target.scrollIntoView({block:'center'}); }
            };
          });
        }
        const bodyEl=a.querySelector('.body');
        let built=false;
        a.querySelector('.atom-h').onclick=()=>{
          a.classList.toggle('open');
          if(a.classList.contains('open') && !built){
            built=true;
            if(qs.length){
              const qh=document.createElement('div'); qh.className='qh';
              qh.textContent=`真题 · ${qs.length} 道`; bodyEl.appendChild(qh);
              for(const q of [...qs].sort((x,y)=>y.year-x.year||x.no-y.no)){
                const d=document.createElement('div'); d.className='q'+(q.extra?' ex':'');
                const exb=q.extra?`<span class="exb" title="题干关键词命中，源标签未挂此考点">兼</span>`:'';
                const via=q.via?`<span class="via">↳ ${esc(q.via.replace('placeholder:','').replace('兼考:','兼考·'))}</span>`:'';
                const sh=q.shared?`<span class="shared" title="多卷共用题">共</span>`:'';
                const stars=clampStars(q.diff);
                d.innerHTML=`<span class="meta">${exb}<span class="yr">${escNum(q.year)}</span>第 ${escNum(q.no)} 题<span class="ty">${esc(q.type)}</span><span class="d${stars}">${'★'.repeat(stars)}</span>${sh}${via}</span><span>${renderTex(q.stem)}</span>`;
                bodyEl.appendChild(d);
              }
            } else {
              bodyEl.innerHTML='<div class="nofam">该考点在 1987–2026 真题中没有直接出题。</div>';
            }
          }
        };
        body.appendChild(a);
      }
      root.appendChild(c);
    }
  }
  $('#foot').innerHTML = `当前视图：${nGroup} 组考法，合计 ${nMethod} 条思路族。<br>
  <b>考法的单位是「真题考点」，不是章节，也不是大纲条目。</b>精讲语料只覆盖 92 个真题考点；大纲有 241 条，粒度更细。因此一份考法会覆盖同一章下的多个大纲考点（分组标题右侧标明「覆盖 N 个大纲考点」），我把每份考法只挂一次，大纲考点行用绿色「考法·X」跳转，不再逐行重复。<br>
  <b>口径：</b>章节与考点按各卷官方大纲原文；真题按题库 <code>kps</code> 标签对齐；考法与知识点取自 170 篇逐题精讲的「标准思路族」，经「项目大纲原子 → 人工映射表(188/241) → 92 真题考点 → 精讲」接入，两套大纲转录名不一致处走显式别名表，未做模糊匹配。<br>
  <b>「+N」</b>为题干关键词补挂（源题库概率统计部分漏标，如「矩估计」「无偏性」源标签命中为 0），不改原标签、不删题，可关闭。<b>⚠ 兜底桶</b>表示该考点在源题库被当默认标签用，题数不代表真实热度。<br>
  <b>考法编号</b>是本组内的顺序号，不是精讲原文的「思路 1/2/3」。难度 ★ 为源题库标注。<br>
  <b>考法下的「对应真题」只认三种显式线索</b>：① 思路正文点名（如「2014 第 5 题」）；② 该题解析写「按思路 N」；③ 题目的 methods 字段写「按思路 N」。三类合并后覆盖约 35% 的考法条目，未标注的不猜，直接写「未逐条标注真题」。`;
}

$('#kw').oninput=tree; $('#hideEmpty').onchange=tree; $('#incEx').onchange=tree; $('#onlyFam').onchange=tree;
$('#expAll').onclick=()=>{document.querySelectorAll('.chap').forEach(e=>e.classList.add('open'));document.querySelectorAll('.famg').forEach(e=>e.classList.add('open'));document.querySelectorAll('.atom').forEach(e=>{if(!e.classList.contains('open'))e.querySelector('.atom-h').click();});};
$('#colAll').onclick=()=>document.querySelectorAll('.chap,.atom,.famg').forEach(e=>e.classList.remove('open'));
tabs(); tree();
</script>
</body>
</html>'''

out = (HTML.replace('__KATEX_CSS__', katex_css)
           .replace('__KATEX_JS__', katex_js)
           .replace('__DATA__', data_json))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w', encoding='utf-8').write(out)
print('wrote', OUT, round(os.path.getsize(OUT)/1e6, 2), 'MB')
