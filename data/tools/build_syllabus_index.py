#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
按「大纲 → 章 → 考点 → 真题」建立索引。

输入（data/external/）：
  all_questions.json  2185 题，每题 kps=[{part, chapter, kp, rel}]
  syllabus.json       三卷各自的大纲原子考点表 {卷: [{part, chapter, kp}]}

输出（data/external/）：
  syllabus-index.json   卷 → 科目 → 章 → 原子考点 → 题列表
  syllabus-index.log    每一条人工映射的命中数，供复核

约束（与仓库硬约束一致）：
  * 题 ↔ 考点只做「名字对齐」，不改写题目本身的考点归属；
  * 所有非精确匹配都必须走下方显式映射表，不做模糊匹配、不让模型猜；
  * 占位考点「核心考点与基本概念」按题干关键词规则落到具体原子，规则由人工逐题审读后制定，
    每条命中都写进 log，可逐条回溯。
"""
import json, re, sys, os
from collections import OrderedDict, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
EXTERNAL = os.path.join(os.path.dirname(HERE), 'external')
Q = json.load(open(os.path.join(EXTERNAL, 'all_questions.json'), encoding='utf-8'))
SYL = json.load(open(os.path.join(EXTERNAL, 'syllabus.json'), encoding='utf-8'))

PAPERS = ['数学一', '数学二', '数学三']
VOL = {'数学一': '1', '数学二': '2', '数学三': '3'}

# syllabus 精确集合 & 有序结构
SSET = {p: {(x['part'], x['chapter'], x['kp']) for x in SYL[p]} for p in PAPERS}

# ---------------------------------------------------------------------------
# 1) 章号归一：题目 kps 里用了数一编号的章名 → 本卷大纲章名（章名对、序号错）
#    key = (卷, part, 错误章名)  value = 本卷正确章名
# ---------------------------------------------------------------------------
CHAP_FIX = {
    ('数学二', '高等数学', '八、常微分方程'): '五、常微分方程',
    ('数学二', '高等数学', '六、多元函数积分学'): '四、多元函数微积分学',
    ('数学二', '高等数学', '六、常微分方程与差分方程'): '五、常微分方程',
    ('数学三', '高等数学', '七、无穷级数'): '五、无穷级数',
    ('数学三', '高等数学', '八、常微分方程'): '六、常微分方程与差分方程',
    ('数学三', '高等数学', '五、常微分方程'): '六、常微分方程与差分方程',
    ('数学三', '高等数学', '六、多元函数积分学'): '四、多元函数微积分学',
    ('数学三', '概率论与数理统计', '三、多维随机变量及其分布'): '三、多维随机变量的分布',
    ('数学二', '高等数学', '多元函数积分学'): '四、多元函数微积分学',   # 无编号占位章，下面按 kp 再分
    ('数学二', '高等数学', '多元函数微分学'): '四、多元函数微积分学',
    ('数学二', '高等数学', '五、多元函数微分学'): '四、多元函数微积分学',
    ('数学三', '高等数学', '多元函数积分学'): '四、多元函数微积分学',
    ('数学三', '高等数学', '多元函数微分学'): '四、多元函数微积分学',
}

# ---------------------------------------------------------------------------
# 2) 考点名微差：章名归一后仍不在大纲里的 kp 名 → 本卷大纲原子名
#    key = (卷, part, 正确章名, 源 kp 名)  value = 大纲 kp 名
#    逐条人工指定，依据：同章同义、仅措辞/括号/连词差异
# ---------------------------------------------------------------------------
KP_FIX = {
    # —— 数二 · 一元函数微分学：源名少「参数方程」，数二大纲原文含 ——
    ('数学二', '高等数学', '二、一元函数微分学', '复合函数、反函数和隐函数的微分法'):
        '复合函数、反函数、隐函数以及参数方程所确定的函数的微分法',
    # —— 数三 · 一元函数微分学：源名多了「参数方程」，数三大纲原文无 ——
    ('数学三', '高等数学', '二、一元函数微分学', '复合函数、反函数、隐函数以及参数方程所确定的函数的微分法'):
        '复合函数、反函数和隐函数的微分法',
    ('数学二', '高等数学', '二、一元函数微分学', '平面曲线的切线与法线'): '平面曲线的切线和法线',
    # —— 数二 · 多元：大纲把偏导与全微分并为一条 ——
    ('数学二', '高等数学', '四、多元函数微积分学', '多元函数的偏导数和全微分'):
        '多元函数的偏导数和全微分',
    # —— 实对称矩阵：数二大纲用「及其」，数三用「及」；源数据两卷互有混用，按卷分别对齐 ——
    ('数学三', '线性代数', '五、矩阵的特征值和特征向量', '实对称矩阵的特征值、特征向量及其相似对角矩阵'):
        '实对称矩阵的特征值和特征向量及相似对角矩阵',
    ('数学二', '线性代数', '五、矩阵的特征值和特征向量', '实对称矩阵的特征值、特征向量及相似对角矩阵'):
        '实对称矩阵的特征值、特征向量及其相似对角矩阵',
    ('数学二', '线性代数', '五、矩阵的特征值和特征向量', '实对称矩阵的特征值和特征向量及相似对角矩阵'):
        '实对称矩阵的特征值、特征向量及其相似对角矩阵',
    # —— 数三 · 概率 ——
    ('数学三', '概率论与数理统计', '七、参数估计', '估计量与估计值'): '估计量和估计值',
    # —— 数二 · 常微分方程：大纲把二阶齐次与非齐次拆成两条，源名合写；主考点归齐次 ——
    ('数学二', '高等数学', '五、常微分方程', '二阶常系数齐次线性微分方程及简单的非齐次线性微分方程'):
        '二阶常系数齐次线性微分方程',
    # —— 数二 · 多元：源名用了数一的「二重积分与三重积分…」长名，数二大纲只有二重积分 ——
    ('数学二', '高等数学', '四、多元函数微积分学', '二重积分与三重积分的概念、性质、计算和应用'):
        '二重积分的概念、基本性质和计算',
    ('数学三', '高等数学', '四、多元函数微积分学', '二重积分与三重积分的概念、性质、计算和应用'):
        '二重积分的概念、基本性质和计算',
    # —— 数二 · 多元：源章名「五、多元函数微分学」是数一编号，CHAP_FIX 归到「四」后原子名一致 ——
    # —— 数二 · 欧拉方程：数二大纲无此条（数一独有）。id=1014 为一/二卷共用题，题干 y''-4y=e^{2x}
    #    实为二阶常系数非齐次线性微分方程，源标签沿用数一写法；在数二卷按题干归位 ——
    ('数学二', '高等数学', '五、常微分方程', '欧拉（Euler）方程'):
        '简单的二阶常系数非齐次线性微分方程',
}

# ---------------------------------------------------------------------------
# 3) 占位考点「核心考点与基本概念」：数二/数三「四、多元函数微积分学」专用
#    源数据未往下拆。按题干关键词人工规则落到具体原子。规则按优先级自上而下，
#    每条命中记 rule 名，写进 log。
#    —— 规则制定依据：逐题审读 72 道题干；二重积分题干含 ∬ / d x d y / 二重积分 / 交换积分次序；
#       极值题含「极值」「最大值」；其余为偏导/全微分/复合/隐函数求导。
# ---------------------------------------------------------------------------
PLACEHOLDER = '核心考点与基本概念'

# ---------------------------------------------------------------------------
# 4) 源标签「兜底桶」：这些考点在源题库里被当作默认标签使用，挂了大量跨章题
#    （例：数一「函数的概念及表示法」125 题里含极限/积分/级数/线代/概率，
#      其中 76 题方法码为 GS01-M01 —— 该域第一个方法码，典型默认值）。
#    处理原则：**不改写、不猜题**。按原标签挂载，但标 bucket=True 并在界面置顶警示，
#    由用户决定是否人工重标。判定依据写死在此，不靠运行时启发式。
# ---------------------------------------------------------------------------
BUCKETS = {
    ('数学一', '高等数学', '一、函数、极限、连续', '函数的概念及表示法'),
    ('数学二', '高等数学', '一、函数、极限、连续', '函数的概念及表示法'),
    ('数学三', '高等数学', '一、函数、极限、连续', '函数的概念及表示法'),
    ('数学二', '高等数学', '一、函数、极限、连续', '复合函数、反函数、分段函数和隐函数'),
    ('数学三', '高等数学', '一、函数、极限、连续', '复合函数、反函数、分段函数和隐函数'),
    ('数学一', '高等数学', '一、函数、极限、连续', '复合函数、反函数、分段函数和隐函数'),
    ('数学二', '高等数学', '五、常微分方程', '常微分方程的基本概念'),
}

def _strip_tex(s):
    return re.sub(r'\s+', ' ', s or '')

def _trunc_stem(s, n=120):
    """截断题干到 n 字，但保证不切断 $...$ 公式段：
    截断点落在奇数个 $ 之后时，回退到最后一个成对 $ 的位置。"""
    s = _strip_tex(s)
    if len(s) <= n:
        return s
    head = s[:n]
    if head.count('$') % 2 == 1:
        # 截断点落在公式内部：优先回退到最后一个闭合 $ 之后；
        # 若整段就是一个公式（首个 $ 在开头），则不截断，完整显示（源题干本身很短）
        k = head.rfind('$')
        if k > 0:
            return head[:k].rstrip() + '…'
        return s
    return head.rstrip() + '…'

def classify_placeholder(paper, stem, options):
    """返回 (大纲 kp 名, rule 名)。只处理数二/数三「四、多元函数微积分学」。"""
    s = _strip_tex(stem)
    so = json.dumps(options or {}, ensure_ascii=False)
    text = s + ' ' + so
    is_double = (
        '\\iint' in text or '二重积分' in text or '交换积分次序' in text
        or ('\\mathrm{d} x' in text and '\\mathrm{d} y' in text and '\\int' in text)
        or ('积分' in text and 'D' in text and ('区域' in text or '围成' in text))
    )
    if is_double:
        if paper == '数学三' and ('无界' in text or '+\\infty' in text or '反常' in text):
            return '无界区域上简单的反常二重积分', 'placeholder:二重积分·反常/无界'
        return '二重积分的概念、基本性质和计算', 'placeholder:二重积分'
    if any(k in text for k in ['极值', '最大值', '最小值', '条件极值']):
        return '多元函数的极值和条件极值、最大值和最小值', 'placeholder:极值'
    if '全微分' in text or '\\mathrm{d} z' in text or '\\mathrm{d} u' in text or '\\mathrm{d} f' in text:
        if paper == '数学三':
            return '全微分', 'placeholder:全微分'
        return '多元函数的偏导数和全微分', 'placeholder:全微分'
    if paper == '数学三':
        # 数三大纲把偏导数单列、复合/隐函数求导单列
        if any(k in text for k in ['所确定', '确定的隐函数', '由方程', '隐函数', 'f\\left(', 'f\\left(', 'f(', 'f(u', 'f\\big', 'f\\Big']):
            return '多元复合函数的求导法与隐函数求导法', 'placeholder:复合/隐函数求导'
        return '多元函数偏导数的概念与计算', 'placeholder:偏导数'
    return '多元复合函数、隐函数的求导法', 'placeholder:复合/隐函数求导'

# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# 5) 题干关键词「兼考」补挂层
#    背景：源题库 kps 在概率统计部分大面积漏标——实测「最大似然」21 题题干命中
#    但仅 11 题挂了对应标签；「矩估计」「无偏」标签命中为 0；「相关系数」18 中仅 2。
#    原则：**不改原标签、不删题**，只按题干字面再挂一次，标 extra=True，
#    界面单独标识「兼考」，可一键关闭，与源标签计数分开显示。
#    只收录「一条关键词唯一对应一个原子」的规则；凡同关键词对应多个原子
#    （曲率→弧微分/曲率概念/曲率圆；傅里叶→系数/狄利克雷/展开；差分方程→概念/通解/一阶）
#    一律不收，避免替用户猜，留作人工复核项。
# ---------------------------------------------------------------------------
SUPPLEMENT = [
    {'re': r'最大似然', 'label': '最大似然',
     'papers': {'数学一', '数学三'}, 'part': '概率论与数理统计', 'chapter': '七、参数估计', 'kp': '最大似然估计法'},
    {'re': r'矩估计', 'label': '矩估计',
     'papers': {'数学一', '数学三'}, 'part': '概率论与数理统计', 'chapter': '七、参数估计', 'kp': '矩估计法'},
    {'re': r'无偏', 'label': '无偏性',
     'papers': {'数学一'}, 'part': '概率论与数理统计', 'chapter': '七、参数估计', 'kp': '估计量的评选标准'},
    {'re': r'区间估计|置信区间', 'label': '区间估计',
     'papers': {'数学一'}, 'part': '概率论与数理统计', 'chapter': '七、参数估计', 'kp': '区间估计的概念'},
    {'re': r'假设检验', 'label': '假设检验',
     'papers': {'数学一'}, 'part': '概率论与数理统计', 'chapter': '八、假设检验', 'kp': '显著性检验'},
    {'re': r'相关系数|协方差', 'label': '相关系数/协方差',
     'papers': {'数学一', '数学三'}, 'part': '概率论与数理统计', 'chapter': '四、随机变量的数字特征',
     'kp': None},
    {'re': r'方向导数|梯度', 'label': '方向导数/梯度',
     'papers': {'数学一'}, 'part': '高等数学', 'chapter': '五、多元函数微分学', 'kp': '方向导数和梯度'},
    {'re': r'旋度|散度', 'label': '散度/旋度',
     'papers': {'数学一'}, 'part': '高等数学', 'chapter': '六、多元函数积分学', 'kp': '散度、旋度的概念及计算'},
    {'re': r'二重积分', 'label': '二重积分',
     'papers': {'数学一'}, 'part': '高等数学', 'chapter': '六、多元函数积分学',
     'kp': '二重积分与三重积分的概念、性质、计算和应用'},
    {'re': r'二重积分', 'label': '二重积分',
     'papers': {'数学二', '数学三'}, 'part': '高等数学', 'chapter': '四、多元函数微积分学',
     'kp': '二重积分的概念、基本性质和计算'},
]
# 相关系数/协方差的目标原子名两卷一致，但写法带书名号差异，按卷取实际名
_CORR = {
    '数学一': '矩、协方差、相关系数及其性质',
    '数学三': '矩、协方差、相关系数及其性质',
}

def resolve_supplement(rule, paper):
    """把规则的 kp 解析为该卷大纲里的实际原子名；不存在则返回 None。"""
    kp = rule['kp'] or _CORR.get(paper)
    if not kp:
        return None
    key = (rule['part'], rule['chapter'], kp)
    return key if key in SSET[paper] else None

def resolve(paper, kpobj, stem, options, log):
    """把一条 kp 记录对齐到 paper 的大纲原子。返回 (part, chapter, kp, how) 或 None。"""
    part, chap, kp = kpobj['part'], kpobj['chapter'], kpobj['kp']
    chap0, kp0 = chap, kp
    how = []
    # 1 章号归一
    if (paper, part, chap) in CHAP_FIX:
        chap = CHAP_FIX[(paper, part, chap)]
        how.append('chap')
    # 2 占位考点 → 具体原子
    if kp == PLACEHOLDER:
        kp, rule = classify_placeholder(paper, stem, options)
        how.append(rule)
        key = ('placeholder', paper, kp)
        log[key] += 1
        return (part, chap, kp, rule)
    # 3 名称微差
    if (paper, part, chap, kp) in KP_FIX:
        kp = KP_FIX[(paper, part, chap, kp)]
        how.append('kp')
    # 4 校验落在 syllabus 里
    if (part, chap, kp) in SSET[paper]:
        if how:
            log[('fix', paper, part, chap0, kp0, '->', kp)] += 1
        return (part, chap, kp, '+'.join(how) if how else 'exact')
    return None

def build():
    log = defaultdict(int)
    unresolved = []
    # 结构：按 syllabus 顺序建空树，再往里塞题
    tree = OrderedDict()
    for p in PAPERS:
        tree[p] = OrderedDict()
        for x in SYL[p]:
            part, chap, kp = x['part'], x['chapter'], x['kp']
            tree[p].setdefault(part, OrderedDict())
            tree[p][part].setdefault(chap, OrderedDict())
            tree[p][part][chap].setdefault(kp, {'bucket': (p, part, chap, kp) in BUCKETS, 'qs': []})
    # 多卷题按 papers 分别挂（源数据 indexByPaper 给各卷题号）
    for it in Q:
        stem = it.get('stem', '')
        options = it.get('options', {})
        for p in it['papers']:
            for k in it['kps']:
                r = resolve(p, k, stem, options, log)
                if r is None:
                    unresolved.append((it['id'], p, k['part'], k['chapter'], k['kp']))
                    continue
                part, chap, kp, how = r
                tree[p][part][chap][kp]['qs'].append({
                    'id': it['id'], 'year': it['year'],
                    'no': (it.get('indexByPaper') or {}).get(p, it.get('index')),
                    'type': it['type'], 'diff': it.get('difficulty'),
                    'methods': it.get('methods', []),
                    'stem': _trunc_stem(stem, 160),
                    'via': how if how != 'exact' else '',
                    'shared': len(it['papers']) > 1,
                })
    # ---- 第二遍：题干关键词「兼考」补挂（只增不删，标 extra=True）----
    for it in Q:
        stem_txt = _strip_tex(it.get('stem', ''))
        for rule in SUPPLEMENT:
            if not re.search(rule['re'], stem_txt):
                continue
            for p in it['papers']:
                if p not in rule['papers']:
                    continue
                key = resolve_supplement(rule, p)
                if key is None:
                    continue
                part, chap, kp = key
                lst = tree[p][part][chap][kp]['qs']
                if any(x['id'] == it['id'] for x in lst):
                    continue
                lst.append({
                    'id': it['id'], 'year': it['year'],
                    'no': (it.get('indexByPaper') or {}).get(p, it.get('index')),
                    'type': it['type'], 'diff': it.get('difficulty'),
                    'methods': it.get('methods', []),
                    'stem': _trunc_stem(stem_txt, 160),
                    'via': '兼考:' + rule['label'],
                    'shared': len(it['papers']) > 1,
                    'extra': True,
                })
                log[('supp', p, rule['label'], kp)] += 1
    return tree, log, unresolved

def main():
    tree, log, unresolved = build()
    # 统计
    stats = {}
    for p in PAPERS:
        nq = sum(len([q for q in v['qs'] if not q.get('extra')])
                 for part in tree[p].values() for ch in part.values() for v in ch.values())
        nch = sum(len(chs) for chs in tree[p].values())
        nkp = sum(len(atoms) for chs in tree[p].values() for atoms in chs.values())
        empty_kp = sum(1 for part in tree[p].values() for ch in part.values() for v in ch.values() if not v['qs'])
        nb = sum(1 for part in tree[p].values() for ch in part.values() for v in ch.values() if v['bucket'])
        nbq = sum(len(v['qs']) for part in tree[p].values() for ch in part.values() for v in ch.values() if v['bucket'])
        nextra = sum(1 for part in tree[p].values() for ch in part.values() for v in ch.values()
                     for q in v['qs'] if q.get('extra'))
        stats[p] = {'questions': nq, 'chapters': nch, 'atoms': nkp, 'empty_atoms': empty_kp,
                    'bucket_atoms': nb, 'bucket_questions': nbq, 'extra_entries': nextra}
    out = {'meta': {
        'source': 'data/external',
        'built': '2026-11-30',
        'note': '题→考点只做名字对齐；占位考点与章号错位经显式人工映射表处理，详见 syllabus-index.log',
        'stats': stats,
    }, 'papers': tree}
    json.dump(out, open(os.path.join(EXTERNAL, 'syllabus-index.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    # log
    lines = ['# syllabus-index 映射日志', '',
             f'未映射题数: {len(unresolved)}', '']
    if unresolved:
        for u in unresolved[:200]:
            lines.append('  UNRESOLVED  id=%s  %s  %s | %s | %s' % u)
    lines += ['', '## 占位考点归类命中', '']
    for k, v in sorted(log.items(), key=lambda kv: (str(kv[0][0]), -kv[1])):
        if k[0] == 'placeholder':
            lines.append(f'  [{v:>3}]  {k[1]}  →  {k[2]}')
    lines += ['', '## 题干关键词「兼考」补挂命中', '']
    for k, v in sorted(log.items(), key=lambda kv: (str(kv[0][0]), -kv[1])):
        if k[0] == 'supp':
            lines.append(f'  [{v:>3}]  {k[1]}  {k[2]}  →  {k[3]}')
    lines += ['', '## 章号/名称修正命中', '']
    for k, v in sorted(log.items(), key=lambda kv: (str(kv[0][0]), -kv[1])):
        if k[0] == 'fix':
            _, p, part, c0, k0, _, k1 = k
            lines.append(f'  [{v:>3}]  {p}  {part} | {c0} | {k0}  →  {k1}')
    open(os.path.join(EXTERNAL, 'syllabus-index.log'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print(json.dumps(stats, ensure_ascii=False, indent=1))
    print('unresolved:', len(unresolved))
    for u in unresolved[:30]:
        print('  ', u)

if __name__ == '__main__':
    main()
