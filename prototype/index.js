/* index.js — 试卷库首页：阶段分组列表 / 搜索过滤 / 重命名 / 删除 */
(function () {
  const area = document.getElementById('paperArea');
  const search = document.getElementById('searchInput');
  const subCount = document.getElementById('subCount');

  const STAGE_ORDER = ['初中', '高中', '大学'];

  function paintIcons(root) {
    root.querySelectorAll('[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });
  }

  function draftTag(p) {
    return Repo.getDraft(p.id) ? '<span class="tag t-primary">作答中</span>' : '';
  }

  function cardHtml(p, i) {
    return '<div class="card paper-row reveal" data-open="' + p.id + '" style="animation-delay:' + (i * 40) + 'ms">' +
      '<div class="pr-top"><h3>' + UI.esc(Repo.displayName(p)) + '</h3>' + draftTag(p) + '</div>' +
      '<div class="pr-meta">' +
        '<span><span class="ic" data-icon="file-text"></span>' + UI.esc(p.subject) + '</span>' +
        '<span>总分 ' + p.total + ' 分</span>' +
        '<span><span class="ic" data-icon="clock"></span>限时 ' + p.minutes + ' 分钟</span>' +
        '<span>难度 ' + UI.esc(p.difficulty) + '</span>' +
        '<span><span class="ic" data-icon="list"></span>' + p.questions.length + ' 题</span>' +
      '</div>' +
      '<div class="pr-foot">' +
        '<span class="tag t-mute">' + UI.esc(p.difficulty) + '</span>' +
        '<div class="pr-ops">' +
          '<button type="button" class="icon-btn" data-rename="' + p.id + '" title="重命名"><span class="ic" data-icon="pencil"></span></button>' +
          '<button type="button" class="icon-btn danger" data-del="' + p.id + '" title="删除"><span class="ic" data-icon="trash"></span></button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function render() {
    const papers = Repo.listPapers();
    subCount.textContent = '按学习阶段与科目分组 · 共 ' + papers.length + ' 份';

    /* 整库为空 */
    if (!papers.length) {
      area.innerHTML =
        '<div class="card card-pad reveal"><div class="empty">' +
        '<span class="ic" data-icon="library"></span><b>还没有试卷</b>' +
        '<span>从一段对话开始，生成你的第一份自测卷</span></div>' +
        '<div style="text-align:center;margin-top:4px"><a class="btn btn-primary" href="generate.html"><span class="ic" data-icon="plus"></span>新建出卷</a></div></div>';
      paintIcons(area);
      return;
    }

    /* 搜索过滤：匹配名称 / 科目 */
    const q = search.value.trim().toLowerCase();
    const filtered = papers.filter(p => !q ||
      Repo.displayName(p).toLowerCase().includes(q) ||
      (p.subject || '').toLowerCase().includes(q));

    /* 搜索无结果 */
    if (!filtered.length) {
      area.innerHTML =
        '<div class="card card-pad reveal"><div class="empty">' +
        '<span class="ic" data-icon="search"></span><b>未找到匹配的试卷</b>' +
        '<span>试试其他关键词，或清空搜索查看全部</span>' +
        '<div style="margin-top:16px"><button type="button" class="btn btn-ghost btn-sm" id="clearSearchBtn">清空搜索</button></div>' +
        '</div></div>';
      paintIcons(area);
      return;
    }

    /* 按学习阶段分组 */
    const groups = [];
    filtered.forEach(p => {
      let g = groups.find(x => x.stage === p.stage);
      if (!g) { g = { stage: p.stage, items: [] }; groups.push(g); }
      g.items.push(p);
    });
    groups.sort((a, b) => {
      const ia = STAGE_ORDER.indexOf(a.stage); const ib = STAGE_ORDER.indexOf(b.stage);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

    let html = ''; let i = 0;
    groups.forEach(g => {
      html += '<div class="group-h">' + UI.esc(g.stage) + ' · ' + g.items.length + ' 份</div><div class="paper-list">';
      g.items.forEach(p => { html += cardHtml(p, i++); });
      html += '</div>';
    });
    area.innerHTML = html;
    paintIcons(area);
  }

  function openRename(id) {
    const p = Repo.getPaper(id);
    if (!p) return;
    const current = Repo.displayName(p);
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
          if (v !== current) { Repo.renamePaper(id, v); UI.toast('已重命名'); }
          render();
        };
        el.querySelector('[data-ok]').addEventListener('click', save);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
      },
    });
  }

  function openDelete(id) {
    const p = Repo.getPaper(id);
    if (!p) return;
    UI.confirm({
      title: '删除试卷',
      text: '「' + Repo.displayName(p) + '」将一并删除该试卷的作答记录与对话记录，不可恢复。确认删除？',
      danger: true,
      okText: '删除',
      onOk() {
        Repo.deletePaper(id);
        UI.toast('试卷已删除');
        render();
      },
    });
  }

  /* 事件委托：ops 按钮优先于整卡跳转 */
  area.addEventListener('click', e => {
    const rn = e.target.closest('[data-rename]');
    if (rn) { e.stopPropagation(); openRename(rn.dataset.rename); return; }
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); openDelete(del.dataset.del); return; }
    if (e.target.closest('#clearSearchBtn')) { search.value = ''; render(); search.focus(); return; }
    const row = e.target.closest('[data-open]');
    if (row) location.href = 'paper.html?p=' + encodeURIComponent(row.dataset.open);
  });

  search.addEventListener('input', render);
  render();
})();
