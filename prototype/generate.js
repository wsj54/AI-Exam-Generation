/* generate.js — 出卷对话页（FLOW-001）：定参对话 → 框架确认 → 出题核验 → 保存跳转 */
(function () {
  const flow = document.getElementById('chatFlow');
  const form = document.getElementById('genForm');
  const text = document.getElementById('genText');

  let sent = 0;             /* 已发送的用户消息数 */
  let adjusting = false;    /* 「继续调整」后的下一条消息用于调整框架 */
  let frameworkShown = false;
  let busy = false;         /* 流程进行中，忽略重复发送 */
  let lastRows = null;      /* 最近一次框架行数据（调整基于它） */

  function injectIcons(scope) {
    scope.querySelectorAll('[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });
  }
  function scrollBottom() { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }); }

  /* ---------- BR-014：出卷（含核验）用途未绑定模型 ---------- */
  if (!Repo.configFor('gen')) {
    UI.modal({
      title: '提示',
      body: '<div class="confirm-text">尚未配置出卷（含核验）用途的模型，请先在「设置」中绑定后再出卷。</div>',
      footer: '<button class="btn btn-ghost" data-back>返回</button><button class="btn btn-primary" data-go>去设置</button>',
      onMount(el) {
        el.querySelector('[data-back]').addEventListener('click', () => location.href = 'index.html');
        el.querySelector('[data-go]').addEventListener('click', () => location.href = 'settings.html');
      },
    });
  }

  /* ---------- AS-001：返回 = 放弃出卷（二次确认） ---------- */
  document.getElementById('btnLeave').addEventListener('click', () => {
    UI.confirm({
      title: '放弃出卷',
      text: '未保存的框架与对话内容将被丢弃。',
      danger: true,
      okText: '放弃并返回',
      onOk: () => location.href = 'index.html',
    });
  });

  /* ---------- 消息气泡 ---------- */
  function addMsg(role, html) {
    const div = document.createElement('div');
    div.className = 'msg msg-' + role + ' reveal';
    div.style.animationDelay = '40ms';
    div.innerHTML = '<div class="msg-ava"><span class="ic" data-icon="' + (role === 'ai' ? 'sparkles' : 'file-text') + '"></span></div><div class="msg-body">' + html + '</div>';
    injectIcons(div);
    flow.appendChild(div);
    scrollBottom();
    return div;
  }

  function aiTyping() {
    const div = document.createElement('div');
    div.className = 'msg msg-ai reveal';
    div.style.animationDelay = '40ms';
    div.innerHTML = '<div class="msg-ava"><span class="ic" data-icon="sparkles"></span></div><div class="msg-body typing"><i></i><i></i><i></i></div>';
    injectIcons(div);
    flow.appendChild(div);
    scrollBottom();
    return div;
  }

  function setAiText(el, t) {
    const body = el.querySelector('.msg-body');
    body.classList.remove('typing');
    body.textContent = t;
    scrollBottom();
  }

  /* ---------- 框架卡片（DEC-006 / INT-302 / INT-304） ---------- */
  function renderFramework(rows, total) {
    const card = document.createElement('div');
    card.className = 'fw-card reveal';
    card.style.animationDelay = '40ms';
    const body = rows.map(r =>
      '<tr><td>' + UI.esc(r.section) + '</td><td>' + UI.esc(r.qtype) + '</td><td class="num">' + r.count + '</td><td class="num">' + r.score + ' 分</td></tr>').join('');
    card.innerHTML =
      '<div class="fw-head"><span class="ic" data-icon="list"></span>试卷框架</div>' +
      '<table><thead><tr><th>小节</th><th>题型</th><th class="num">题量</th><th class="num">分值</th></tr></thead><tbody>' + body +
      '<tr><td colspan="3">合计</td><td class="num">' + (total || rows.reduce((s, r) => s + r.score, 0)) + ' 分</td></tr>' +
      '</tbody></table>' +
      '<div class="fw-actions"><button class="btn btn-primary" data-confirm>确认，开始出题</button><button class="btn btn-ghost" data-adjust>继续调整</button></div>';
    injectIcons(card);
    flow.appendChild(card);
    scrollBottom();

    card.querySelector('[data-confirm]').addEventListener('click', () => startPipeline(card));
    card.querySelector('[data-adjust]').addEventListener('click', () => {
      adjusting = true;
      text.focus();
      UI.toast('请在下方输入你的调整意见');
    });
  }

  /* ---------- 确认后：出题 → 核验第 1 轮 → 保存（INT-303 / INT-305） ---------- */
  async function startPipeline(card) {
    busy = true;
    const actions = card.querySelector('.fw-actions');
    const steps = document.createElement('div');
    steps.className = 'steps-card';
    steps.innerHTML = ['生成题目', '核验第 1 轮', '保存试卷']
      .map(t => '<div class="step"><span class="st-ic"></span><span>' + t + '</span></div>').join('');
    actions.replaceWith(steps);
    const stepsEl = steps.querySelectorAll('.step');
    const run = async (el, task) => {
      el.classList.add('doing');
      await task();
      el.classList.remove('doing');
      el.classList.add('done');
    };
    await run(stepsEl[0], api.generateQuestions);
    await run(stepsEl[1], () => api.verifyPaper(1));
    await run(stepsEl[2], () => delay(600));

    UI.toast('出卷成功');
    const pid = 'p' + Date.now();
    Repo.addPaper(newPaper(pid));
    setTimeout(() => location.href = 'paper.html?p=' + pid, 600);
  }

  /* 新试卷：题目结构与 mock.js 中 p2 一致，id 改为 n1..n5，题干微调 */
  function newPaper(id) {
    return {
      id, name: '高中英语 · 对话出卷演示卷', stage: '高中', subject: '英语', total: 100, minutes: 40,
      difficulty: '中等', listeningMax: 2, hasDraft: false,
      questions: [
        { id: 'n1', no: 1, type: 'listening', score: 10, stem: 'Listen to the dialogue and choose the best answer: Where does the conversation most probably take place?', audioSecs: 8, options: ['In a library.', 'In a restaurant.', 'At a bus stop.', 'In a hospital.'] },
        { id: 'n2', no: 2, type: 'single', score: 10, stem: '— Would you like some more coffee?  — ____. I\'ve had enough.', options: ['No, thanks', 'Yes, please', 'I\'d love to', 'That\'s all right'] },
        { id: 'n3', no: 3, type: 'fill', score: 10, blanks: 2, stem: '用所给词的适当形式填空：She ______ (be) to Shanghai twice. / Listen! The girl ______ (sing) in the classroom.' },
        { id: 'n4', no: 4, type: 'judge', score: 10, stem: '判断正误："They have lived here since 2020." 是现在完成时。（对 / 错）' },
        { id: 'n5', no: 5, type: 'subjective', score: 60, stem: '书面表达：以 "My Ideal Weekend" 为题写一篇不少于 80 词的短文，内容包括活动安排、你的感受与两点收获。' },
      ],
    };
  }

  /* ---------- 脚本化对话流程 ---------- */
  async function frameworkFlow() {
    const t1 = aiTyping();
    await api.chatMessage([]);
    setAiText(t1, '信息齐全了，先给你试卷框架确认：');
    const t2 = aiTyping();
    const { framework } = await api.generateFramework();
    lastRows = framework.rows;
    t2.remove();
    frameworkShown = true;
    renderFramework(framework.rows, framework.total);
  }

  async function handleSend(rawText, ready) {
    const t = (rawText != null ? rawText : text.value).trim();
    if (!t || busy) return;
    busy = true;
    text.value = '';
    addMsg('user', UI.esc(t));

    if (frameworkShown && !adjusting) adjusting = true;

    if (adjusting) {                        /* INT-304：按意见调整框架，再次等待确认 */
      adjusting = false;
      const t1 = aiTyping();
      await api.chatMessage([]);
      setAiText(t1, '已按你的意见调整框架：');
      lastRows = lastRows.map(r => ({ ...r, score: r.score === 60 ? 50 : r.score === 20 ? 30 : r.score }));
      renderFramework(lastRows, lastRows.reduce((s, r) => s + r.score, 0));
    } else if (ready || ++sent > 1) {       /* 信息齐全 → 产出框架（BR-002） */
      await frameworkFlow();
    } else {                                /* 首条消息：仅追问缺失项，不生成（BR-001） */
      const t1 = aiTyping();
      await api.chatMessage([]);
      setAiText(t1, '收到。目前还缺少：题型结构。请补充各题型与题量/分值分配（示例：听力 10 分、单选与判断 20 分、填空 10 分、书面表达 60 分）。');
    }
    busy = false;
  }

  form.addEventListener('submit', e => { e.preventDefault(); handleSend(); });
  document.getElementById('chipExample').addEventListener('click', () => {
    text.value = '示例：高中英语，总分100，限时40分钟，中等，含听力和作文';
    text.focus();
  });
  document.getElementById('chipReady').addEventListener('click', () => handleSend('信息已齐全，直接生成框架', true));
})();
