#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
给大纲真题索引的每个考点补「考法（标准思路族）+ 知识点（思路要点）」。

数据链（全部仓库现成、人工建好的，不新造）：
  项目大纲 241 原子（mp/data/syllabus.js，按「；」拆）
    → syllabus-kp-map.js 人工映射（188/241）→ 92 真题考点（v2/data/kp.json）
    → 170 篇逐题精讲（v2/data/jj.json）：每篇 brief（主线一句话）+ families（思路族）

两套大纲转录名不一致（项目 241 原子 vs kaoyan-Math-2.0 自带条目），
**不做模糊匹配**：精确同名直接对齐；其余走下方显式 ALIAS 表（逐条人工定，
一条索引条目可对应多条项目原子，如「弧微分/曲率概念/曲率圆」三拆一合）。
对不上的条目如实标 no_family=True，界面显示「暂无思路族」。

输出：syllabus-index.json 每个原子节点新增
  brief   : 该考点主线（来自精讲，可能多篇合并）
  methods : [{n, title, text, kp: 真题考点名}]  考法 = 思路族
  fam_kps : 用到的真题考点名列表（用于溯源）
  no_family: True 表示无思路族
"""
import json, os, re, subprocess
from collections import OrderedDict, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
MP = os.path.join(ROOT, '考研数学第二大脑', 'mp')
V2 = os.path.join(ROOT, '考研数学第二大脑', 'v2', 'data')
EXTERNAL = os.path.join(ROOT, 'data', 'external')

IDX_PATH = os.path.join(EXTERNAL, 'syllabus-index.json')
idx = json.load(open(IDX_PATH, encoding='utf-8'))

# ---- 项目大纲 241 原子 + 映射表（用 node 解析 JS） ----
js = r"""
const m=require('%s/data/syllabus-kp-map.js');
const syl=require('%s/data/syllabus.js');
const out={};
for(const c of syl.chapters){
  let i=0;
  for(const p of c.pointsCommon){ for(const a of p.split('；')){ if(!a.trim())continue; i++;
    out[c.code+'-'+i]={part:c.subjectName,chap:Object.values(c.titles)[0],kp:a.trim(),common:true,exams:c.exams}; } }
  const V={'数一':'S1','数二':'S2','数三':'S3'};
  for(const [vol,arr] of Object.entries(c.pointsByExam)){ let j=0; for(const p of arr){ for(const a of p.split('；')){ if(!a.trim())continue; j++;
    out[c.code+'-'+V[vol]+'-'+j]={part:c.subjectName,chap:c.titles[vol],kp:a.trim(),common:false,vol,exams:[vol]}; } } }
}
console.log(JSON.stringify({atoms:out,map:m}));
""" % (MP, MP)
res = subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True, cwd=MP)
P = json.loads(res.stdout)
ATOMS, KPMAP = P['atoms'], P['map']

JJ = json.load(open(os.path.join(V2, 'jj.json'), encoding='utf-8'))['docs']
KPN = {n['id']: n for n in json.load(open(os.path.join(V2, 'kp.json'), encoding='utf-8'))['nodes']}
JJ_BY_KP = defaultdict(list)
for d in JJ:
    JJ_BY_KP[d['kp']].append(d)

VOL = {'数学一': '1', '数学二': '2', '数学三': '3'}
VOLNAME = {'数学一': '数一', '数学二': '数二', '数学三': '数三'}

# ---------------------------------------------------------------------------
# 显式别名：索引条目名 → 项目原子名列表（逐条人工定，不自动匹配）
# 粒度合并的写多目标；索引转录断词（两条粘成一条）的拆成两个目标
# ---------------------------------------------------------------------------
ALIAS = {
    # —— 极限 ——
    '极限存在的两个准则：单调有界准则和夹逼准则': ['极限存在的两个准则（单调有界准则、夹逼准则）'],
    '函数的左极限和右极限无穷小量和无穷大量的概念及其关系': ['函数的左极限和右极限', '无穷小量和无穷大量的概念及其关系'],
    # —— 微分学（数二把弧微分/曲率/曲率圆拆三条，项目合为一条）——
    '弧微分': ['弧微分、曲率的概念、曲率圆与曲率半径'],
    '曲率的概念': ['弧微分、曲率的概念、曲率圆与曲率半径'],
    '曲率圆与曲率半径': ['弧微分、曲率的概念、曲率圆与曲率半径'],
    # 项目大纲把它们拆成 common「复合函数、反函数、隐函数的微分法」+ 卷专属「参数方程所确定的函数的微分法」
    '复合函数、反函数、隐函数以及参数方程所确定的函数的微分法': [
        '复合函数、反函数、隐函数的微分法', '参数方程所确定的函数的微分法'],
    '复合函数、反函数和隐函数的微分法': ['复合函数、反函数、隐函数的微分法'],
    '多元函数的极值和条件极值': ['多元函数的极值和条件极值、最大值和最小值'],
    '多元函数的最大值、最小值及其简单应用': ['多元函数的极值和条件极值、最大值和最小值'],
    '有界闭区域上多元连续函数的性质': ['有界闭区域上二元连续函数的性质'],
    # —— 空间解析几何 ——
    '球面': ['球面、柱面、旋转曲面'],
    '柱面': ['球面、柱面、旋转曲面'],
    '旋转曲面': ['球面、柱面、旋转曲面'],
    '空间曲线的切线和法平面曲面的切平面和法线': ['空间曲线的切线和法平面', '曲面的切平面和法线'],
    # —— 傅里叶 ——
    '函数的傅里叶（Fourier）系数与傅里叶级数狄利克雷（Dirichlet）定理': ['函数的傅里叶系数与傅里叶级数', '狄利克雷收敛定理'],
    '函数在[-l,l]上的傅里叶级数': ['[-l,l] 上展开为傅里叶级数、[0,l] 上展开为正弦级数与余弦级数'],
    '函数在[0,l]上的正弦级数和余弦级数': ['[-l,l] 上展开为傅里叶级数、[0,l] 上展开为正弦级数与余弦级数'],
    # —— 线代 ——
    '相似矩阵的概念及性质': ['相似变换、相似矩阵的概念及性质'],
    '实对称矩阵的特征值和特征向量及相似对角矩阵': ['实对称矩阵的特征值、特征向量及其相似对角矩阵'],
    '维向量空间的基变换和坐标变换': ['n 维向量空间的基变换和坐标变换'],
    # —— 数理统计（索引拆细，项目合一条）——
    '总体': ['总体、个体、简单随机样本、统计量'],
    '个体': ['总体、个体、简单随机样本、统计量'],
    '简单随机样本': ['总体、个体、简单随机样本、统计量'],
    '统计量': ['总体、个体、简单随机样本、统计量'],
    '样本均值': ['样本均值、样本方差和样本矩'],
    '样本方差和样本矩': ['样本均值、样本方差和样本矩'],
    '经验分布函数样本均值': ['经验分布函数', '样本均值、样本方差和样本矩'],
    'χ²分布': ['χ² 分布、t 分布、F 分布'],
    't分布': ['χ² 分布、t 分布、F 分布'],
    'F分布': ['χ² 分布、t 分布、F 分布'],
    # —— 常微分方程（数三合写）——
    '二阶常系数齐次线性微分方程及简单的非齐次线性微分方程': ['二阶常系数齐次线性微分方程', '简单的二阶常系数非齐次线性微分方程'],
    # —— 数三多元（大纲用词与项目略有差异）——
    # 数三 大纲把「偏导数/复合与隐函数求导/全微分」拆三条，项目合为两条
    '多元函数偏导数的概念与计算': ['多元函数的偏导数和全微分'],
    '多元复合函数的求导法与隐函数求导法': ['多元复合函数、隐函数的求导法'],
    '全微分': ['多元函数的偏导数和全微分'],
    '多维随机变量及其分布函数': ['多维随机变量及其分布（函数）'],
    '常见二维随机变量的分布': ['常用二维随机变量的分布（二维均匀、二维正态）'],
}


def norm(s):
    """字符级归一：去括号内容、去空格、统一连词与顿号。
    只做排版归一，不做语义猜测（如不把「极值」映射到「多元极值」）。"""
    s = re.sub(r'[（(].*?[)）]', '', s)
    s = re.sub(r'\s+', '', s)
    s = s.replace('和', '与').replace('及', '与').replace('跟', '与')
    s = s.replace('、', '，')
    return s


def build_name_index(vol_name):
    """项目原子名 -> [atom_id]，只含该卷可用的（common 或该卷专属）。
    vol_name 用「数一/数二/数三」，与 syllabus.js 的 titles 键一致。"""
    ni = defaultdict(list)
    for aid, a in ATOMS.items():
        if a['common'] or a.get('vol') == vol_name:
            ni[a['kp']].append(aid)
    return ni


def resolve_atoms(paper, entry_kp):
    """索引条目名 -> [atom_id]。精确 → 归一 → ALIAS；都失败返回 []。"""
    vol = VOL[paper]              # '1'/'2'/'3'，用于 KPMAP 的 @卷 语法
    ni = build_name_index(VOLNAME[paper])   # '数一'/'数二'/'数三'，用于 atom.vol
    if entry_kp in ni:
        return ni[entry_kp], 'exact'
    nn = {norm(k): v for k, v in ni.items()}
    if norm(entry_kp) in nn:
        return nn[norm(entry_kp)], 'norm'
    if entry_kp in ALIAS:
        out = []
        for tgt in ALIAS[entry_kp]:
            if tgt in ni:
                out += ni[tgt]
            elif norm(tgt) in nn:
                out += nn[norm(tgt)]
        if out:
            return sorted(set(out)), 'alias'
    return [], 'none'


def kps_for_atoms(atom_ids, paper_vol):
    """原子 -> 真题考点 id（处理 @卷 语法）"""
    out = []
    for aid in atom_ids:
        for ref in KPMAP.get(aid, []):
            if '@' in ref:
                kid, v = ref.split('@')
                if v == paper_vol:
                    out.append(kid)
            else:
                out.append(ref)
    return list(OrderedDict.fromkeys(out))


def split_family_title(text):
    """思路族文本是「标题+正文」粘在一起（源数据无分隔符），切出标题用于展示。
    切点必须落在**公式之外**：优先年份标记 > 句号 > 30 字内且花括号配平、非反斜杠命令中间，
    并尽量停在汉字/引号之后，避免出现 \\dfrac{\\int_{_ 这种残片。"""
    t = text.strip()
    cut = None
    for pat in (r'\d{4}\s*[·年]\s*第', r'[（(]\s*20\d{2}', r'20\d{2}\s*年?\s*第'):
        m = re.search(pat, t)
        if m and 2 <= m.start() <= 60:
            cut = m.start()
            break
    if cut is None:
        m = re.search(r'。', t)
        if m and 3 <= m.start() <= 40:
            cut = m.start()
    if cut is None:
        limit = min(30, len(t))
        best = None
        for i in range(limit, 2, -1):
            pre = t[:i]
            if pre.count('{') != pre.count('}'):
                continue
            if re.search(r'\\[a-zA-Z]*$', pre):
                continue
            if best is None:
                best = i
            # 优先停在汉字或引号之后，读起来才像标题
            if re.match(r'[\u4e00-\u9fff\u3001\u3002\u201d\u2018\u2019\u201c]', t[i - 1]):
                best = i
                break
        cut = best if best else limit
    title = t[:cut].strip('，、 ：:；;')
    body = t[cut:].strip()
    if not title:
        title, body = t[:20], t[20:]
    return title, body or title


CITE_PATS = [re.compile(r'(\d{4})\s*年?\s*[·．.]?\s*第\s*(\d+)\s*题'),
             re.compile(r'(\d{4})\s*[·．]\s*(\d{1,2})(?!\d)')]


def linked_questions(doc, fam):
    """某条思路（考法）对应的真题。只认三种**显式**线索，不做猜测：
      1) 思路正文里点名「2014 第 5 题」「2015·6」；
      2) 该题解析里写「按思路 N」/「思路 N」；
      3) 该题 methods 字段里写「按思路 N」。
    """
    n = fam['n']
    qset = {(q['y'], q['no']): q for q in doc.get('qs', [])}
    hit = set()
    # 1) 正文显式引用
    for pat in CITE_PATS:
        for m in pat.finditer(fam.get('text', '')):
            y, no = int(m.group(1)), int(m.group(2))
            if 1987 <= y <= 2026 and (y, no) in qset:
                hit.add((y, no))
    # 2) 解析 / 3) methods 字段写「按思路 N」
    ref = re.compile(r'思路\s*%d(?![0-9])' % n)
    for key, q in qset.items():
        blob = ' '.join(q.get('methods') or []) + ' ' + (q.get('sol') or '')
        if ref.search(blob):
            hit.add(key)
    return [{'y': y, 'no': no} for (y, no) in sorted(hit)]


def enrich():
    stats = defaultdict(lambda: {'atoms': 0, 'with_family': 0, 'how': defaultdict(int)})
    for paper, parts in idx['papers'].items():
        vol = VOL[paper]
        for part, chaps in parts.items():
            for chap, atoms in chaps.items():
                for entry_kp, node in atoms.items():
                    aids, how = resolve_atoms(paper, entry_kp)
                    kids = kps_for_atoms(aids, vol)
                    docs = []
                    for kid in kids:
                        docs += JJ_BY_KP.get(kid, [])
                    st = stats[paper]
                    st['atoms'] += 1
                    st['how'][how] += 1
                    if not docs:
                        node['brief'] = ''
                        node['methods'] = []
                        node['fam_kps'] = []
                        node['no_family'] = True
                        # 区分原因：名字对不上 / 映射表留空 / 有考点但无精讲
                        if not aids:
                            node['nf_reason'] = 'name'
                        elif not kids:
                            node['nf_reason'] = 'map_empty'
                        else:
                            node['nf_reason'] = 'no_jj'
                        st['how']['nf_' + node['nf_reason']] += 1
                        continue
                    st['with_family'] += 1
                    # brief：多篇合并去重
                    briefs = []
                    for d in docs:
                        if d['brief'] and d['brief'] not in briefs:
                            briefs.append(d['brief'])
                    methods = []
                    seen = set()
                    for d in docs:
                        for f in d['families']:
                            key = (d['kp_name'], f['n'])
                            if key in seen:
                                continue
                            seen.add(key)
                            title, body = split_family_title(f['text'])
                            methods.append({'n': f['n'], 'title': title, 'text': body,
                                            'kp': d['kp_name'], 'vol': d.get('vol'),
                                            'qs': linked_questions(d, f)})
                    node['brief'] = '\n'.join(briefs)
                    node['methods'] = methods
                    node['fam_kps'] = sorted({d['kp_name'] for d in docs})
                    node['no_family'] = False
                    node['link_how'] = how
                    node.pop('nf_reason', None)   # 清掉上一轮可能残留的原因标记
    return stats


if __name__ == '__main__':
    stats = enrich()
    idx['meta']['family_note'] = (
        '考法=170 篇逐题精讲的「标准思路族」（用户本人语料），知识点=思路要点；'
        '经 项目大纲241原子 → syllabus-kp-map.js 人工映射(188/241) → 92真题考点 → 精讲 接入。'
        '两套大纲转录名不一致处走显式 ALIAS 表，未做模糊匹配；无思路族的条目标 no_family。'
    )
    json.dump(idx, open(IDX_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    for p, st in stats.items():
        print(p, 'atoms', st['atoms'], 'with_family', st['with_family'],
              'how', dict(st['how']))
    print('wrote', IDX_PATH)
