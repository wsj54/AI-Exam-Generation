/* paper.js — 试卷详情：元信息 / 题目预览（不显示答案 DEC-005）/ 答卷历史 / 开始作答（草稿询问 DEC-004） */
(function () {
  const main = document.getElementById('pageMain');

  function paintIcons(root) {
    root.querySelectorAll('[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });
  }

  const pid = new URLSearchParams(location.search).get('p');
  const paper = pid ? Repo.getPaper(pid) : null;

  /* 卷不存在：空态 + 返回链接 */
  if (!paper) {
    main.innerHTML =
      '<a class="back-link reveal" href="index.html"><span class="ic" data-icon="arrow-left"></span>返回试卷库</a>' +
      '<div class="card card-pad reveal" style="animation-delay:40ms"><div class="empty">' +
      '<span class="ic" data-icon="alert"></span><b>未找到试卷</b>' +
      '<span>该试卷不存在或已被删除</span></div></div>';
    paintIcons(main);
    return;
  }

  /* 关联 AI 抽屉上下文（shell.js 先于本脚本初始化，此处补绑该卷） */
  document.body.dataset.paper = paper.id;
  Drawer.paperId = paper.id;
  Drawer.$sub.textContent = Repo.displayName(paper);
  Drawer.$ctxRow.classList.remove('disabled');
  Drawer.$ctx.disabled = false;
  Drawer.$ctxRow.title = '';
  Drawer.$clear.hidden = false;

  const settings = Repo.getSettings();
  const hasDraft = !!Repo.getDraft(paper.id);

  /* 斜面示意图（内联 SVG；BR-013 图片上限作用于 q-figure 宽度） */
  function inclineSvg() {
    return '<svg viewBox="0 0 230 175" width="230" role="img" aria-label="斜面示意图">' +
      '<polygon points="25,150 185,150 185,29.4" fill="#FFFFFF" stroke="#68717D" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polyline points="171,150 171,136 185,136" fill="none" stroke="#9AA1AB" stroke-width="1.3"/>' +
      '<g transform="translate(117 80) rotate(-37)"><rect x="-13" y="-27" width="26" height="26" rx="2" fill="#E9F1F6" stroke="#2B5D8A" stroke-width="1.6"/></g>' +
      '<path d="M 59 150 A 34 34 0 0 0 52.2 129.5" fill="none" stroke="#68717D" stroke-width="1.3"/>' +
      '<text x="64" y="140" font-size="12" fill="#68717D">37°</text>' +
      '</svg>';
  }

  function qHtml(q) {
    let h = '<div class="q-preview"><div class="q-no">' + q.no + '</div><div class="qp-body">' +
      '<div class="qp-stem">' + UI.esc(q.stem) + '</div>'; /* 填空题 ____ 原样保留 */
    if (q.figure) {
      h += '<figure class="q-figure" style="max-width:min(100%,' + settings.imageMaxWidth + 'px)">' + inclineSvg() +
        '<figcaption>' + UI.esc(q.figure.caption || '') + '</figcaption></figure>';
    }
    if (Array.isArray(q.options) && q.options.length) {
      h += '<div class="qp-opts">' + q.options.map((o, k) =>
        '<div>' + String.fromCharCode(65 + k) + '. ' + UI.esc(o) + '</div>').join('') + '</div>';
    }
    h += '<div class="qp-foot">' +
      '<span class="tag t-mute">' + UI.qType(q.type) + '</span>' +
      '<span class="tag t-mute">' + q.score + ' 分</span>';
    if (q.type === 'listening') {
      h += '<span class="tag t-mute"><span class="ic" data-icon="volume"></span>最大播放 ' +
        (paper.listeningMax || settings.listeningDefault) + ' 次</span>';
    }
    h += '</div></div></div>';
    return h;
  }

  function buildPage() {
    const attempts = Repo.listAttempts(paper.id);

    const meta = [
      ['学习阶段', UI.esc(paper.stage)],
      ['科目', UI.esc(paper.subject)],
      ['总分', paper.total + ' 分'],
      ['限时', paper.minutes + ' 分钟'],
      ['难度', UI.esc(paper.difficulty)],
      ['听力次数', paper.listeningMax == null ? '不适用' : paper.listeningMax + ' 次'],
    ].map(m => '<div class="meta-item"><i>' + m[0] + '</i><b>' + m[1] + '</b></div>').join('');

    const attemptsHtml = attempts.map(a => {
      const graded = a.status === 'graded';
      return '<div class="attempt-row" data-att="' + a.id + '">' +
        '<span class="at-score' + (graded ? '' : ' null') + '">' + (graded ? a.total : '—') + '</span>' +
        UI.statusTag(a.status) +
        '<span class="at-date">' + UI.esc(a.date || '') + '</span>' +
        '<span class="at-dur">' + UI.esc(a.duration || '') + '</span>' +
        '<span class="ic" data-icon="chevron-right"></span></div>';
    }).join('');

    const historyCard = '<div class="card reveal" style="animation-delay:120ms">' +
      '<div class="card-pad"><div class="section-title"><span class="ic" data-icon="history"></span> 答卷历史</div>' +
      (attempts.length ? '' : '<div class="empty"><span class="ic" data-icon="file-text"></span><b>尚未作答</b><span>点击右上角「' + (hasDraft ? '继续作答' : '开始作答') + '」，完成后答卷会归档在这里</span></div>') +
      '</div>' + attemptsHtml + '</div>';

    main.innerHTML =
      '<a class="back-link reveal" href="index.html"><span class="ic" data-icon="arrow-left"></span>返回试卷库</a>' +
      '<div class="page-head reveal">' +
        '<div><h1 class="page-title" id="paperTitle">' + UI.esc(Repo.displayName(paper)) + '</h1>' +
        '<div class="page-sub">' + UI.esc(paper.stage) + ' · ' + UI.esc(paper.subject) + '</div></div>' +
        '<div class="page-actions">' +
          '<button type="button" class="btn btn-primary" id="startBtn"><span class="ic" data-icon="play"></span>' + (hasDraft ? '继续作答' : '开始作答') + '</button>' +
          '<button type="button" class="icon-btn" id="renameBtn" title="重命名"><span class="ic" data-icon="pencil"></span></button>' +
          '<button type="button" class="icon-btn danger" id="delBtn" title="删除"><span class="ic" data-icon="trash"></span></button>' +
        '</div>' +
      '</div>' +
      '<div class="card card-pad reveal" style="animation-delay:40ms;margin-bottom:16px"><div class="meta-grid">' + meta + '</div></div>' +
      '<div class="card card-pad reveal" style="animation-delay:80ms;margin-bottom:16px">' +
        '<div class="section-title"><span class="ic" data-icon="list"></span> 题目预览' +
        '<span class="page-sub" style="display:inline;margin-left:10px;font-weight:400">作答前不显示答案与评分标准</span></div>' +
        paper.questions.map(qHtml).join('') +
      '</div>' +
      historyCard;

    paintIcons(main);
    document.getElementById('startBtn').addEventListener('click', onStart);
    document.getElementById('renameBtn').addEventListener('click', openRename);
    document.getElementById('delBtn').addEventListener('click', openDelete);
  }

  function goExam() { location.href = 'exam.html?p=' + encodeURIComponent(paper.id); }

  /* DEC-004：无草稿直接开考；有草稿先询问 */
  function onStart() {
    if (!Repo.getDraft(paper.id)) { goExam(); return; }
    UI.modal({
      title: '存在未完成的作答',
      body: '<div class="confirm-text">该试卷有进行中的草稿，计时自开始作答起持续计算（关闭程序也不暂停）。可继续上次作答，或放弃草稿重新开始。</div>',
      footer:
        '<button type="button" class="btn btn-ghost" data-restart>放弃草稿、重新开始</button>' +
        '<button type="button" class="btn btn-ghost" data-cancel>取消</button>' +
        '<button type="button" class="btn btn-primary" data-continue>继续上次作答</button>',
      onMount(el, close) {
        el.querySelector('[data-cancel]').addEventListener('click', close);
        el.querySelector('[data-continue]').addEventListener('click', () => { close(); goExam(); });
        el.querySelector('[data-restart]').addEventListener('click', () => {
          UI.confirm({
            title: '放弃草稿',
            text: '放弃后草稿与已用听力次数将被清除，不可恢复。确认放弃并重新开始？',
            danger: true,
            okText: '放弃并重新开始',
            onOk() { Repo.clearDraft(paper.id); UI.toast('草稿已放弃，重新开始作答'); goExam(); },
          });
        });
      },
    });
  }

  function openRename() {
    const current = Repo.displayName(paper);
    UI.modal({
      title: '重命名试卷',
      body: '<div class="field"><label for="renameInput">试卷名称</label>' +
        '<input class="input" id="renameInput" maxlength="60" value="' + UI.esc(current) + '">' +
        '<div class="hint">重命名不影响试卷内容与作答记录</div></div>',
      footer: '<button type="button" class="btn btn-ghost" data-cancel>取消</button><button type="button" class="btn btn-primary" data-ok>保存</button>',
      onMount(el, close) {
        const input = el.querySelector('#renameInput');
        input.focus(); input.select();
        el.querySelector('[data-cancel]').addEventListener('click', close);
        const save = () => {
          const v = input.value.trim();
          if (!v) { UI.toast('试卷名称不能为空', 'warn'); input.focus(); return; }
          close();
          if (v !== current) {
            Repo.renamePaper(paper.id, v);
            UI.toast('已重命名');
            document.getElementById('paperTitle').textContent = v;
            Drawer.$sub.textContent = v;
          }
        };
        el.querySelector('[data-ok]').addEventListener('click', save);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
      },
    });
  }

  function openDelete() {
    UI.confirm({
      title: '删除试卷',
      text: '「' + Repo.displayName(paper) + '」将一并删除该试卷的作答记录与对话记录，不可恢复。确认删除？',
      danger: true,
      okText: '删除',
      onOk() {
        Repo.deletePaper(paper.id);
        UI.toast('试卷已删除');
        setTimeout(() => { location.href = 'index.html'; }, 500);
      },
    });
  }

  /* 答卷历史条目 → 答卷详情 */
  main.addEventListener('click', e => {
    const row = e.target.closest('[data-att]');
    if (row) location.href = 'answer.html?p=' + encodeURIComponent(paper.id) + '&a=' + encodeURIComponent(row.dataset.att);
  });

  buildPage();
})();
