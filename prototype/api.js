/* api.js — 异步 stub 层：签名即未来真实 API，内部返回 mock + 模拟延迟。
   TODO 注释标明未来替换点；换真实后端时逐个替换实现即可 */

const delay = (ms) => new Promise(r => setTimeout(r, ms));

const api = {
  /* 出卷：对话式生成（定参 → 框架 → 题目 → 核验 → 保存） */
  async chatMessage(history) {
    // TODO: replace with fetch('/api/generate/chat', {method:'POST', body:{history}}) → {reply}
    await delay(900);
    return { reply: null }; /* 由调用方按脚本推进，见 generate.js */
  },

  async generateFramework() {
    // TODO: replace with fetch('/api/generate/framework', {method:'POST'}) → {framework}
    await delay(1400);
    return {
      framework: {
        rows: [
          { section: '一、听力理解', qtype: '听力选择', count: 1, score: 10 },
          { section: '二、单项选择', qtype: '单选 + 判断', count: 2, score: 20 },
          { section: '三、词汇运用', qtype: '填空', count: 1, score: 10 },
          { section: '四、书面表达', qtype: '主观题', count: 1, score: 60 },
        ],
        total: 100,
      },
    };
  },

  async generateQuestions() {
    // TODO: replace with fetch('/api/generate/questions', {method:'POST'}) → {paperId}
    await delay(1600);
    return { ok: true };
  },

  async verifyPaper(round) {
    // TODO: replace with fetch('/api/generate/verify', {method:'POST', body:{round}}) → {pass, issues}
    await delay(1300);
    return { pass: true, round, issues: [] };
  },

  /* 判分 */
  async gradeAttempt(paperId, questions) {
    // TODO: replace with fetch('/api/grade', {method:'POST', body:{paperId, questions}})
    //      → {results:[{qid,score,standard,reason}], total}
    await delay(2400);
    const notes = DB.gradingNotes;
    let total = 0;
    const results = questions.map(q => {
      const note = notes[q.id] || notes.generic;
      const score = Math.round(q.score * note.scoreRatio * 10) / 10;
      total += score;
      return { qid: q.id, score, max: q.score, standard: note.standard || '（参考答案见解析）', reason: note.reason };
    });
    return { results, total: Math.round(total * 10) / 10 };
  },

  /* AI 对话（全局抽屉） */
  async askAI(prompt, mode) {
    // TODO: replace with fetch('/api/chat', {method:'POST', body:{prompt, mode, context}})
    await delay(700 + Math.random() * 500);
    const p = (prompt || '').toLowerCase();
    if (mode === 'guard') {
      if (/答案|选什么|怎么解|解题|思路|该选|正确选项|告诉我/.test(prompt)) {
        return { reply: '作答期间我不能提供答案或解题思路。请先独立思考；如果题意或概念不清楚，可以换一种问法，例如"这道题里的 xx 是什么意思"。' };
      }
      if (/什么意思|是什么|为什么|概念|区别|定义|翻译/.test(prompt)) {
        return { reply: '（题意/概念解释）以这道题涉及的概念为例：先明确它的定义与适用条件，再回到题干对应描述。你可以把卡住的那一句贴给我具体讨论。' };
      }
      return { reply: '看起来你想放松一下～现在是限时作答中，先把注意力放回试卷，做完再聊。加油！' };
    }
    if (mode === 'free') {
      return { reply: '（判分后讨论）我们可以从判分理由入手：这一题的扣分点主要在过程表述。你可以贴出你的原始步骤，我帮你定位是概念、计算还是表达问题；确认判分有误也可以直接在题卡上改分或让我重判。' };
    }
    return { reply: '我在。当前页面没有打开的试卷，你可以让我：① 根据科目和阶段给出出卷建议；② 解释某个概念；③ 帮你规划自测安排。去"新建出卷"就能开始啦。' };
  },
};
