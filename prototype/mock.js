/* mock.js — 单一数据源 + 本地数据仓库（localStorage 前缀 aeg.）
   数据结构即未来真实数据模型；换后端时仅替换 Repo 实现与 api.js */

/* ---------- 轻量存储 ---------- */
const Store = {
  get(k, d) { try { const v = localStorage.getItem('aeg.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('aeg.' + k, JSON.stringify(v)); },
};

/* ---------- 种子数据 ---------- */
const DB = {
  settings: { imageMaxWidth: 800, listeningDefault: 2 },

  configs: [
    { id: 'cfg1', name: 'DeepSeek 官方', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyMasked: 'sk-3f9a****c21b', uses: ['chat', 'grade'] },
    { id: 'cfg2', name: '本地 Ollama', base: 'http://localhost:11434/v1', model: 'qwen2.5:14b', keyMasked: '本地服务无需密钥', uses: ['gen'] },
  ],

  papers: [
    {
      id: 'p1', name: '高一物理 · 力学综合测试', stage: '高中', subject: '物理', total: 100, minutes: 45,
      difficulty: '中等', listeningMax: null, hasDraft: false,
      questions: [
        { id: 'q11', no: 1, type: 'single', score: 6, stem: '下列关于惯性说法正确的是（　　）', options: ['物体只有静止时才有惯性', '惯性大小只与质量有关', '速度越大惯性越大', '受力越大惯性越大'] },
        { id: 'q12', no: 2, type: 'fill', score: 8, blanks: 2, stem: '质量为 2kg 的物体在水平面上受 6N 水平拉力做匀速直线运动，则摩擦力为____N；撤去拉力后物体加速度大小为____ m/s²（g=10m/s²，动摩擦因数 0.3）。' },
        {
          id: 'q13', no: 3, type: 'image', score: 6, stem: '如图，物体沿粗糙斜面匀速下滑，请判断斜面对物体的摩擦力方向（　　）',
          figure: { kind: 'incline', caption: '斜面示意图（原型示意图形）' }, options: ['沿斜面向上', '沿斜面向下', '垂直斜面向下', '水平向左']
        },
        { id: 'q14', no: 4, type: 'judge', score: 4, stem: '牛顿第一定律是牛顿第二定律在合外力为零时的特例，因此可以由第二定律推导得出。（　　）' },
        { id: 'q15', no: 5, type: 'subjective', score: 12, stem: '一质量 m=1kg 的小球从高 h=5m 处自由下落，落地后反弹上升的最大高度为 3.2m。求：①小球与地面碰撞过程中动能的损失；②若与地面接触时间为 0.1s，求平均作用力（g=10m/s²，不计空气阻力）。' },
        { id: 'q16', no: 6, type: 'subjective', score: 64, stem: '（计算题）如图所示，传送带以 v=4m/s 顺时针匀速转动，AB 段长 L=10m，与水平面夹角 37°。将质量 m=1kg 的物块无初速放至传送带底端 A，动摩擦因数 μ=0.5，g=10m/s²，sin37°=0.6。求物块从 A 到 B 的时间，并分析全过程的能量转化。' },
      ],
    },
    {
      id: 'p2', name: '初二英语 · 期中自测（含听力）', stage: '初中', subject: '英语', total: 100, minutes: 40,
      difficulty: '较易', listeningMax: 2, hasDraft: true,
      questions: [
        { id: 'q21', no: 1, type: 'listening', score: 10, stem: 'Listen to the short conversation and choose the best answer: Where are the two speakers probably talking?', audioSecs: 8, options: ['In a library.', 'In a restaurant.', 'At a bus stop.', 'In a hospital.'] },
        { id: 'q22', no: 2, type: 'single', score: 10, stem: '— Would you like some more rice?  — ____. I\'m full.', options: ['No, thanks', 'Yes, please', 'I\'d love to', 'That\'s all right'] },
        { id: 'q23', no: 3, type: 'fill', score: 10, blanks: 2, stem: '用所给词的适当形式填空：He ______ (go) to Beijing twice. / Look! The children ______ (swim) in the river.' },
        { id: 'q24', no: 4, type: 'judge', score: 10, stem: '判断正误："She has finished her homework already." 是现在完成时。（对 / 错）' },
        { id: 'q25', no: 5, type: 'subjective', score: 60, stem: '书面表达：以 "My Dream School" 为题写一篇不少于 80 词的短文，内容包括校园环境、课程与你最期待的改变。' },
      ],
    },
    {
      id: 'p3', name: '高二数学 · 圆锥曲线小卷', stage: '高中', subject: '数学', total: 100, minutes: 60, difficulty: '较难', listeningMax: null, hasDraft: false,
      questions: [
        { id: 'q31', no: 1, type: 'single', score: 20, stem: '椭圆 x²/25 + y²/16 = 1 的离心率为（　　）', options: ['3/5', '4/5', '√41/5', '5/√41'] },
        { id: 'q32', no: 2, type: 'fill', score: 20, blanks: 1, stem: '双曲线 x² − y²/3 = 1 的渐近线方程为____。' },
        { id: 'q33', no: 3, type: 'subjective', score: 60, stem: '已知抛物线 y² = 4x，过焦点 F 的直线交抛物线于 A、B 两点，|AB| = 8，求直线 AB 的方程。' },
      ],
    },
    {
      id: 'p4', name: '九年级物理 · 电学基础自测', stage: '初中', subject: '物理', total: 100, minutes: 30, difficulty: '中等', listeningMax: null, hasDraft: false,
      questions: [
        { id: 'q41', no: 1, type: 'single', score: 25, stem: '把标有 "6V 3W" 的灯 L1 和 "6V 6W" 的灯 L2 串联接在 6V 电源上，较亮的灯是（　　）', options: ['L1', 'L2', '一样亮', '都无法发光'] },
        { id: 'q42', no: 2, type: 'judge', score: 25, stem: '家庭电路中，控制电灯的开关应接在零线上。（对 / 错）' },
        { id: 'q43', no: 3, type: 'subjective', score: 50, stem: '（计算）电阻 R1=10Ω 与滑动变阻器 R2 并联接在 12V 电源两端，干路允许最大电流 3A。求 R2 允许的取值范围。' },
      ],
    },
    {
      id: 'p5', name: '高一历史 · 中国古代史测验', stage: '高中', subject: '历史', total: 100, minutes: 30, difficulty: '中等', listeningMax: null, hasDraft: false,
      questions: [
        { id: 'q51', no: 1, type: 'single', score: 25, stem: '科举制正式确立的标志是（　　）', options: ['汉武帝设太学', '隋炀帝设进士科', '唐太宗增加考试科目', '武则天首创武举'] },
        { id: 'q52', no: 2, type: 'fill', score: 25, blanks: 1, stem: '元代实行____制度，对后世行政区划影响深远。' },
        { id: 'q53', no: 3, type: 'subjective', score: 50, stem: '简述宋代商业发展在城市形态上的主要表现（不少于两点）。' },
      ],
    },
    {
      id: 'p6', name: '大学物理 · 电磁学期中模拟', stage: '大学', subject: '物理', total: 100, minutes: 90, difficulty: '难', listeningMax: null, hasDraft: false,
      questions: [
        { id: 'q61', no: 1, type: 'single', score: 20, stem: '真空电容器的两极板间距增大一倍、电荷量保持不变，则极板间场强（　　）', options: ['不变', '减半', '加倍', '变为四分之一'] },
        { id: 'q62', no: 2, type: 'fill', score: 20, blanks: 1, stem: '半径为 R 的均匀带电细圆环，总电量 q，圆心处场强为____。' },
        { id: 'q63', no: 3, type: 'subjective', score: 60, stem: '（计算）无限长直导线通电流 I，一矩形线圈与导线共面，求通过线圈的磁通量。' },
      ],
    },
  ],

  attempts: [
    {
      id: 'a1', paperId: 'p1', date: '2026-11-20 20:15', duration: '41 分 32 秒', total: 82, status: 'graded',
      questions: [
        { qid: 'q11', my: 'B', score: 6, max: 6, standard: 'B（惯性大小只与质量有关）', reason: '答对。惯性是物体的固有属性，仅由质量决定。', history: [] },
        { qid: 'q12', my: '6 / 2', score: 4, max: 8, standard: '6 / 3', reason: '第一空正确（匀速时 f=F=6N）；第二空错误：撤去拉力后仅剩摩擦力 f=μmg=0.3×2×10=6N，a=f/m=3m/s²，你算成 2m/s²。按空均分得 4 分。', history: [] },
        { qid: 'q13', my: 'A', score: 6, max: 6, standard: 'A（沿斜面向上）', reason: '答对。匀速下滑时摩擦力与重力沿斜面分量平衡，方向沿斜面向上。', history: [] },
        { qid: 'q14', my: '对', score: 0, max: 4, standard: '错', reason: '牛顿第一定律是独立定律，描述不受力（或合外力为零）的理想情形，不能由第二定律推导得出，二者逻辑地位不同。', history: [] },
        {
          qid: 'q15', my: '①动能损失 = mgh−mgh′ = 1×10×5 − 1×10×3.2 = 18J；②落地速度 v=10m/s，反弹 v′=8m/s，取向上为正：F−mg = mΔv/Δt，F = 1×18/0.1 + 10 = 190N',
          score: 11, max: 12, standard: '①18J；②190N（过程分：速度计算、动量定理列式、方向讨论各占一定分值）',
          reason: '①正确得满分；②结果正确，但未讨论方向正负号的约定，扣 1 分过程分。',
          history: [{ from: 9, to: 11, why: '②中速度方向约定与动量定理列式正确，过程分应给满（AI 重判）' }]
        },
        { qid: 'q16', my: '（略，作答约 300 字，含受力分析、两段运动与能量守恒讨论）', score: 55, max: 64, standard: '物块先以 a=μg·cos37°−g·sin37°? 注意摩擦力方向判断：v<v 带时 f 沿带向上，a=4m/s² 加速至 4m/s 需 1s 走 2m；之后 f 反向，a=−2m/s²? 需重新核算；全过程能量转化：摩擦生热 Q=f·Δs，电机多做功……（完整参考解析略）', reason: '受力分析与分段运动基本正确，但第二段加速度符号处理有误，能量转化部分缺少摩擦生热的定量表达，扣 9 分。', history: [] },
      ],
    },
    { id: 'a2', paperId: 'p1', date: '2026-11-24 21:02', duration: '44 分 10 秒', total: null, status: 'pending', questions: [] },
  ],

  /* p2 草稿：开始时间用相对偏移，保证演示时总是"刚开了几分钟" */
  draftP2: { answers: { q22: 'A', q24: '对' }, startedOffsetMin: 6, listeningUsed: { q21: 1 } },

  gradingNotes: {
    q11: { scoreRatio: 1, reason: '答对。B 为正确选项。' },
    q21: { scoreRatio: 1, reason: '听力理解正确，答案 A（In a library，对话中提及 borrow books / keep quiet）。' },
    q22: { scoreRatio: 1, reason: '情境交际正确，"No, thanks" 符合 "I\'m full" 语境。' },
    q23: { scoreRatio: 0.5, reason: '第一空 has gone 正确；第二空 are swimming 时态判断错误（原型演示判分）。按空均分。' },
    q24: { scoreRatio: 1, reason: '判断正确，该句为现在完成时。' },
    q25: { scoreRatio: 0.8, reason: '内容覆盖三个要点中的两个，语言基本流畅，有个别拼写错误，词数达标；建议补充具体细节支撑（原型演示判分）。' },
    q31: { scoreRatio: 1, reason: '答对，e=c/a=3/5。' },
    q32: { scoreRatio: 0, reason: '渐近线应为 y=±√3·x，作答遗漏比例系数（原型演示判分）。' },
    q33: { scoreRatio: 0.8, reason: '设线与联立方程正确，弦长公式使用得当；端点验算略欠严谨（原型演示判分）。' },
    generic: { scoreRatio: 0.8, reason: '要点覆盖较全，表述可更严谨（原型演示判分）。' },
  },

  chatSeed: [
    { role: 'user', text: '第 4 题为什么不能由第二定律推导？', ts: '2026-11-21 09:12' },
    { role: 'ai', text: '牛顿第一定律定义了惯性系与"不受力"这一理想参考情形，第二定律只在惯性系中成立；用后者"推导"前者在逻辑上是循环的。考试中记住：第一定律是独立定律，常考判断题就在这里设坑。', ts: '2026-11-21 09:12' },
  ],
};

/* ---------- 数据仓库 Repo ---------- */
const Repo = {
  /* 试卷 */
  removedPapers: () => Store.get('removed', []),
  listPapers() {
    const removed = this.removedPapers();
    const added = Store.get('addedPapers', []);
    return [...DB.papers.filter(p => !removed.includes(p.id)), ...added];
  },
  getPaper(id) { return this.listPapers().find(p => p.id === id) || null; },
  addPaper(p) { const added = Store.get('addedPapers', []); added.push(p); Store.set('addedPapers', added); },
  renamePaper(id, name) {
    const added = Store.get('addedPapers', []); const a = added.find(p => p.id === id);
    if (a) { a.name = name; Store.set('addedPapers', added); }
    const ren = Store.get('renamed', {}); ren[id] = name; Store.set('renamed', ren);
  },
  displayName(paper) {
    if (!paper) return '';
    const ren = Store.get('renamed', {});
    return ren[paper.id] || paper.name;
  },
  deletePaper(id) {
    const removed = this.removedPapers(); if (!removed.includes(id)) { removed.push(id); Store.set('removed', removed); }
    const added = Store.get('addedPapers', []); Store.set('addedPapers', added.filter(p => p.id !== id));
    Store.set('attemptsExtra', this._attemptsRaw().filter(a => a.paperId !== id));
    Store.set('chat.' + id, []);
    Store.remove && Store.remove('draft.' + id);
    localStorage.removeItem('aeg.draft.' + id);
  },

  /* 答卷 */
  _attemptsRaw() { return [...DB.attempts, ...Store.get('attemptsExtra', [])]; },
  listAttempts(paperId) { return this._attemptsRaw().filter(a => a.paperId === paperId); },
  getAttempt(id) { return this._attemptsRaw().find(a => a.id === id) || null; },
  addAttempt(a) { const x = Store.get('attemptsExtra', []); x.push(a); Store.set('attemptsExtra', x); },
  updateAttempt(id, patch) {
    const x = Store.get('attemptsExtra', []); const a = x.find(t => t.id === id);
    if (a) { Object.assign(a, patch); Store.set('attemptsExtra', x); return; }
    /* 种子答卷的更新写入 overlay */
    const ov = Store.get('attemptOverlay', {}); ov[id] = { ...(ov[id] || {}), ...patch }; Store.set('attemptOverlay', ov);
  },
  getAttemptMerged(id) {
    const a = this.getAttempt(id); if (!a) return null;
    const ov = Store.get('attemptOverlay', {}); return ov[id] ? { ...a, ...ov[id] } : a;
  },

  /* 草稿 */
  getDraft(paperId) {
    const stored = Store.get('draft.' + paperId, null);
    if (stored) return stored;
    if (paperId === 'p2') {
      const p = this.getPaper('p2');
      const d = { answers: { ...DB.draftP2.answers }, listeningUsed: { ...DB.draftP2.listeningUsed }, deadline: Date.now() + (p.minutes - DB.draftP2.startedOffsetMin) * 60000, minutes: p.minutes };
      this.saveDraft(paperId, d);
      return d;
    }
    return null;
  },
  saveDraft(paperId, draft) { Store.set('draft.' + paperId, draft); },
  clearDraft(paperId) { localStorage.removeItem('aeg.draft.' + paperId); },

  /* 模型配置 */
  getConfigs() { return Store.get('configs', DB.configs); },
  saveConfigs(list) { Store.set('configs', list); },

  /* 全局设置 */
  getSettings() { return { ...DB.settings, ...Store.get('settings', {}) }; },
  saveSettings(s) { Store.set('settings', s); },

  /* 对话（按试卷归集） */
  getChat(paperId) { if (!paperId) return []; return Store.get('chat.' + paperId, paperId === 'p1' ? DB.chatSeed : []); },
  pushChat(paperId, msg) { const list = this.getChat(paperId); list.push(msg); Store.set('chat.' + paperId, list); },
  clearChat(paperId) { Store.set('chat.' + paperId, []); },

  /* 用途绑定查找（BR-014） */
  configFor(use) { return this.getConfigs().find(c => (c.uses || []).includes(use)) || null; },
};
