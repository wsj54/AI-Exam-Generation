/* exam.js — 作答页（FLOW-002 全屏专注）：计时 / 草稿恢复 / 连续滚动作答 / 听力次数 / 交卷与算分选择 */
(function () {
  const root = document.getElementById('examRoot');
  const pid = new URLSearchParams(location.search).get('p');
  const paper = pid ? Repo.getPaper(pid) : null;

  function injectIcons(scope) {
    scope.querySelectorAll('[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });
  }

  /* ---------- 无卷 ---------- */
  if (!paper) {
    root.innerHTML =
      '<div class="exam-body"><div class="empty reveal">' +
      '<span class="ic" data-icon="file-text"></span><b>未找到试卷</b>' +
      '该试卷不存在或已被删除。<br><a class="back-link" href="index.html">返回试卷库</a></div></div>';
    injectIcons(root);
    return;
  }

  /* 抽屉上下文：shell.js 初始化时 URL 参数尚未落位，此处补齐（护栏模式已在 shell 生效） */
  document.body.dataset.paper = pid;
  Drawer.paperId = pid;
  Drawer.$sub.textContent = Repo.displayName(paper);
  Drawer.$clear.hidden = false;
  Drawer.$ctxRow.classList.remove('disabled');
  Drawer.$ctx.disabled = false;

  /* ---------- 草稿恢复（FR-015 / BR-016 / BR-027） ---------- */
  let draft = Repo.getDraft(pid);
  if (!draft) {
    draft = { answers: {}, listeningUsed: {}, deadline: Date.now() + paper.minutes * 60000, minutes: paper.minutes };
    Repo.saveDraft(pid, draft);
  }
  const timedOut = draft.deadline - Date.now() <= 0;

  const qMap = {};
  paper.questions.forEach(q => { qMap[q.id] = q; });
  const playing = {};
  const playTimers = [];
  let timerId = null;
  let submitted = false;

  /* ---------- 题型渲染 ---------- */
  function inclineSvg() {
    return '<svg viewBox="0 0 320 170" width="320" role="img" aria-label="斜面示意图">' +
      '<polygon points="20,140 300,140 300,40" fill="#E9F1F6" stroke="#2B5D8A" stroke-width="2"/>' +
      '<rect x="178" y="48" width="44" height="28" fill="#FBF1E2" stroke="#B45309" stroke-width="2" transform="rotate(-19.6 200 62)"/>' +
      '<line x1="70" y1="124" x2="128" y2="103" stroke="#68717D" stroke-width="2"/>' +
      '<polygon points="134,101 120,99 126,110" fill="#68717D"/>' +
      '<text x="34" y="158" font-size="12" fill="#68717D">粗糙斜面 · 物体匀速下滑</text></svg>';
  }

  function figureHtml(q) {
    if (q.id === 'q13x') {  /* AC-019：资源缺失态（正常数据不触发，保留演示逻辑） */
      return '<div class="missing-tip"><span class="ic" data-icon="alert"></span>图片资源缺失，无法显示示意图，请根据题干文字作答。</div>';
    }
    if (!q.figure) return '';
    const svg = q.figure.kind === 'incline' ? inclineSvg() :
      '<svg viewBox="0 0 320 120" width="320" role="img"><rect x="4" y="4" width="312" height="112" fill="#FBFAF7" stroke="#D5D0C2" stroke-dasharray="4 4"/><text x="160" y="66" text-anchor="middle" font-size="13" fill="#9AA1AB">示意图占位</text></svg>';
    return '<figure class="q-figure">' + svg + '<figcaption>' + UI.esc(q.figure.caption || '') + '</figcaption></figure>';
  }

  function optsHtml(q) {
    const keys = ['A', 'B', 'C', 'D', 'E', 'F'];
    const cur = draft.answers[q.id];
    return '<div class="opts">' + q.options.map((o, i) => {
      const v = keys[i];
      return '<label class="opt' + (cur === v ? ' checked' : '') + '"><input type="radio" name="' + q.id + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '><span class="opt-key">' + v + '.</span><span>' + UI.esc(o) + '</span></label>';
    }).join('') + '</div>';
  }

  function judgeHtml(q) {
    const cur = draft.answers[q.id];
    return '<div class="judge-opts">' + ['对', '错'].map(v =>
      '<label class="opt' + (cur === v ? ' checked' : '') + '"><input type="radio" name="' + q.id + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '><span>' + v + '</span></label>').join('') + '</div>';
  }

  function fillHtml(q) {
    const parts = UI.esc(q.stem).split(/_{2,}/);
    let html = '<div class="q-stem fill-row">';
    parts.forEach((p, i) => {
      html += '<span>' + p + '</span>';
      if (i < parts.length - 1) {
        const key = q.id + '-' + i;
        html += '<input class="input" name="' + key + '" data-fill="' + key + '" value="' + UI.esc(draft.answers[key] || '') + '" placeholder="第 ' + (i + 1) + ' 空">';
      }
    });
    return html + '</div>';
  }

  function listenBarHtml(q) {
    return '<div class="listen-bar" data-listen="' + q.id + '">' +
      '<button type="button" class="listen-play" data-play="' + q.id + '" aria-label="播放听力材料"><span class="ic" data-icon="play"></span></button>' +
      '<span class="listen-info"><b>听力材料</b> · 手动播放</span>' +
      '<span class="listen-count" data-count="' + q.id + '"></span></div>';
  }

  function listenLimit() { return paper.listeningMax || Repo.getSettings().listeningDefault; }

  function refreshListen(q) {
    const cnt = root.querySelector('[data-count="' + q.id + '"]');
    const btn = root.querySelector('[data-play="' + q.id + '"]');
    if (!cnt || !btn) return;
    const n = listenLimit();
    const used = draft.listeningUsed[q.id] || 0;
    if (playing[q.id]) {
      btn.disabled = true;
      cnt.classList.remove('used-up');
      cnt.textContent = '播放中…';
    } else if (used >= n) {
      btn.disabled = true;
      cnt.classList.add('used-up');
      cnt.textContent = '已达上限';
    } else {
      btn.disabled = false;
      cnt.classList.remove('used-up');
      cnt.textContent = '剩余播放次数 ' + (n - used) + ' / ' + n;
    }
  }

  function onPlay(q) {   /* BR-012：各题独立计数 */
    if (submitted || !q || playing[q.id]) return;
    if ((draft.listeningUsed[q.id] || 0) >= listenLimit()) { UI.toast('已达最大播放次数', 'warn'); return; }
    playing[q.id] = true;
    refreshListen(q);
    playTimers.push(setTimeout(() => {
      playing[q.id] = false;
      draft.listeningUsed[q.id] = (draft.listeningUsed[q.id] || 0) + 1;
      Repo.saveDraft(pid, draft);
      refreshListen(q);
    }, 4000));
  }

  function renderQuestion(q) {
    const card = document.createElement('div');
    card.className = 'card q-card reveal';
    let html = '<div class="q-head"><span class="q-no">' + q.no + '</span><span class="tag t-mute">' + UI.qType(q.type) + '</span><span class="q-score">' + q.score + ' 分</span></div>';
    if (q.type === 'listening') html += listenBarHtml(q);
    if (q.type === 'fill') {
      html += fillHtml(q);
    } else {
      html += '<div class="q-stem">' + UI.esc(q.stem) + '</div>';
      html += figureHtml(q);
      if (q.options) html += optsHtml(q);
      if (q.type === 'judge') html += judgeHtml(q);
      if (q.type === 'subjective') html += '<textarea class="input" rows="6" name="' + q.id + '" data-subject="' + q.id + '" placeholder="在此作答…">' + UI.esc(draft.answers[q.id] || '') + '</textarea>';
    }
    card.innerHTML = html;
    injectIcons(card);
    const fig = card.querySelector('.q-figure');
    if (fig) fig.style.maxWidth = Repo.getSettings().imageMaxWidth + 'px';
    return card;
  }

  /* ---------- 进度（主观题非空、填空任一空非空计 1 题） ---------- */
  function isAnswered(q) {
    if (q.type === 'fill') {
      for (let i = 0; i < q.blanks; i++) if ((draft.answers[q.id + '-' + i] || '').trim()) return true;
      return false;
    }
    if (q.type === 'subjective') return !!(draft.answers[q.id] || '').trim();
    return !!draft.answers[q.id];
  }
  function answeredCount() { return paper.questions.filter(isAnswered).length; }
  function updateProgress() {
    document.getElementById('examProgress').textContent = '已答 ' + answeredCount() + '/' + paper.questions.length + ' 题';
  }

  /* ---------- 页面骨架 ---------- */
  root.innerHTML =
    '<div class="exam-top"><div class="exam-top-inner">' +
    '<button type="button" class="icon-btn" id="btnExit" aria-label="退出作答"><span class="ic" data-icon="chevron-left"></span></button>' +
    '<div class="exam-title">' + UI.esc(Repo.displayName(paper)) + '</div>' +
    '<span class="exam-progress" id="examProgress"></span>' +
    '<div class="exam-timer" id="examTimer"><span class="ic" data-icon="clock"></span><span class="tt" id="timerText">00:00</span><span class="tl">剩余</span></div>' +
    '</div></div>' +
    '<div class="exam-body">' +
    '<div class="exam-banner reveal"><span class="ic" data-icon="shield"></span><span>作答期求助：AI 只解释题意与概念，不提供答案与解题思路。点击右下角助手按钮提问。</span><button type="button" class="btn btn-ghost btn-sm" id="btnDrawer">唤起 AI 助手</button></div>' +
    (timedOut ? '' : '<div id="qList"></div>') +
    '</div>' +
    (timedOut ? '' : '<div class="submit-bar"><div class="submit-bar-inner"><button type="button" class="btn btn-primary" id="btnSubmit">交卷</button></div></div>');
  injectIcons(root);

  if (!timedOut) {
    const list = document.getElementById('qList');
    paper.questions.forEach((q, i) => {
      const el = renderQuestion(q);
      el.style.animationDelay = Math.min(i * 40, 400) + 'ms';
      list.appendChild(el);
      refreshListen(q);
    });
  } else {
    document.getElementById('timerText').textContent = '00:00';
  }
  updateProgress();

  /* ---------- 计时（AS-004：剩余 ≤5 分钟警示） ---------- */
  function renderTime(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    document.getElementById('timerText').textContent =
      String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
  function tick() {
    const rem = draft.deadline - Date.now();
    renderTime(rem);
    document.getElementById('examTimer').classList.toggle('warn', rem > 0 && rem <= 5 * 60 * 1000);
    if (rem <= 0) { stopTimer(); autoSubmit('时间到，自动交卷'); }
  }
  if (!timedOut) { timerId = setInterval(tick, 1000); tick(); }

  /* ---------- 作答与自动保存（FR-015） ---------- */
  function onAnswerInput(t) {
    if (submitted) return;
    if (t.matches('input[type="radio"]')) {
      draft.answers[t.name] = t.value;
      const group = t.closest('.opts, .judge-opts');
      if (group) group.querySelectorAll('.opt').forEach(l => l.classList.toggle('checked', l.contains(t)));
    } else if (t.dataset.fill) {
      draft.answers[t.dataset.fill] = t.value;
    } else if (t.dataset.subject) {
      draft.answers[t.dataset.subject] = t.value;
    } else return;
    Repo.saveDraft(pid, draft);
    updateProgress();
  }
  root.addEventListener('input', e => onAnswerInput(e.target));
  root.addEventListener('change', e => onAnswerInput(e.target));
  root.addEventListener('click', e => {
    const pb = e.target.closest('[data-play]');
    if (pb) onPlay(qMap[pb.dataset.play]);
  });

  /* ---------- 退出 / 唤起助手 ---------- */
  document.getElementById('btnExit').addEventListener('click', () => {
    UI.confirm({ title: '退出作答', text: '草稿已自动保存，计时不会暂停。', okText: '退出', onOk: () => location.href = 'paper.html?p=' + pid });
  });
  document.getElementById('btnDrawer').addEventListener('click', () => Drawer.open());

  /* ---------- 交卷（DC-006 二次确认 / BR-005） ---------- */
  const btnSubmit = document.getElementById('btnSubmit');
  if (btnSubmit) btnSubmit.addEventListener('click', () => {
    const un = paper.questions.length - answeredCount();
    UI.confirm({
      title: '确认交卷',
      text: un > 0 ? '提前交卷后答案将锁定，剩余 ' + un + ' 题未作答。（时间到会自动交卷）' : '全部题目已作答，交卷后答案将锁定。（时间到会自动交卷）',
      okText: '确认交卷',
      onOk: () => doSubmit(),
    });
  });

  function autoSubmit(msg) { if (submitted) return; UI.toast(msg); doSubmit(); }

  function doSubmit() {
    if (submitted) return;
    submitted = true;
    stopTimer();
    playTimers.forEach(t => clearTimeout(t));
    const startAt = draft.deadline - draft.minutes * 60000;
    const mins = Math.max(1, Math.round((Date.now() - startAt) / 60000));
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const attempt = {
      id: 'a' + Date.now(), paperId: pid,
      date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()),
      duration: mins + ' 分钟', total: null, status: 'grading', questions: [],
      _answers: { ...draft.answers },
    };
    Repo.addAttempt(attempt);
    Repo.clearDraft(pid);
    showGradeChoice(attempt);
  }

  function showGradeChoice(attempt) {
    let chosen = false;
    const goPending = () => { if (chosen) return; chosen = true; Repo.updateAttempt(attempt.id, { status: 'pending' }); location.href = 'paper.html?p=' + pid; };
    const goNow = () => { if (chosen) return; chosen = true; location.href = 'answer.html?p=' + pid + '&a=' + attempt.id; };
    UI.modal({
      title: '选择算分时机',
      body: '<div class="confirm-text">交卷后可选择立即算分，或稍后补算（答案不变）。</div>',
      footer: '<button class="btn btn-ghost" data-later>稍后补算</button><button class="btn btn-primary" data-now>立即算分</button>',
      onMount(el) {
        el.querySelector('[data-later]').addEventListener('click', goPending);
        el.querySelector('[data-now]').addEventListener('click', goNow);
        /* 误关弹层（背景 / X）按「稍后补算」处理，避免停留在已交卷状态 */
        el.addEventListener('click', e => { if (e.target === el) goPending(); });
        el.querySelector('[data-x]').addEventListener('click', goPending);
      },
    });
  }

  /* 进页即超时：不渲染题目，直接自动交卷（BR-016） */
  if (timedOut) autoSubmit('已超过限时，自动交卷');
})();
