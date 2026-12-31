/* global GeminiClient, TradePrompts, LinkedInDom */

(function () {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'li_trade_settings',
    docs: 'li_trade_docs',
    dailyPlan: 'li_trade_daily_plan',
    recentTopics: 'li_trade_recent_topics',
    connectCounter: 'li_trade_connect_counter'
  };

  const DEFAULT_SETTINGS = {
    apiKey: '',
    model: GeminiClient.DEFAULT_MODEL,
    accountStage: 'warmup',
    dailyMinutes: 60,
    businessProfile: '',
    replyLanguage: 'auto',
    prospectLanguage: 'en'
  };

  let state = {
    settings: Object.assign({}, DEFAULT_SETTINGS),
    docs: [],
    dailyPlan: null,
    recentTopics: [],
    connectCounter: { date: '', count: 0 }
  };

  // Track active AbortControllers per tab so the user can cancel long requests cleanly
  const activeControllers = {
    daily: null,
    prospect: null,
    reply: null
  };

  // Remember the peerName from the last LinkedIn DM read to guard against inserting into the wrong bubble
  let lastReplyTargetPeer = '';
  let lastReplyLanguage = '';
  let editingDocIndex = -1;

  const $ = (id) => document.getElementById(id);

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function weekdayLabel() {
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()];
  }

  let toastTimer = null;
  function showToast(message, type = 'info') {
    const el = $('toast');
    el.textContent = message;
    el.className = `toast ${type}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 5000);
  }

  async function copyTextSafe(text, successMsg) {
    const value = String(text || '');
    if (!value) {
      showToast('没有可复制的内容', 'error');
      return false;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        showToast(successMsg || '已复制到剪贴板', 'success');
        return true;
      }
    } catch (e) {
      // Fall back to execCommand copy below
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        showToast(successMsg || '已复制到剪贴板', 'success');
        return true;
      }
    } catch (e) {
      // Handled below
    }

    showToast('复制失败，请手动选中文本框按 Ctrl+C / Cmd+C 复制', 'error');
    return false;
  }

  function switchTab(target) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === target);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${target}`);
    });
  }

  function normalizeDoc(doc) {
    return {
      name: String((doc && doc.name) || '未命名资料'),
      content: String((doc && doc.content) || ''),
      addedAt: (doc && doc.addedAt) || todayKey(),
      enabled: doc && doc.enabled === false ? false : true,
      scope: doc && doc.scope && TradePrompts.DOC_SCOPES[doc.scope] ? doc.scope : 'all'
    };
  }

  function normalizeConnectCounter(raw) {
    const today = todayKey();
    if (!raw || raw.date !== today) {
      return { date: today, count: 0 };
    }
    return { date: today, count: Math.max(0, Number(raw.count) || 0) };
  }

  async function callGemini(options) {
    const check = GeminiClient.validateApiKey(state.settings.apiKey);
    if (!check.valid) {
      throw new Error(check.message);
    }

    // Side panel has direct host_permissions for generativelanguage.googleapis.com,
    // avoiding MV3 Service Worker 30s sleep disconnects and allowing clean AbortController cancellation.
    return GeminiClient.generateContent(
      Object.assign(
        {
          apiKey: check.key,
          model: state.settings.model || GeminiClient.DEFAULT_MODEL
        },
        options
      )
    );
  }

  async function saveStorage(partial) {
    await chrome.storage.local.set(partial);
  }

  function populateLanguageSelects() {
    const langs = TradePrompts.REPLY_LANGUAGES;
    const fill = (selectEl, includeAuto) => {
      selectEl.textContent = '';
      Object.keys(langs).forEach((key) => {
        if (!includeAuto && key === 'auto') return;
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = langs[key].label;
        selectEl.appendChild(opt);
      });
    };
    fill($('reply-language'), true);
    fill($('prospect-language'), false);
  }

  async function loadAll() {
    populateLanguageSelects();
    const data = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
    state.settings = Object.assign({}, DEFAULT_SETTINGS, data[STORAGE_KEYS.settings] || {});
    state.docs = Array.isArray(data[STORAGE_KEYS.docs]) ? data[STORAGE_KEYS.docs].map(normalizeDoc) : [];
    state.dailyPlan = data[STORAGE_KEYS.dailyPlan] || null;
    state.recentTopics = Array.isArray(data[STORAGE_KEYS.recentTopics]) ? data[STORAGE_KEYS.recentTopics] : [];
    state.connectCounter = normalizeConnectCounter(data[STORAGE_KEYS.connectCounter]);

    $('reply-language').value = state.settings.replyLanguage || 'auto';
    $('prospect-language').value = state.settings.prospectLanguage || 'en';

    renderHeader();
    renderOnboardingBanner();
    renderSettingsForm();
    renderDocsList();
    renderDailyPlan();
  }

  function renderOnboardingBanner() {
    const hasKey = Boolean(String(state.settings.apiKey || '').trim());
    $('onboarding-banner').hidden = hasKey;
  }

  function renderConnectCounter() {
    state.connectCounter = normalizeConnectCounter(state.connectCounter);
    const stage = TradePrompts.ACCOUNT_STAGES[state.settings.accountStage] || TradePrompts.ACCOUNT_STAGES.warmup;
    const max = stage.dailyConnectMax || 5;
    const count = state.connectCounter.count;

    $('connect-count-text').textContent = `${count} / ${max}`;
    const bar = $('connect-counter-bar');
    const hint = $('connect-status-hint');

    bar.classList.remove('warn', 'danger');
    if (count >= max) {
      bar.classList.add('danger');
      hint.textContent = '（已达今日上限，建议停加）';
    } else if (count >= Math.max(1, max - 1)) {
      bar.classList.add('warn');
      hint.textContent = '（接近上限）';
    } else {
      hint.textContent = '';
    }
  }

  async function adjustConnectCounter(delta) {
    state.connectCounter = normalizeConnectCounter(state.connectCounter);
    state.connectCounter.count = Math.max(0, state.connectCounter.count + delta);
    await saveStorage({ [STORAGE_KEYS.connectCounter]: state.connectCounter });
    renderConnectCounter();

    const stage = TradePrompts.ACCOUNT_STAGES[state.settings.accountStage] || TradePrompts.ACCOUNT_STAGES.warmup;
    if (delta > 0 && state.connectCounter.count >= stage.dailyConnectMax) {
      showToast(`今日已达账号阶段加好友上限（${stage.dailyConnectMax} 人），建议今天就停手以防风控`, 'error');
    }
  }

  function renderHeader() {
    const stage = TradePrompts.ACCOUNT_STAGES[state.settings.accountStage] || TradePrompts.ACCOUNT_STAGES.warmup;
    $('stage-badge').textContent = stage.label.split('（')[0];
    $('today-label').textContent = `${todayKey()} ${weekdayLabel()} · 预算 ${state.settings.dailyMinutes || 60} 分钟`;

    const activeDocs = state.docs.filter((d) => d.enabled !== false);
    if (state.docs.length === 0) {
      $('docs-status').textContent = '尚未上传运营文件（可在「资料与设置」上传，插件将按文件执行）';
    } else {
      const activeChars = activeDocs.reduce((sum, d) => sum + (d.content ? d.content.length : 0), 0);
      $('docs-status').textContent =
        `已启用 ${activeDocs.length}/${state.docs.length} 份运营文件（共 ${activeChars.toLocaleString()} 字）`;
    }

    renderConnectCounter();
  }

  function renderSettingsForm() {
    $('api-key').value = state.settings.apiKey || '';
    $('model-name').value = state.settings.model || GeminiClient.DEFAULT_MODEL;
    $('account-stage').value = state.settings.accountStage || 'warmup';
    $('daily-minutes').value = state.settings.dailyMinutes || 60;
    $('business-profile').value = state.settings.businessProfile || '';
    updateSettingsDirtyState();
  }

  function readSettingsFromForm() {
    return Object.assign({}, state.settings, {
      apiKey: $('api-key').value.trim(),
      model: $('model-name').value.trim() || GeminiClient.DEFAULT_MODEL,
      accountStage: $('account-stage').value || 'warmup',
      dailyMinutes: Math.max(15, Math.min(240, Number($('daily-minutes').value) || 60)),
      businessProfile: $('business-profile').value.trim()
    });
  }

  function updateSettingsDirtyState() {
    const draft = readSettingsFromForm();
    const isDirty =
      draft.apiKey !== (state.settings.apiKey || '') ||
      draft.model !== (state.settings.model || GeminiClient.DEFAULT_MODEL) ||
      draft.accountStage !== (state.settings.accountStage || 'warmup') ||
      draft.dailyMinutes !== (state.settings.dailyMinutes || 60) ||
      draft.businessProfile !== (state.settings.businessProfile || '');
    $('settings-dirty-hint').hidden = !isDirty;
  }

  function openDocEditor(idx) {
    const doc = state.docs[idx];
    if (!doc) return;
    editingDocIndex = idx;
    $('doc-editor-name').value = doc.name;
    $('doc-editor-content').value = doc.content;
    $('doc-editor-chars').textContent = `${doc.content.length.toLocaleString()} 字`;
    $('doc-editor-panel').hidden = false;
    $('doc-editor-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function closeDocEditor() {
    editingDocIndex = -1;
    $('doc-editor-panel').hidden = true;
  }

  async function saveDocEditor() {
    if (editingDocIndex < 0 || !state.docs[editingDocIndex]) return;
    const name = $('doc-editor-name').value.trim();
    const content = $('doc-editor-content').value.trim();
    if (!name || !content) {
      showToast('文档名称和正文不能为空', 'error');
      return;
    }
    state.docs[editingDocIndex].name = name;
    state.docs[editingDocIndex].content = content;
    await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
    closeDocEditor();
    renderHeader();
    renderDocsList();
    showToast(`已更新运营文件「${name}」`, 'success');
  }

  function renderDocsList() {
    const list = $('docs-list');
    list.textContent = '';

    if (state.docs.length === 0) {
      $('docs-total').textContent = '当前未上传任何运营文件。';
      return;
    }

    const activeDocs = state.docs.filter((d) => d.enabled !== false);
    const activeChars = activeDocs.reduce((sum, d) => sum + (d.content ? d.content.length : 0), 0);
    const warn = activeChars > 25000
      ? '（提示：已启用内容较长，单次调用多耗 Token，超过 30,000 字将自动截断，可按场景拆分开关）'
      : '';
    $('docs-total').textContent =
      `共 ${state.docs.length} 份文件，已启用 ${activeDocs.length} 份（${activeChars.toLocaleString()} 字）${warn}`;

    state.docs.forEach((doc, idx) => {
      const item = document.createElement('div');
      item.className = `doc-item${doc.enabled === false ? ' disabled' : ''}`;

      const top = document.createElement('div');
      top.className = 'doc-top';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = doc.enabled !== false;
      cb.title = '勾选表示在生成建议时生效';
      cb.addEventListener('change', async () => {
        doc.enabled = cb.checked;
        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        renderHeader();
        renderDocsList();
      });

      const info = document.createElement('div');
      info.className = 'doc-info';
      const name = document.createElement('div');
      name.className = 'doc-name';
      name.textContent = doc.name;
      const size = document.createElement('div');
      size.className = 'doc-size';
      size.textContent = `${(doc.content || '').length.toLocaleString()} 字 · ${doc.addedAt || ''}`;
      info.append(name, size);

      top.append(cb, info);

      const controls = document.createElement('div');
      controls.className = 'doc-controls';

      const scopeSel = document.createElement('select');
      scopeSel.className = 'doc-scope-select';
      Object.keys(TradePrompts.DOC_SCOPES).forEach((scopeKey) => {
        const opt = document.createElement('option');
        opt.value = scopeKey;
        opt.textContent = TradePrompts.DOC_SCOPES[scopeKey];
        scopeSel.appendChild(opt);
      });
      scopeSel.value = doc.scope || 'all';
      scopeSel.addEventListener('change', async () => {
        doc.scope = scopeSel.value;
        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        showToast(`「${doc.name}」已设为：${TradePrompts.DOC_SCOPES[doc.scope]}`, 'info');
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn tiny secondary';
      editBtn.textContent = '查看/编辑';
      editBtn.addEventListener('click', () => openDocEditor(idx));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn tiny danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', async () => {
        if (editingDocIndex === idx) closeDocEditor();
        state.docs.splice(idx, 1);
        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        renderHeader();
        renderDocsList();
        showToast(`已删除「${doc.name}」`, 'info');
      });

      controls.append(scopeSel, editBtn, delBtn);
      item.append(top, controls);
      list.appendChild(item);
    });
  }

  /**
   * Reusable helper to attach live 200-char guardrail + one-click shorten button to any connection-note textarea.
   */
  function attachNoteGuardrail({ textarea, badgeEl, shortenBtn, zhEl, language, onChange }) {
    const limit = TradePrompts.CONNECTION_NOTE_LIMIT;
    const refresh = () => {
      const len = textarea.value.length;
      const over = len > limit;
      badgeEl.textContent = over ? `${len} / ${limit} 字 · 超限` : `${len} / ${limit} 字符`;
      badgeEl.className = `char-badge ${over ? 'char-over' : 'char-ok'}`;
      textarea.classList.toggle('over-limit', over);
      if (shortenBtn) {
        shortenBtn.hidden = !over;
      }
    };

    textarea.addEventListener('input', () => {
      refresh();
      if (onChange) onChange(textarea.value);
    });

    if (shortenBtn) {
      shortenBtn.addEventListener('click', async () => {
        const current = textarea.value.trim();
        if (!current) return;
        shortenBtn.disabled = true;
        const prevText = shortenBtn.textContent;
        shortenBtn.textContent = '精简中...';
        try {
          const raw = await callGemini({
            systemPrompt: TradePrompts.buildSystemPrompt(state.settings, state.docs, 'prospect'),
            userPrompt: TradePrompts.buildShortenNotePrompt({
              text: current,
              maxChars: limit,
              language: language || ''
            }),
            responseMimeType: 'application/json',
            responseSchema: TradePrompts.SINGLE_DRAFT_SCHEMA
          });
          const parsed = TradePrompts.parseSingleDraft(raw);
          if (!parsed) throw new Error('精简返回格式异常，请重试');
          textarea.value = parsed.text;
          if (zhEl && parsed.zh) {
            zhEl.textContent = `中文大意：${parsed.zh}`;
          }
          refresh();
          if (onChange) onChange(parsed.text, parsed.zh);
          showToast(
            parsed.text.length <= limit
              ? `已精简至 ${parsed.text.length} 字符（符合 ≤${limit} 红线）`
              : `已精简至 ${parsed.text.length} 字符，仍略超 ${limit} 字可再点一次或微调`,
            parsed.text.length <= limit ? 'success' : 'info'
          );
        } catch (err) {
          showToast(err.message || '精简失败', 'error');
        } finally {
          shortenBtn.disabled = false;
          shortenBtn.textContent = prevText;
        }
      });
    }

    refresh();
  }

  function renderDailyPlan() {
    const summaryEl = $('daily-summary');
    const listEl = $('daily-tasks');
    listEl.textContent = '';

    const plan = state.dailyPlan;
    const isToday = plan && plan.date === todayKey();

    if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length === 0) {
      summaryEl.hidden = true;
      $('progress-label').textContent = '今日尚未生成计划，点右侧按钮生成';
      return;
    }

    const doneCount = plan.tasks.filter((t) => t.done).length;
    $('progress-label').textContent = isToday
      ? `今日进度：${doneCount} / ${plan.tasks.length} 项已完成`
      : `显示的是 ${plan.date} 的计划，建议点「生成今日计划」刷新`;

    if (plan.summary) {
      summaryEl.textContent = `📌 今日指引：${plan.summary}`;
      summaryEl.hidden = false;
    } else {
      summaryEl.hidden = true;
    }

    plan.tasks.forEach((task) => {
      const card = document.createElement('div');
      card.className = `task-card${task.done ? ' done' : ''}`;

      const header = document.createElement('div');
      header.className = 'task-header';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(task.done);
      cb.addEventListener('change', async () => {
        task.done = cb.checked;
        await saveStorage({ [STORAGE_KEYS.dailyPlan]: state.dailyPlan });
        renderDailyPlan();
      });

      const titleWrap = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'task-title';
      title.textContent = task.title;
      const meta = document.createElement('div');
      meta.className = 'task-meta';
      meta.textContent = `${task.category} · 建议约 ${task.minutes} 分钟`;
      titleWrap.append(title, meta);

      header.append(cb, titleWrap);
      card.appendChild(header);

      if (task.steps) {
        const steps = document.createElement('div');
        steps.className = 'task-steps';
        steps.textContent = task.steps;
        card.appendChild(steps);
      }

      if (task.draftText) {
        const isNote = TradePrompts.isConnectionNoteDraft(task.draftLabel);
        const box = document.createElement('div');
        box.className = 'draft-box';

        const head = document.createElement('div');
        head.className = 'draft-head';

        const lbl = document.createElement('span');
        lbl.className = 'draft-label';
        lbl.textContent = `✍️ ${task.draftLabel || '英文草稿'}`;

        const badge = document.createElement('span');
        badge.className = 'char-badge';
        badge.textContent = `${task.draftText.length} 字符`;

        head.append(lbl, badge);
        box.appendChild(head);

        let zhEl = null;
        if (task.draftZh) {
          zhEl = document.createElement('div');
          zhEl.className = 'draft-zh';
          zhEl.textContent = `中文大意：${task.draftZh}`;
          box.appendChild(zhEl);
        }

        const editor = document.createElement('textarea');
        editor.className = 'draft-editor';
        editor.rows = isNote ? 3 : 4;
        editor.value = task.draftText;
        box.appendChild(editor);

        const actions = document.createElement('div');
        actions.className = 'reply-actions';

        let shortenBtn = null;
        if (isNote) {
          shortenBtn = document.createElement('button');
          shortenBtn.type = 'button';
          shortenBtn.className = 'btn tiny warning';
          shortenBtn.textContent = '精简至 ≤200 字';
          shortenBtn.hidden = task.draftText.length <= TradePrompts.CONNECTION_NOTE_LIMIT;
          actions.appendChild(shortenBtn);
        }

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn small secondary';
        copyBtn.textContent = '复制草稿';
        copyBtn.addEventListener('click', () => copyTextSafe(editor.value, '草稿已复制'));
        actions.appendChild(copyBtn);

        if (isNote) {
          const fillNoteBtn = document.createElement('button');
          fillNoteBtn.type = 'button';
          fillNoteBtn.className = 'btn small primary';
          fillNoteBtn.textContent = '填入备注框';
          fillNoteBtn.addEventListener('click', () => insertNoteToActiveTab(editor.value));
          actions.appendChild(fillNoteBtn);
        }

        box.appendChild(actions);
        card.appendChild(box);

        if (isNote) {
          attachNoteGuardrail({
            textarea: editor,
            badgeEl: badge,
            shortenBtn,
            zhEl,
            onChange: async (newText, newZh) => {
              task.draftText = newText;
              if (newZh) task.draftZh = newZh;
              await saveStorage({ [STORAGE_KEYS.dailyPlan]: state.dailyPlan });
            }
          });
        } else {
          editor.addEventListener('input', () => {
            badge.textContent = `${editor.value.length} 字符`;
            task.draftText = editor.value;
          });
          editor.addEventListener('blur', () => {
            saveStorage({ [STORAGE_KEYS.dailyPlan]: state.dailyPlan });
          });
        }
      }

      listEl.appendChild(card);
    });
  }

  async function generateDailyPlan() {
    // Guard against accidentally overwriting today's checked-off progress
    if (
      state.dailyPlan &&
      state.dailyPlan.date === todayKey() &&
      Array.isArray(state.dailyPlan.tasks) &&
      state.dailyPlan.tasks.some((t) => t.done)
    ) {
      const ok = window.confirm('今天已有已勾选完成的任务，重新生成会覆盖当前进度，确定继续吗？');
      if (!ok) return;
    }

    const btn = $('btn-generate-daily');
    const abortBtn = $('btn-abort-daily');
    const controller = new AbortController();
    activeControllers.daily = controller;

    btn.disabled = true;
    btn.textContent = '生成中...';
    abortBtn.hidden = false;
    showToast(`正在用 ${state.settings.model || GeminiClient.DEFAULT_MODEL} 制定今日领英运营计划...`, 'info');

    try {
      const systemPrompt = TradePrompts.buildSystemPrompt(state.settings, state.docs, 'daily');
      const userPrompt = TradePrompts.buildDailyPlanPrompt({
        today: todayKey(),
        weekday: weekdayLabel(),
        dailyMinutes: state.settings.dailyMinutes,
        accountStage: state.settings.accountStage,
        extraFocus: $('daily-extra-focus').value,
        recentTopics: state.recentTopics.slice(-6)
      });

      const raw = await callGemini({
        systemPrompt,
        userPrompt,
        responseMimeType: 'application/json',
        responseSchema: TradePrompts.DAILY_PLAN_SCHEMA,
        signal: controller.signal
      });
      const parsed = TradePrompts.parseDailyPlan(raw);
      if (!parsed) {
        throw new Error('模型返回格式异常，请重试一次');
      }

      state.dailyPlan = Object.assign({ date: todayKey() }, parsed);
      const newTopics = parsed.tasks.map((t) => t.title).slice(0, 3);
      state.recentTopics = state.recentTopics.concat(newTopics).slice(-12);

      await saveStorage({
        [STORAGE_KEYS.dailyPlan]: state.dailyPlan,
        [STORAGE_KEYS.recentTopics]: state.recentTopics
      });

      renderDailyPlan();
      showToast('今日领英运营计划已生成（已缓存，今天不重复扣费）', 'success');
    } catch (error) {
      if (error && error.isAborted) {
        showToast('已取消生成今日计划', 'info');
      } else {
        showToast(error.message || '生成失败', 'error');
      }
    } finally {
      activeControllers.daily = null;
      btn.disabled = false;
      btn.textContent = '重新生成今日计划';
      abortBtn.hidden = true;
    }
  }

  async function getActiveLinkedInTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.id || !tab.url || !tab.url.startsWith('https://www.linkedin.com/')) {
      throw new Error('请先切到已打开的领英（linkedin.com）标签页，或使用下方「手动粘贴兜底」');
    }
    return tab;
  }

  async function insertReplyToActiveTab(text) {
    try {
      const tab = await getActiveLinkedInTab();
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: LinkedInDom.insertLinkedInReplyInPage,
        args: [text, lastReplyTargetPeer]
      });
      const res = results && results[0] && results[0].result;
      if (res && res.ok) {
        const prefix = res.replaced ? '已替换输入框原有内容' : '已填入领英输入框';
        const peerNote = res.targetPeer ? `（对象：${res.targetPeer}）` : '';
        showToast(`${prefix}${peerNote}，请检查后手动发送`, 'success');
      } else {
        showToast((res && res.error) || '填入失败，请点「复制」手动粘贴', 'error');
      }
    } catch (error) {
      showToast(error.message || '填入失败，请点「复制」手动粘贴', 'error');
    }
  }

  async function insertNoteToActiveTab(text) {
    if (text.length > TradePrompts.CONNECTION_NOTE_LIMIT) {
      showToast(`当前备注 ${text.length} 字符，超过领英免费版 200 字符上限，建议先点「精简至 ≤200 字」`, 'error');
      return;
    }
    try {
      const tab = await getActiveLinkedInTab();
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: LinkedInDom.insertLinkedInNoteInPage,
        args: [text]
      });
      const res = results && results[0] && results[0].result;
      if (res && res.ok) {
        showToast('已填入领英「添加备注」框（发送后记得点顶部 +1 记录风控配额）', 'success');
      } else {
        showToast((res && res.error) || '未检测到已打开的备注框，请点「复制」手动粘贴', 'error');
      }
    } catch (error) {
      showToast(error.message || '填入失败，请点「复制」手动粘贴', 'error');
    }
  }

  // ===== Tab 2: Prospect Research & Icebreaker =====

  function renderProspectAnalysis(rawText, profileInfo) {
    const peerBar = $('prospect-peer-bar');
    const typeLabel = profileInfo.pageType === 'company' ? '公司主页' : (profileInfo.pageType === 'profile' ? '个人主页' : '手动资料');
    if (profileInfo && (profileInfo.name || profileInfo.headline)) {
      peerBar.textContent = `背调对象（${typeLabel}）：${profileInfo.name || '未知'}${profileInfo.headline ? ' · ' + profileInfo.headline : ''}`;
      peerBar.hidden = false;
    } else {
      peerBar.hidden = true;
    }

    const out = $('prospect-output');
    out.textContent = '';

    const data = TradePrompts.parseProspectAnalysis(rawText);
    if (!data) {
      const card = document.createElement('div');
      card.className = 'card';
      const body = document.createElement('div');
      body.className = 'section-body';
      body.textContent = rawText;
      card.appendChild(body);
      out.appendChild(card);
      return;
    }

    // Match rating card
    const matchCard = document.createElement('div');
    matchCard.className = `card match-card level-${data.matchLevel}`;
    const matchHead = document.createElement('div');
    matchHead.className = 'match-head';
    const pill = document.createElement('span');
    pill.className = `match-pill level-${data.matchLevel}`;
    pill.textContent = data.matchLabel || `${data.matchLevel}级匹配`;
    matchHead.appendChild(pill);

    const reasonBody = document.createElement('div');
    reasonBody.className = 'section-body';
    reasonBody.textContent = data.matchReason || '（无）';
    matchCard.append(matchHead, reasonBody);
    out.appendChild(matchCard);

    if (data.buyerInsights) {
      const insightsCard = document.createElement('div');
      insightsCard.className = 'card';
      const lbl = document.createElement('div');
      lbl.className = 'section-label';
      lbl.textContent = '🔎 关键背景与切入点';
      const body = document.createElement('div');
      body.className = 'section-body';
      body.textContent = data.buyerInsights;
      insightsCard.append(lbl, body);
      out.appendChild(insightsCard);
    }

    // Customized connection notes with 200-char guardrail
    data.connectionNotes.forEach((note, idx) => {
      const card = document.createElement('div');
      card.className = 'reply-card';

      const head = document.createElement('div');
      head.className = 'draft-head';

      const left = document.createElement('div');
      const lbl = document.createElement('span');
      lbl.className = 'draft-label';
      lbl.textContent = `🤝 加好友备注 ${idx + 1}：${note.angle}`;
      left.appendChild(lbl);
      if (note.language) {
        const langPill = document.createElement('span');
        langPill.className = 'lang-pill';
        langPill.textContent = note.language;
        left.appendChild(langPill);
      }

      const badge = document.createElement('span');
      badge.className = 'char-badge';
      head.append(left, badge);
      card.appendChild(head);

      const zhEl = document.createElement('div');
      zhEl.className = 'draft-zh';
      zhEl.textContent = note.zh ? `中文大意：${note.zh}` : '';
      if (note.zh) card.appendChild(zhEl);

      const editor = document.createElement('textarea');
      editor.className = 'draft-editor';
      editor.rows = 3;
      editor.value = note.text;
      card.appendChild(editor);

      const actions = document.createElement('div');
      actions.className = 'reply-actions';

      const shortenBtn = document.createElement('button');
      shortenBtn.type = 'button';
      shortenBtn.className = 'btn tiny warning';
      shortenBtn.textContent = '精简至 ≤200 字';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn small secondary';
      copyBtn.textContent = '复制备注';
      copyBtn.addEventListener('click', () => copyTextSafe(editor.value, '定制加好友备注已复制'));

      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'btn small primary';
      fillBtn.textContent = '填入备注框';
      fillBtn.addEventListener('click', () => insertNoteToActiveTab(editor.value));

      actions.append(shortenBtn, copyBtn, fillBtn);
      card.appendChild(actions);
      out.appendChild(card);

      attachNoteGuardrail({
        textarea: editor,
        badgeEl: badge,
        shortenBtn,
        zhEl,
        language: note.language
      });
    });

    // First message after connection accepted
    if (data.firstMessage) {
      const card = document.createElement('div');
      card.className = 'reply-card';

      const head = document.createElement('div');
      head.className = 'draft-head';
      const lbl = document.createElement('span');
      lbl.className = 'draft-label';
      lbl.textContent = '💬 通过好友后的第一条破冰私信';
      head.appendChild(lbl);
      if (data.firstMessage.language) {
        const langPill = document.createElement('span');
        langPill.className = 'lang-pill';
        langPill.textContent = data.firstMessage.language;
        head.appendChild(langPill);
      }
      card.appendChild(head);

      if (data.firstMessage.zh) {
        const zhEl = document.createElement('div');
        zhEl.className = 'draft-zh';
        zhEl.textContent = `中文大意：${data.firstMessage.zh}`;
        card.appendChild(zhEl);
      }

      const editor = document.createElement('textarea');
      editor.className = 'draft-editor';
      editor.rows = 4;
      editor.value = data.firstMessage.text;
      card.appendChild(editor);

      const actions = document.createElement('div');
      actions.className = 'reply-actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn small primary';
      copyBtn.textContent = '复制首条私信';
      copyBtn.addEventListener('click', () => copyTextSafe(editor.value, '破冰私信已复制'));
      actions.appendChild(copyBtn);
      card.appendChild(actions);

      out.appendChild(card);
    }
  }

  async function runProspectGeneration(payload, triggerBtn, originalLabel) {
    const abortBtn = $('btn-abort-prospect');
    const controller = new AbortController();
    activeControllers.prospect = controller;

    triggerBtn.disabled = true;
    triggerBtn.textContent = '背调分析中...';
    abortBtn.hidden = false;
    showToast(`正在用 ${state.settings.model || GeminiClient.DEFAULT_MODEL} 评估客户并生成定制破冰...`, 'info');

    try {
      const lang = $('prospect-language').value || 'en';
      const systemPrompt = TradePrompts.buildSystemPrompt(state.settings, state.docs, 'prospect');
      const userPrompt = TradePrompts.buildProspectPrompt(
        Object.assign({}, payload, {
          extraNote: $('prospect-extra-note').value,
          language: lang
        })
      );

      const raw = await callGemini({
        systemPrompt,
        userPrompt,
        responseMimeType: 'application/json',
        responseSchema: TradePrompts.PROSPECT_ANALYSIS_SCHEMA,
        signal: controller.signal
      });
      renderProspectAnalysis(raw, payload);
      showToast('客户背调与定制破冰已生成', 'success');
    } catch (error) {
      if (error && error.isAborted) {
        showToast('已取消背调分析', 'info');
      } else {
        showToast(error.message || '生成失败', 'error');
      }
    } finally {
      activeControllers.prospect = null;
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalLabel;
      abortBtn.hidden = true;
    }
  }

  async function handleReadProspectAndAnalyze() {
    const btn = $('btn-read-prospect');
    try {
      const tab = await getActiveLinkedInTab();
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: LinkedInDom.readLinkedInProfileInPage
      });
      const extracted = results && results[0] && results[0].result;
      if (!extracted || !extracted.ok) {
        showToast((extracted && extracted.error) || '读取当前主页失败', 'error');
        return;
      }
      await runProspectGeneration(extracted, btn, '🔍 读取当前领英主页并背调破冰');
    } catch (error) {
      showToast(error.message || '无法读取当前标签页', 'error');
    }
  }

  async function handleManualProspect() {
    const info = $('manual-prospect-info').value.trim();
    if (!info) {
      showToast('请先粘贴客户或公司资料', 'error');
      return;
    }
    const name = $('manual-prospect-name').value.trim();
    await runProspectGeneration(
      { pageType: 'manual', name, headline: '', about: info },
      $('btn-manual-prospect'),
      '按粘贴资料生成背调与破冰'
    );
  }

  // ===== Tab 3: Multilingual DM Reply Copilot =====

  async function refineSingleReply({ editor, zhEl, language, instruction, triggerBtn }) {
    const current = editor.value.trim();
    if (!current) return;
    triggerBtn.disabled = true;
    const prev = triggerBtn.textContent;
    triggerBtn.textContent = '...';
    try {
      const raw = await callGemini({
        systemPrompt: TradePrompts.buildSystemPrompt(state.settings, state.docs, 'reply'),
        userPrompt: TradePrompts.buildRefineReplyPrompt({
          originalText: current,
          instruction,
          peerName: lastReplyTargetPeer,
          language: language || lastReplyLanguage
        }),
        responseMimeType: 'application/json',
        responseSchema: TradePrompts.SINGLE_DRAFT_SCHEMA
      });
      const parsed = TradePrompts.parseSingleDraft(raw);
      if (!parsed) throw new Error('微调返回格式异常，请重试');
      editor.value = parsed.text;
      if (zhEl && parsed.zh) {
        zhEl.textContent = `中文大意：${parsed.zh}`;
      }
      showToast(`已按「${prev}」微调该条回复`, 'success');
    } catch (err) {
      showToast(err.message || '微调失败', 'error');
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = prev;
    }
  }

  function renderReplyAdvice(rawText, peerInfo) {
    lastReplyTargetPeer = (peerInfo && peerInfo.peerName) || '';
    const out = $('reply-output');
    out.textContent = '';

    const advice = TradePrompts.parseReplyAdvice(rawText);
    lastReplyLanguage = (advice && advice.detectedLanguage) || '';

    const peerBar = $('reply-peer-bar');
    if (peerInfo && (peerInfo.peerName || peerInfo.peerHeadline || lastReplyLanguage)) {
      const parts = [];
      if (peerInfo.peerName) parts.push(`当前对象：${peerInfo.peerName}`);
      if (peerInfo.peerHeadline) parts.push(peerInfo.peerHeadline);
      if (lastReplyLanguage) parts.push(`识别语言：${lastReplyLanguage}`);
      if (peerInfo.openCount && peerInfo.openCount > 1) {
        parts.push(`已开启多窗口防错填校验`);
      }
      peerBar.textContent = parts.join(' · ');
      peerBar.hidden = false;
    } else {
      peerBar.hidden = true;
    }

    if (!advice) {
      const card = document.createElement('div');
      card.className = 'card';
      const body = document.createElement('div');
      body.className = 'section-body';
      body.textContent = rawText;
      card.appendChild(body);
      out.appendChild(card);
      return;
    }

    const addSection = (label, text) => {
      const card = document.createElement('div');
      card.className = 'card';
      const lbl = document.createElement('div');
      lbl.className = 'section-label';
      lbl.textContent = label;
      const body = document.createElement('div');
      body.className = 'section-body';
      body.textContent = text || '（无）';
      card.append(lbl, body);
      out.appendChild(card);
    };

    addSection('📝 对方消息 · 中文翻译', advice.translation);
    addSection('🎯 买家身份与意图分析', advice.intent);

    advice.replies.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'reply-card';

      const head = document.createElement('div');
      head.className = 'draft-head';
      const lbl = document.createElement('span');
      lbl.className = 'draft-label';
      lbl.textContent = `方案 ${idx + 1}：${item.tone}`;
      head.appendChild(lbl);
      if (item.language) {
        const langPill = document.createElement('span');
        langPill.className = 'lang-pill';
        langPill.textContent = item.language;
        head.appendChild(langPill);
      }
      card.appendChild(head);

      const zhEl = document.createElement('div');
      zhEl.className = 'draft-zh';
      if (item.zh) {
        zhEl.textContent = `中文大意：${item.zh}`;
        card.appendChild(zhEl);
      }

      const editor = document.createElement('textarea');
      editor.className = 'draft-editor';
      editor.rows = 4;
      editor.value = item.text;
      card.appendChild(editor);

      // Quick one-click tone refine controls
      const refineRow = document.createElement('div');
      refineRow.className = 'refine-row';
      const refineLbl = document.createElement('span');
      refineLbl.className = 'refine-label';
      refineLbl.textContent = '快捷微调：';
      refineRow.appendChild(refineLbl);

      const presets = [
        { label: '更简短', instruction: '精简为 1–2 句，更短更直接，保留核心意思' },
        { label: '更正式', instruction: '调整为更专业稳重的 B2B 商务语气' },
        { label: '引流邮箱/WA', instruction: '自然顺滑地引导对方留下邮箱或 WhatsApp，方便发送产品目录与报价' }
      ];
      presets.forEach((preset) => {
        const rBtn = document.createElement('button');
        rBtn.type = 'button';
        rBtn.className = 'btn tiny secondary';
        rBtn.textContent = preset.label;
        rBtn.addEventListener('click', () =>
          refineSingleReply({
            editor,
            zhEl,
            language: item.language,
            instruction: preset.instruction,
            triggerBtn: rBtn
          })
        );
        refineRow.appendChild(rBtn);
      });
      card.appendChild(refineRow);

      const actions = document.createElement('div');
      actions.className = 'reply-actions';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn small secondary';
      copyBtn.textContent = '复制回复';
      copyBtn.addEventListener('click', () => copyTextSafe(editor.value, '外语回复已复制'));

      const insertBtn = document.createElement('button');
      insertBtn.type = 'button';
      insertBtn.className = 'btn small primary';
      insertBtn.textContent = '填入输入框';
      insertBtn.addEventListener('click', () => insertReplyToActiveTab(editor.value));

      actions.append(copyBtn, insertBtn);
      card.appendChild(actions);
      out.appendChild(card);
    });
  }

  async function runReplyGeneration(payload, triggerBtn, originalLabel) {
    const abortBtn = $('btn-abort-reply');
    const controller = new AbortController();
    activeControllers.reply = controller;

    triggerBtn.disabled = true;
    triggerBtn.textContent = '分析中...';
    abortBtn.hidden = false;
    showToast(`正在用 ${state.settings.model || GeminiClient.DEFAULT_MODEL} 分析私信并生成建议...`, 'info');

    try {
      const replyLanguage = $('reply-language').value || 'auto';
      const systemPrompt = TradePrompts.buildSystemPrompt(state.settings, state.docs, 'reply');
      const userPrompt = TradePrompts.buildReplyPrompt({
        peerName: payload.peerName,
        peerHeadline: payload.peerHeadline,
        conversation: payload.conversation,
        extraNote: $('reply-extra-note').value,
        replyLanguage
      });

      const raw = await callGemini({
        systemPrompt,
        userPrompt,
        responseMimeType: 'application/json',
        responseSchema: TradePrompts.REPLY_ADVICE_SCHEMA,
        signal: controller.signal
      });
      renderReplyAdvice(raw, payload);
      showToast('回复建议已生成（可直接微调后填入，请审核再手动发送）', 'success');
    } catch (error) {
      if (error && error.isAborted) {
        showToast('已取消私信分析', 'info');
      } else {
        showToast(error.message || '生成失败', 'error');
      }
    } finally {
      activeControllers.reply = null;
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalLabel;
      abortBtn.hidden = true;
    }
  }

  async function handleReadLinkedInAndReply() {
    const btn = $('btn-read-reply');
    try {
      const tab = await getActiveLinkedInTab();
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: LinkedInDom.readLinkedInConversationInPage
      });
      const extracted = results && results[0] && results[0].result;
      if (!extracted || !extracted.ok) {
        showToast((extracted && extracted.error) || '读取当前页面对话失败', 'error');
        return;
      }
      await runReplyGeneration(extracted, btn, '📖 读取领英当前对话并生成建议');
    } catch (error) {
      showToast(error.message || '无法读取当前标签页', 'error');
    }
  }

  async function handleManualReply() {
    const chat = $('manual-chat').value.trim();
    if (!chat) {
      showToast('请先粘贴聊天记录', 'error');
      return;
    }
    const peerRaw = $('manual-peer').value.trim();
    await runReplyGeneration(
      { peerName: peerRaw, peerHeadline: '', conversation: chat },
      $('btn-manual-reply'),
      '按粘贴内容生成建议'
    );
  }

  // ===== Tab 4: Docs & Settings =====

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  async function handleFileUpload(event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    for (const file of files) {
      try {
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        let text = '';

        if (isPdf) {
          if (file.size > 10 * 1024 * 1024) {
            throw new Error(`PDF 超过 10MB 上限：${file.name}`);
          }
          showToast(`正在调用 Gemini 提取 PDF 文字：${file.name}...`, 'info');
          const base64 = await fileToBase64(file);
          text = await callGemini({
            systemPrompt: '你是文档纯文本提取工具。只输出文档中的完整文字内容，保留标题与要点结构，不要总结或添加评论。',
            userPrompt: '请提取这份 PDF 文件中的全部文字内容：',
            inlineData: { mimeType: 'application/pdf', data: base64 },
            timeoutMs: 120000
          });
        } else {
          text = await file.text();
        }

        const cleaned = String(text || '').trim();
        if (!cleaned) {
          throw new Error(`文件内容为空：${file.name}`);
        }

        const existingIdx = state.docs.findIndex((d) => d.name === file.name);
        const existingScope = existingIdx >= 0 ? state.docs[existingIdx].scope : 'all';
        const record = normalizeDoc({
          name: file.name,
          content: cleaned,
          addedAt: todayKey(),
          enabled: true,
          scope: existingScope
        });

        if (existingIdx >= 0) {
          state.docs[existingIdx] = record;
        } else {
          state.docs.push(record);
        }

        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        renderHeader();
        renderDocsList();
        showToast(`已导入运营文件「${file.name}」（${cleaned.length.toLocaleString()} 字，可点查看/编辑校对）`, 'success');
      } catch (error) {
        showToast(error.message || `导入失败：${file.name}`, 'error');
      }
    }

    event.target.value = '';
  }

  async function handleSavePastedDoc() {
    const name = $('paste-doc-name').value.trim() || `粘贴资料-${todayKey()}`;
    const content = $('paste-doc-content').value.trim();
    const scope = $('paste-doc-scope').value || 'all';
    if (!content) {
      showToast('请先粘贴运营资料内容', 'error');
      return;
    }

    const existingIdx = state.docs.findIndex((d) => d.name === name);
    const record = normalizeDoc({ name, content, addedAt: todayKey(), enabled: true, scope });
    if (existingIdx >= 0) state.docs[existingIdx] = record;
    else state.docs.push(record);

    await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
    $('paste-doc-name').value = '';
    $('paste-doc-content').value = '';
    renderHeader();
    renderDocsList();
    showToast(`已保存运营资料「${name}」`, 'success');
  }

  async function handleSaveSettings(silentSuccess) {
    const next = readSettingsFromForm();
    if (next.apiKey) {
      const check = GeminiClient.validateApiKey(next.apiKey);
      if (!check.valid) {
        showToast(check.message, 'error');
        return false;
      }
      next.apiKey = check.key;
    }
    state.settings = next;
    await saveStorage({ [STORAGE_KEYS.settings]: state.settings });
    renderHeader();
    renderOnboardingBanner();
    updateSettingsDirtyState();
    if (!silentSuccess) {
      showToast('设置已保存', 'success');
    }
    return true;
  }

  async function handleTestApi() {
    const draft = readSettingsFromForm();
    const check = GeminiClient.validateApiKey(draft.apiKey);
    if (!check.valid) {
      showToast(check.message, 'error');
      return;
    }

    const btn = $('btn-test-api');
    btn.disabled = true;
    btn.textContent = '测试中...';
    try {
      await GeminiClient.generateContent({
        apiKey: check.key,
        model: draft.model,
        systemPrompt: 'Reply with the single word OK.',
        userPrompt: 'OK',
        timeoutMs: 30000
      });
      await handleSaveSettings(true);
      showToast(`连接成功（模型：${draft.model}），设置已自动保存`, 'success');
    } catch (error) {
      showToast(error.message || '连接测试失败', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接并保存';
    }
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    $('btn-go-settings').addEventListener('click', () => {
      switchTab('settings');
      $('api-key').focus();
    });

    $('btn-connect-inc').addEventListener('click', () => adjustConnectCounter(1));
    $('btn-connect-dec').addEventListener('click', () => adjustConnectCounter(-1));

    $('btn-generate-daily').addEventListener('click', generateDailyPlan);
    $('btn-abort-daily').addEventListener('click', () => activeControllers.daily && activeControllers.daily.abort());

    $('btn-read-prospect').addEventListener('click', handleReadProspectAndAnalyze);
    $('btn-manual-prospect').addEventListener('click', handleManualProspect);
    $('btn-abort-prospect').addEventListener('click', () => activeControllers.prospect && activeControllers.prospect.abort());

    $('btn-read-reply').addEventListener('click', handleReadLinkedInAndReply);
    $('btn-manual-reply').addEventListener('click', handleManualReply);
    $('btn-abort-reply').addEventListener('click', () => activeControllers.reply && activeControllers.reply.abort());

    // Persist preferred languages seamlessly
    $('reply-language').addEventListener('change', async () => {
      state.settings.replyLanguage = $('reply-language').value;
      await saveStorage({ [STORAGE_KEYS.settings]: state.settings });
    });
    $('prospect-language').addEventListener('change', async () => {
      state.settings.prospectLanguage = $('prospect-language').value;
      await saveStorage({ [STORAGE_KEYS.settings]: state.settings });
    });

    $('doc-file-input').addEventListener('change', handleFileUpload);
    $('btn-save-pasted-doc').addEventListener('click', handleSavePastedDoc);
    $('btn-doc-editor-cancel').addEventListener('click', closeDocEditor);
    $('btn-doc-editor-save').addEventListener('click', saveDocEditor);
    $('doc-editor-content').addEventListener('input', () => {
      $('doc-editor-chars').textContent = `${$('doc-editor-content').value.length.toLocaleString()} 字`;
    });

    $('btn-toggle-key').addEventListener('click', () => {
      const input = $('api-key');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('btn-toggle-key').textContent = showing ? '显示' : '隐藏';
    });

    ['api-key', 'model-name', 'account-stage', 'daily-minutes', 'business-profile'].forEach((id) => {
      $(id).addEventListener('input', updateSettingsDirtyState);
      $(id).addEventListener('change', updateSettingsDirtyState);
    });

    $('btn-save-settings').addEventListener('click', () => handleSaveSettings(false));
    $('btn-test-api').addEventListener('click', handleTestApi);
  }

  bindEvents();
  loadAll();
})();
