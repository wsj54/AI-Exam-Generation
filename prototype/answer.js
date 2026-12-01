/* answer.js — 答卷详情（FLOW-003/004）
   三态视图：grading（立即算分/补算进行中）→ graded；pending（待判分，可补算/模拟失败 BR-006）；
   graded（总分概要 + 逐题结果 BR-018 + 改分 BR-020/BR-010 + 改题 BR-009 + AI 讨论 FR-028） */
(function () {
  const params = new URLSearchParams(location.search);
  const paperId = params.get('p');
  const attemptId = params.get('a');
  let paper = Repo.getPaper(paperId);
  let attempt = Repo.getAttemptMerged(attemptId);
  let gradingStarted = false;

  const view = document.getElementById('view');

  /* ---------- 工具 ---------- */
  function injectIcons(scope) {
    (scope || view).querySelectorAll('[data-icon]').forEach(el => {
      if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon);
    });
  }

  function sumScore(questions) {
    return Math.round(questions.reduce((s, q) => s + (q.score || 0), 0) * 10) / 10;
  }

  function refreshAttempt() { attempt = Repo.getAttemptMerged(attemptId); }

  /* shell.js 初始化时页面参数尚未就位（脚本顺序在其后），此处补齐抽屉上下文 */
  function syncDrawer() {
    document.body.dataset.paper = paperId || '';
    Drawer.paperId = paperId || null;
    Drawer.$sub.textContent = paper ? Repo.displayName(paper) : '未关联试卷';
    Drawer.$clear.hidden = !paperId;
    if (paperId) {
      Drawer.$ctxRow.classList.remove('disabled');
      Drawer.$ctx.disabled = false;
      Drawer.$ctxRow.removeAttribute('title');
    }
  }

  /* 判分后自由讨论（free），否则待判分模式（pending）：讨论不可用 */
  function applyAiMode(status) {
    const mode = status === 'graded' ? 'free' : 'pending';
    document.body.dataset.aiMode = mode;
    if (Drawer.mode !== 'guard') Drawer.mode = mode;
    const b = document.getElementById('guardBanner');
    if (mode === 'pending' && attempt) {
      b.hidden = false;
      b.innerHTML = '<span class="ic" data-icon="alert"></span>答卷尚未完成判分，判分结束后可自由讨论';
      injectIcons(b);
    } else {
      b.hidden = true;
    }
  }

  /* ---------- 片段 ---------- */
  function backLinkHtml() {
    return '<a class="back-link reveal" href="paper.html?p=' + encodeURIComponent(paperId || '') + '"><span class="ic" data-icon="arrow-left"></span>返回试卷详情</a>';
  }

  function figureHtml(fig) {
    const maxW = Repo.getSettings().imageMaxWidth || 800;
    const svg = '<svg viewBox="0 0 240 150" role="img" aria-label="斜面示意图">'
      + '<polygon points="20,130 220,130 220,45" fill="none" stroke="#9AA1AB" stroke-width="2"/>'
      + '<g transform="rotate(-23 120 74)"><rect x="102" y="62" width="36" height="24" rx="3" fill="#E9F1F6" stroke="#2B5D8A" stroke-width="2"/></g>'
      + '<line x1="88" y1="99" x2="52" y2="114" stroke="#C2402A" stroke-width="2"/>'
      + '<polygon points="48.3,115.5 56,108 59,115.4" fill="#C2402A"/>'
      + '</svg>';
    return '<figure class="q-figure" style="max-width:' + maxW + 'px">' + svg
      + '<figcaption>' + UI.esc(fig.caption || '') + '</figcaption></figure>';
  }

  function qResultHtml(it, i) {
    const pq = paper.questions.find(q => q.id === it.qid) || {};
    const isSub = pq.type === 'subjective';
    const scoreCls = 'qr-score' + (it.score >= it.max ? ' full' : it.score <= 0 ? ' zero' : '');
    let h = '<div class="card q-result reveal" style="animation-delay:' + (60 + i * 40) + 'ms">'
      + '<div class="qr-head">'
      + '<div class="q-no">' + UI.esc(pq.no != null ? pq.no : '·') + '</div>'
      + '<span class="tag t-primary">' + UI.qType(pq.type) + '</span>'
      + '<span class="tag t-mute">满分 ' + it.max + ' 分</span>'
      + '<div class="' + scoreCls + '">' + it.score + '/' + it.max + '</div>'
      + '</div>'
      + '<p class="q-stem">' + UI.esc(pq.stem || '（题目缺失）') + '</p>';
    if (pq.figure) h += figureHtml(pq.figure);
    h += '<div class="qr-section"><b>我的答案</b><div class="val' + (isSub ? ' ai-answer' : '') + '">' + UI.esc(it.my || '（未作答）') + '</div></div>'
      + '<div class="qr-section"><b>标准答案</b><div class="val">' + UI.esc(it.standard || '—') + '</div></div>'
      + '<div class="qr-section"><b>判分理由</b><div class="val reason">' + UI.esc(it.reason || '—') + '</div></div>';
    if (it.history && it.history.length) {
      h += '<div class="score-history"><b>改分历史</b>'
        + it.history.map(x => '<div class="sh-row"><span class="ic" data-icon="history"></span><span>' + x.from + ' 分 → ' + x.to + ' 分 · ' + UI.esc(x.why) + '</span></div>').join('')
        + '</div>';
    }
    h += '<div class="qr-ops">'
      + '<button class="btn btn-ghost btn-sm" data-rescore="' + it.qid + '"><span class="ic" data-icon="pencil"></span>改分</button>'
      + '<button class="btn btn-ghost btn-sm" data-reque="' + it.qid + '"><span class="ic" data-icon="file-text"></span>改题</button>'
      + '</div></div>';
    return h;
  }

  /* ---------- 三种状态视图 ---------- */
  function renderGrading() {
    view.innerHTML = backLinkHtml()
      + '<div class="card score-hero reveal">'
      + '<div class="score-num">··<small> / ' + paper.total + '</small></div>'
      + '<div class="score-meta">'
      + '<span>交卷时间：' + UI.esc(attempt.date || '—') + '</span>'
      + '<span>用时：' + UI.esc(attempt.duration || '—') + '</span>'
      + '<span>' + UI.statusTag('grading') + '</span>'
      + '</div></div>'
      + '<div class="card grade-progress reveal" style="animation-delay:60ms"><div class="spinner"></div>正在判分：客观题规则判分 → 主观题 AI 判分…</div>';
    injectIcons();
  }

  function renderPending() {
    applyAiMode('pending');
    view.innerHTML = backLinkHtml()
      + '<div class="card reveal" style="animation-delay:40ms"><div class="pending-hero">'
      + '<span class="ic" data-icon="alert"></span>'
      + '<h3>该答卷待判分</h3>'
      + '<p>判分失败或选择了稍后补算。补算不改变已保存的答案；判分结束前不展示答案与理由，AI 讨论不可用。</p>'
      + '<div>'
      + '<button class="btn btn-primary" id="btnGrade"><span class="ic" data-icon="refresh"></span>立即补算</button> '
      + '<button class="btn btn-ghost" id="btnSimFail">模拟判分失败</button>'
      + '</div></div></div>';
    injectIcons();
    document.getElementById('btnGrade').addEventListener('click', () => {
      Repo.updateAttempt(attemptId, { status: 'grading' });
      refreshAttempt();
      applyAiMode('pending');
      renderGrading();
      runGrading();
    });
    /* 演示 BR-006：判分调用失败 → 转待判分，状态保持 pending */
    document.getElementById('btnSimFail').addEventListener('click', () => UI.toast('判分调用失败，已转待判分', 'danger'));
  }

  function renderGraded() {
    applyAiMode('graded');
    view.innerHTML = backLinkHtml()
      + '<div class="card score-hero reveal">'
      + '<div class="score-num">' + UI.esc(attempt.total) + '<small> / ' + paper.total + '</small></div>'
      + '<div class="score-meta">'
      + '<span>交卷时间：' + UI.esc(attempt.date || '—') + '</span>'
      + '<span>用时：' + UI.esc(attempt.duration || '—') + '</span>'
      + '<span>' + UI.statusTag(attempt.status) + '</span>'
      + '</div>'
      + '<button class="btn btn-ghost" id="btnDiscuss" style="margin-left:auto"><span class="ic" data-icon="sparkles"></span>AI 讨论复盘</button>'
      + '</div>'
      + attempt.questions.map((it, i) => qResultHtml(it, i)).join('');
    injectIcons();
    document.getElementById('btnDiscuss').addEventListener('click', () => Drawer.open());
    view.querySelectorAll('[data-rescore]').forEach(b => b.addEventListener('click', () => openRescore(b.dataset.rescore)));
    view.querySelectorAll('[data-reque]').forEach(b => b.addEventListener('click', () => openRequestion(b.dataset.reque)));
  }

  function renderMissing() {
    view.innerHTML = '<a class="back-link" href="index.html"><span class="ic" data-icon="arrow-left"></span>返回试卷库</a>'
      + '<div class="card"><div class="empty"><span class="ic" data-icon="file-text"></span><b>未找到该答卷</b>链接可能已失效，请从试卷详情的答卷历史进入。</div></div>';
    injectIcons();
  }

  /* ---------- 判分流程（BR-004：客观题规则判分 → 主观题 AI 判分） ---------- */
  async function runGrading() {
    if (gradingStarted) return;
    gradingStarted = true;
    const answers = attempt._answers || {};
    const myOf = qid => {
      const raw = answers[qid];
      return raw && typeof raw === 'object' ? (raw.my || '') : (raw || '');
    };
    const payload = paper.questions.map(q => ({ id: q.id, score: q.score, my: myOf(q.id) }));
    const res = await api.gradeAttempt(paperId, payload);
    const questions = res.results.map(r => ({
      qid: r.qid, my: myOf(r.qid), score: r.score, max: r.max,
      standard: r.standard, reason: r.reason, history: [],
    }));
    const patch = { status: 'graded', questions, total: res.total != null ? res.total : sumScore(questions) };
    if (attempt.duration) patch.duration = attempt.duration;
    Repo.updateAttempt(attemptId, patch);
    refreshAttempt();
    renderGraded();
  }

  /* ---------- 改分（BR-020 手动 / AI 重判；BR-010 保留历史） ---------- */
  function applyRescore(qid, newScore, why) {
    const cur = Repo.getAttemptMerged(attemptId);
    const questions = cur.questions.map(q => ({ ...q, history: (q.history || []).slice() }));
    const t = questions.find(q => q.qid === qid);
    const old = t.score;
    t.history.push({ from: old, to: newScore, why });
    t.score = newScore;
    Repo.updateAttempt(attemptId, { questions, total: sumScore(questions) });
    refreshAttempt();
    UI.toast('已改分：旧分 ' + old + ' → 新分 ' + newScore + '（旧分新分均已保留）');
    renderGraded();
  }

  function openRescore(qid) {
    const it = attempt.questions.find(q => q.qid === qid);
    if (!it) return;
    UI.modal({
      title: '改分',
      body:
        '<div class="field">'
        + '<div><label><input type="radio" name="rsMode" value="manual" checked> 手动指定新分数</label></div>'
        + '<input class="input" id="rsScore" type="number" min="0" max="' + it.max + '" step="0.5" value="' + it.score + '">'
        + '</div>'
        + '<div class="field">'
        + '<div><label><input type="radio" name="rsMode" value="ai"> 由 AI 按评分标准重判</label></div>'
        + '<textarea class="input" id="rsWhy" placeholder="说明理由，例如：步骤②的方向约定其实已写明…" disabled></textarea>'
        + '</div>',
      footer: '<button class="btn btn-ghost" data-cancel>取消</button><button class="btn btn-primary" data-ok>提交改分</button>',
      onMount(el, close) {
        const scoreInput = el.querySelector('#rsScore');
        const whyInput = el.querySelector('#rsWhy');
        el.querySelectorAll('input[name="rsMode"]').forEach(r => r.addEventListener('change', () => {
          const manual = el.querySelector('input[name="rsMode"]:checked').value === 'manual';
          scoreInput.disabled = !manual;
          whyInput.disabled = manual;
        }));
        el.querySelector('[data-cancel]').addEventListener('click', close);
        el.querySelector('[data-ok]').addEventListener('click', () => {
          const manual = el.querySelector('input[name="rsMode"]:checked').value === 'manual';
          let newScore, why;
          if (manual) {
            newScore = Math.round(parseFloat(scoreInput.value) * 10) / 10;
            if (isNaN(newScore) || newScore < 0 || newScore > it.max) {
              UI.toast('新分数需在 0 ~ ' + it.max + ' 之间', 'danger');
              return;
            }
            why = '手动改分';
          } else {
            const r = whyInput.value.trim();
            newScore = Math.min(it.max, it.score + 2); /* 原型演示：AI 重判结果 */
            why = 'AI 重判：' + (r || '按评分标准重判');
          }
          close();
          applyRescore(qid, newScore, why);
        });
      },
    });
  }

  /* ---------- 改题（BR-009：旧题不保留，按新题重新判分） ---------- */
  function applyRequestion(qid, stem) {
    const pq = paper.questions.find(q => q.id === qid);
    if (pq) pq.stem = stem; /* 旧题不保留：题干就地替换 */
    const cur = Repo.getAttemptMerged(attemptId);
    const questions = cur.questions.map(q => ({ ...q, history: (q.history || []).slice() }));
    const t = questions.find(q => q.qid === qid);
    const old = t.score;
    const newScore = Math.round(t.max * 0.85 * 10) / 10; /* 原型演示：按新题整体重判 */
    t.score = newScore;
    t.reason = '已按新题重新判分（原型演示）';
    t.history.push({ from: old, to: newScore, why: '改题后整体重判，旧题不保留' });
    Repo.updateAttempt(attemptId, { questions, total: sumScore(questions) });
    refreshAttempt();
    UI.toast('已改题并按新题重判：' + old + ' 分 → ' + newScore + ' 分');
    renderGraded();
  }

  function openRequestion(qid) {
    const it = attempt.questions.find(q => q.qid === qid);
    const pq = paper.questions.find(q => q.id === qid);
    if (!it || !pq) return;
    UI.modal({
      title: '改题',
      wide: true,
      body:
        '<p><span class="tag t-warning"><span class="ic" data-icon="alert"></span>注意</span> 旧题不保留，保存后将按新题重新判分</p>'
        + '<div class="field"><label>当前题干（可编辑）</label><textarea class="input" id="rqStem">' + UI.esc(pq.stem || '') + '</textarea></div>',
      footer: '<button class="btn btn-ghost" data-cancel>取消</button><button class="btn btn-primary" data-ok>保存改题</button>',
      onMount(el, close) {
        el.querySelector('[data-cancel]').addEventListener('click', close);
        el.querySelector('[data-ok]').addEventListener('click', () => {
          const stem = el.querySelector('#rqStem').value.trim();
          if (!stem) { UI.toast('题干不能为空', 'danger'); return; }
          UI.confirm({
            title: '确认改题',
            text: '旧题不保留，保存后将按新题重新判分。确认改题？',
            danger: true,
            okText: '确认改题',
            onOk: () => { close(); applyRequestion(qid, stem); },
          });
        });
      },
    });
  }

  /* ---------- 入口 ---------- */
  syncDrawer();
  if (!paper || !attempt) { renderMissing(); return; }
  applyAiMode(attempt.status);
  if (attempt.status === 'grading') { renderGrading(); runGrading(); }
  else if (attempt.status === 'pending') renderPending();
  else renderGraded();
})();
