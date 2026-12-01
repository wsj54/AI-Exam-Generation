/* shell.js — 应用外壳：图标注入 / 导航态 / AI 抽屉 / 吐司 / 弹窗 / 通用小件 */

/* ---------- Lucide 图标（内联，离线可用） ---------- */
const ICONS = {
  library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 20h16a2 2 0 0 0 1.73-2Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
};

function iconSvg(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
}
document.querySelectorAll('.ic[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });

/* ---------- 导航激活态（唯一规则：data-nav 匹配 body[data-page]） ---------- */
const __page = document.body.dataset.page;
document.querySelectorAll('.nav-links a[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === __page));

/* ---------- 通用 UI 小件 ---------- */
const UI = {
  esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },

  toast(msg, type) {
    const wrap = document.getElementById('toastWrap');
    const t = document.createElement('div');
    t.className = 'toast' + (type ? ' toast-' + type : '');
    const ic = type === 'danger' ? 'alert' : type === 'warn' ? 'alert' : 'check';
    t.innerHTML = '<span class="ic" data-icon="' + ic + '"></span><span>' + this.esc(msg) + '</span>';
    wrap.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
  },

  /* 通用弹窗：返回 {close, el} */
  modal(opts) {
    const root = document.getElementById('modalRoot');
    root.hidden = false;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML =
      '<div class="modal' + (opts.wide ? ' modal-wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><b>' + this.esc(opts.title) + '</b><button type="button" class="icon-btn" data-x><span class="ic" data-icon="x"></span></button></div>' +
      '<div class="modal-body">' + (opts.body || '') + '</div>' +
      (opts.footer != null ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div>';
    root.appendChild(backdrop);
    backdrop.querySelectorAll('[data-icon]').forEach(el => { if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon); });
    const close = () => { backdrop.remove(); if (!root.children.length) root.hidden = true; };
    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
    backdrop.querySelector('[data-x]').addEventListener('click', close);
    if (opts.onMount) opts.onMount(backdrop, close);
    return { close, el: backdrop };
  },

  /* 不可逆操作二次确认（INT-P01） */
  confirm(opts) {
    this.modal({
      title: opts.title || '请确认',
      body: '<div class="confirm-text">' + (opts.html || this.esc(opts.text || '')) + '</div>',
      footer: '<button class="btn btn-ghost" data-cancel>取消</button><button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok>' + this.esc(opts.okText || '确认') + '</button>',
      onMount(el, close) {
        el.querySelector('[data-cancel]').addEventListener('click', close);
        el.querySelector('[data-ok]').addEventListener('click', () => { close(); if (opts.onOk) opts.onOk(); });
      },
    });
  },

  /* 状态标签（INT-P06 统一用词） */
  statusTag(status) {
    const map = {
      active: ['作答中', 't-primary'],
      grading: ['判分中', 't-warning'],
      pending: ['待判分', 't-warning'],
      graded: ['已判分', 't-success'],
    };
    const m = map[status];
    return m ? '<span class="tag ' + m[1] + '">' + m[0] + '</span>' : '';
  },

  /* 题型名 */
  qType(t) {
    return { single: '单选题', judge: '判断题', fill: '填空题', subjective: '主观题', listening: '听力题', image: '图片题' }[t] || t;
  },
};

/* ---------- AI 对话抽屉 ---------- */
const Drawer = {
  paperId: null,
  mode: 'plain',
  init() {
    this.$fab = document.getElementById('aiFab');
    this.$el = document.getElementById('aiDrawer');
    this.$scrim = document.getElementById('scrim');
    this.$msgs = document.getElementById('drawerMsgs');
    this.$sub = document.getElementById('drawerSub');
    this.$clear = document.getElementById('drawerClear');
    this.$form = document.getElementById('drawerForm');
    this.$text = document.getElementById('drawerText');
    this.$ctxRow = document.getElementById('ctxRow');
    this.$ctx = document.getElementById('ctxCheck');

    this.paperId = document.body.dataset.paper || null;
    /* 模式：作答页=护栏；其余按页面声明的 aiMode（free/pending/plain） */
    this.mode = __page === 'exam' ? 'guard' : (document.body.dataset.aiMode || 'plain');

    this.$fab.addEventListener('click', () => this.open());
    document.getElementById('drawerClose').addEventListener('click', () => this.close());
    this.$scrim.addEventListener('click', () => this.close());
    this.$form.addEventListener('submit', e => { e.preventDefault(); this.send(); });
    this.$clear.addEventListener('click', () => {
      UI.confirm({ title: '清空对话', text: '将清空当前试卷的全部对话记录，不可恢复。确认清空？', danger: true, okText: '清空', onOk: () => { Repo.clearChat(this.paperId); this.renderHistory(); UI.toast('对话已清空'); } });
    });

    /* 首页无试卷上下文：附带勾选禁用并说明（AS-003） */
    if (!this.paperId) {
      this.$ctxRow.classList.add('disabled');
      this.$ctx.disabled = true;
      this.$ctxRow.title = '当前页面没有打开的试卷，无可附带内容';
    }
    if (this.paperId) this.$clear.hidden = false;

    const paper = this.paperId ? Repo.getPaper(this.paperId) : null;
    this.$sub.textContent = paper ? Repo.displayName(paper) : '未关联试卷';
    if (this.mode === 'pending') {
      const b = document.getElementById('guardBanner');
      b.hidden = false;
      b.innerHTML = '<span class="ic" data-icon="alert"></span>答卷尚未完成判分，判分结束后可自由讨论';
      b.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = iconSvg(el.dataset.icon); });
    } else if (this.mode === 'guard') {
      document.getElementById('guardBanner').hidden = false;
    }
  },

  open() {
    this.$el.classList.add('open');
    this.$el.setAttribute('aria-hidden', 'false');
    this.$scrim.hidden = false;
    this.renderHistory();
    setTimeout(() => this.$text.focus(), 200);
  },
  close() {
    this.$el.classList.remove('open');
    this.$el.setAttribute('aria-hidden', 'true');
    this.$scrim.hidden = true;
  },

  renderHistory() {
    const list = Repo.getChat(this.paperId);
    if (!list.length) {
      this.$msgs.innerHTML = '<div class="chat-empty">暂无对话记录' + (this.paperId ? '' : '。打开一份试卷后，对话将按试卷归集保存。') + '</div>';
      return;
    }
    this.$msgs.innerHTML = list.map(m => this.bubble(m.role, m.text)).join('');
    this.$msgs.scrollTop = this.$msgs.scrollHeight;
  },

  bubble(role, text) {
    return '<div class="msg msg-' + role + '"><div class="msg-ava"><span class="ic" data-icon="' + (role === 'ai' ? 'sparkles' : 'file-text') + '"></span></div><div class="msg-body">' + UI.esc(text) + '</div></div>';
  },

  async send() {
    const text = this.$text.value.trim();
    if (!text) return;
    this.$text.value = '';
    Repo.pushChat(this.paperId, { role: 'user', text, ts: new Date().toISOString() });
    if (!this.paperId) this._appendLocal({ role: 'user', text }); else this.renderHistory();

    const loading = document.createElement('div');
    loading.className = 'msg msg-ai msg-loading';
    loading.innerHTML = '<div class="msg-ava"><span class="ic" data-icon="sparkles"></span></div><div class="msg-body typing"><i></i><i></i><i></i></div>';
    this.$msgs.appendChild(loading);
    this.$msgs.scrollTop = this.$msgs.scrollHeight;

    const { reply } = await api.askAI(text, this.mode);
    loading.remove();
    const msg = { role: 'ai', text: reply, ts: new Date().toISOString() };
    if (this.paperId) { Repo.pushChat(this.paperId, msg); this.renderHistory(); }
    else this._appendLocal(msg);
  },
  _appendLocal(m) {
    const empty = this.$msgs.querySelector('.chat-empty');
    if (empty) empty.remove();
    this.$msgs.insertAdjacentHTML('beforeend', this.bubble(m.role, m.text));
    this.$msgs.scrollTop = this.$msgs.scrollHeight;
  },
};

/* 注入图标后再初始化抽屉（drawer 内部的 data-icon 已在上面统一处理） */
Drawer.init();
