/* settings.js — 设置页：模型配置增删改（AS-002 / BR-017 密钥掩码）+ 通用设置（BR-012 / BR-013） */
(function () {
  const USE_NAMES = { chat: '聊天', gen: '出卷', grade: '判分' };
  const USE_ORDER = ['chat', 'gen', 'grade'];

  function injectIcons(scope) {
    (scope || document).querySelectorAll('[data-icon]').forEach(el => {
      if (ICONS[el.dataset.icon]) el.innerHTML = iconSvg(el.dataset.icon);
    });
  }

  /* ---------- 模型配置 ---------- */
  function usesTags(uses) {
    return USE_ORDER.map(u => {
      const on = (uses || []).includes(u);
      return '<span class="tag ' + (on ? 't-primary' : 't-mute') + '">' + USE_NAMES[u] + '</span>';
    }).join('');
  }

  function renderConfigs() {
    const list = Repo.getConfigs();
    const el = document.getElementById('cfgList');
    el.innerHTML = list.length ? list.map(c =>
      '<div class="cfg-card">'
      + '<div class="cfg-main">'
      + '<b>' + UI.esc(c.name) + '</b>'
      + '<div class="cfg-uses">' + usesTags(c.uses) + '</div>'
      + '<div class="cfg-base">' + UI.esc(c.base) + ' · ' + UI.esc(c.model) + '</div>'
      + '<div class="key-mask"><span class="ic" data-icon="key"></span> ' + UI.esc(c.keyMasked || '本地服务无需密钥') + '</div>'
      + '</div>'
      + '<div>'
      + '<button class="icon-btn" data-edit="' + c.id + '" title="编辑" aria-label="编辑"><span class="ic" data-icon="pencil"></span></button>'
      + '<button class="icon-btn danger" data-del="' + c.id + '" title="删除" aria-label="删除"><span class="ic" data-icon="trash"></span></button>'
      + '</div>'
      + '</div>'
    ).join('')
      : '<div class="empty"><span class="ic" data-icon="settings"></span><b>还没有模型配置</b>点击右上角「新增配置」，添加一个模型服务。</div>';
    injectIcons(el);
    el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openCfgModal(b.dataset.edit)));
    el.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => removeCfg(b.dataset.del)));
  }

  /* 新增 / 编辑：密钥仅以掩码保存（BR-017），编辑留空沿用原值 */
  function openCfgModal(id) {
    const editing = id ? Repo.getConfigs().find(c => c.id === id) : null;
    const uses = editing ? (editing.uses || []) : [];
    UI.modal({
      title: editing ? '编辑配置' : '新增配置',
      wide: true,
      body:
        '<div class="field"><label>名称</label><input class="input" id="cfgName" value="' + UI.esc(editing ? editing.name : '') + '" placeholder="例如：DeepSeek 官方"></div>'
        + '<div class="field"><label>接口地址 base</label><input class="input" id="cfgBase" value="' + UI.esc(editing ? editing.base : '') + '" placeholder="https://api.example.com/v1"></div>'
        + '<div class="field"><label>模型标识 model</label><input class="input" id="cfgModel" value="' + UI.esc(editing ? editing.model : '') + '" placeholder="例如：deepseek-chat"></div>'
        + '<div class="field"><label>API Key</label><input class="input" id="cfgKey" type="password" placeholder="' + (editing ? '留空则保持不变' : '本地服务可留空') + '"><div class="hint">保存后仅显示掩码，不明文回显（BR-017）</div></div>'
        + '<div class="field"><label>用途绑定</label><div>'
        + '<label><input type="checkbox" name="cfgUse" value="chat"' + (uses.includes('chat') ? ' checked' : '') + '> 聊天对话</label> '
        + '<label><input type="checkbox" name="cfgUse" value="gen"' + (uses.includes('gen') ? ' checked' : '') + '> 出卷含核验</label> '
        + '<label><input type="checkbox" name="cfgUse" value="grade"' + (uses.includes('grade') ? ' checked' : '') + '> 判分</label>'
        + '</div></div>',
      footer: '<button class="btn btn-ghost" data-cancel>取消</button><button class="btn btn-primary" data-ok>保存</button>',
      onMount(el, close) {
        el.querySelector('[data-cancel]').addEventListener('click', close);
        el.querySelector('[data-ok]').addEventListener('click', () => {
          const name = el.querySelector('#cfgName').value.trim();
          const base = el.querySelector('#cfgBase').value.trim();
          const model = el.querySelector('#cfgModel').value.trim();
          const key = el.querySelector('#cfgKey').value.trim();
          const useList = Array.prototype.map.call(el.querySelectorAll('input[name="cfgUse"]:checked'), i => i.value);
          if (!name || !base || !model) { UI.toast('请填写名称、接口地址与模型标识', 'danger'); return; }
          let keyMasked;
          if (key) keyMasked = 'sk-****' + key.slice(-4);
          else if (editing) keyMasked = editing.keyMasked; /* 留空则保持不变 */
          else keyMasked = '本地服务无需密钥';
          const list = Repo.getConfigs().map(c => ({ ...c, uses: (c.uses || []).slice() }));
          if (editing) {
            const t = list.find(c => c.id === editing.id);
            Object.assign(t, { name, base, model, keyMasked, uses: useList });
          } else {
            list.push({ id: 'cfg' + Date.now(), name, base, model, keyMasked, uses: useList });
          }
          Repo.saveConfigs(list);
          close();
          UI.toast(editing ? '配置已保存' : '配置已新增');
          renderConfigs();
        });
      },
    });
  }

  /* 删除：不可逆，二次确认（AS-002 / INT-P01） */
  function removeCfg(id) {
    const c = Repo.getConfigs().find(x => x.id === id);
    if (!c) return;
    UI.confirm({
      title: '删除配置',
      text: '删除后该配置绑定的用途将回到未绑定状态，进入对应功能时会提示去设置。',
      danger: true,
      okText: '删除',
      onOk: () => {
        Repo.saveConfigs(Repo.getConfigs().filter(x => x.id !== id));
        UI.toast('已删除配置：' + c.name);
        renderConfigs();
      },
    });
  }

  /* ---------- 通用设置（BR-012 听力默认次数 / BR-013 图片宽度上限） ---------- */
  function fillGeneral() {
    const s = Repo.getSettings();
    document.getElementById('setImageMaxWidth').value = s.imageMaxWidth;
    document.getElementById('setListening').value = s.listeningDefault;
  }

  function bindGeneral() {
    const iw = document.getElementById('setImageMaxWidth');
    iw.addEventListener('change', () => {
      let v = parseInt(iw.value, 10);
      if (isNaN(v) || v < 200) v = 200;
      if (v > 2000) v = 2000;
      iw.value = v;
      const st = Repo.getSettings();
      st.imageMaxWidth = v;
      Repo.saveSettings(st);
      UI.toast('已保存');
    });
    const ln = document.getElementById('setListening');
    ln.addEventListener('change', () => {
      let v = parseInt(ln.value, 10);
      if (isNaN(v) || v < 1) v = 1;
      if (v > 5) v = 5;
      ln.value = v;
      const st = Repo.getSettings();
      st.listeningDefault = v;
      Repo.saveSettings(st);
      UI.toast('已保存');
    });
  }

  /* ---------- 入口 ---------- */
  injectIcons();
  renderConfigs();
  fillGeneral();
  bindGeneral();
  document.getElementById('btnAddCfg').addEventListener('click', () => openCfgModal(null));
})();
