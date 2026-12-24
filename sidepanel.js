/* global GeminiClient, TradePrompts */

(function () {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'li_trade_settings',
    docs: 'li_trade_docs',
    dailyPlan: 'li_trade_daily_plan',
    recentTopics: 'li_trade_recent_topics'
  };

  const DEFAULT_SETTINGS = {
    apiKey: '',
    model: GeminiClient.DEFAULT_MODEL,
    accountStage: 'warmup',
    dailyMinutes: 60,
    businessProfile: ''
  };

  let state = {
    settings: Object.assign({}, DEFAULT_SETTINGS),
    docs: [],
    dailyPlan: null,
    recentTopics: []
  };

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
    }, 4500);
  }

  async function callGemini(options) {
    const check = GeminiClient.validateApiKey(state.settings.apiKey);
    if (!check.valid) {
      throw new Error(check.message);
    }
    const reply = await chrome.runtime.sendMessage({
      action: 'geminiGenerate',
      data: Object.assign({
        apiKey: check.key,
        model: state.settings.model || GeminiClient.DEFAULT_MODEL
      }, options)
    });
    if (!reply) throw new Error('扩展后台未响应，请尝试在 chrome://extensions 刷新扩展');
    if (!reply.ok) throw new Error(reply.error || '生成失败');
    return reply.text;
  }

  async function saveStorage(partial) {
    await chrome.storage.local.set(partial);
  }

  async function loadAll() {
    const data = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
    state.settings = Object.assign({}, DEFAULT_SETTINGS, data[STORAGE_KEYS.settings] || {});
    state.docs = Array.isArray(data[STORAGE_KEYS.docs]) ? data[STORAGE_KEYS.docs] : [];
    state.dailyPlan = data[STORAGE_KEYS.dailyPlan] || null;
    state.recentTopics = Array.isArray(data[STORAGE_KEYS.recentTopics]) ? data[STORAGE_KEYS.recentTopics] : [];

    renderHeader();
    renderSettingsForm();
    renderDocsList();
    renderDailyPlan();
  }

  function renderHeader() {
    const stage = TradePrompts.ACCOUNT_STAGES[state.settings.accountStage] || TradePrompts.ACCOUNT_STAGES.warmup;
    $('stage-badge').textContent = stage.label.split('（')[0];
    $('today-label').textContent = `${todayKey()} ${weekdayLabel()} · 预算 ${state.settings.dailyMinutes || 60} 分钟`;

    if (state.docs.length === 0) {
      $('docs-status').textContent = '尚未上传运营文件（可在「资料与设置」上传，插件将按文件执行）';
    } else {
      const totalChars = state.docs.reduce((sum, d) => sum + (d.content ? d.content.length : 0), 0);
      $('docs-status').textContent = `已加载 ${state.docs.length} 份运营文件（共 ${totalChars.toLocaleString()} 字），将优先按文件生成建议`;
    }
  }

  function renderSettingsForm() {
    $('api-key').value = state.settings.apiKey || '';
    $('model-name').value = state.settings.model || GeminiClient.DEFAULT_MODEL;
    $('account-stage').value = state.settings.accountStage || 'warmup';
    $('daily-minutes').value = state.settings.dailyMinutes || 60;
    $('business-profile').value = state.settings.businessProfile || '';
  }

  function renderDocsList() {
    const list = $('docs-list');
    list.textContent = '';

    const totalChars = state.docs.reduce((sum, d) => sum + (d.content ? d.content.length : 0), 0);
    if (state.docs.length === 0) {
      $('docs-total').textContent = '当前未上传任何运营文件。';
      return;
    }

    const warn = totalChars > 25000 ? '（提示：内容较长，单次调用会多消耗输入 token，超过 30,000 字部分将自动截断）' : '';
    $('docs-total').textContent = `已保存 ${state.docs.length} 份文件，共 ${totalChars.toLocaleString()} 字${warn}`;

    state.docs.forEach((doc, idx) => {
      const item = document.createElement('div');
      item.className = 'doc-item';

      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'doc-name';
      name.textContent = doc.name;
      const size = document.createElement('div');
      size.className = 'doc-size';
      size.textContent = `${(doc.content || '').length.toLocaleString()} 字 · 上传于 ${doc.addedAt || ''}`;
      info.append(name, size);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn small danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', async () => {
        state.docs.splice(idx, 1);
        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        renderHeader();
        renderDocsList();
        showToast(`已删除「${doc.name}」`, 'info');
      });

      item.append(info, delBtn);
      list.appendChild(item);
    });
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
        const box = document.createElement('div');
        box.className = 'draft-box';

        const head = document.createElement('div');
        head.className = 'draft-head';
        const lbl = document.createElement('span');
        lbl.className = 'draft-label';
        lbl.textContent = `✍️ ${task.draftLabel || '英文草稿'}（${task.draftText.length} 字符）`;

        const copyBtn = document.createElement('button');
        copyBtn.className = 'btn small primary';
        copyBtn.textContent = '复制英文';
        copyBtn.addEventListener('click', () => {
          navigator.clipboard.writeText(task.draftText);
          showToast('英文草稿已复制', 'success');
        });
        head.append(lbl, copyBtn);
        box.appendChild(head);

        if (task.draftZh) {
          const zh = document.createElement('div');
          zh.className = 'draft-zh';
          zh.textContent = `中文大意：${task.draftZh}`;
          box.appendChild(zh);
        }

        const txt = document.createElement('div');
        txt.className = 'draft-text';
        txt.textContent = task.draftText;
        box.appendChild(txt);
        card.appendChild(box);
      }

      listEl.appendChild(card);
    });
  }

  async function generateDailyPlan() {
    const btn = $('btn-generate-daily');
    btn.disabled = true;
    btn.textContent = '生成中...';
    showToast(`正在用 ${state.settings.model || GeminiClient.DEFAULT_MODEL} 制定今日领英运营计划...`, 'info');

    try {
      const systemPrompt = TradePrompts.buildSystemPrompt(state.settings, state.docs);
      const userPrompt = TradePrompts.buildDailyPlanPrompt({
        today: todayKey(),
        weekday: weekdayLabel(),
        dailyMinutes: state.settings.dailyMinutes,
        accountStage: state.settings.accountStage,
        extraFocus: $('daily-extra-focus').value,
        recentTopics: state.recentTopics.slice(-6)
      });

      const raw = await callGemini({ systemPrompt, userPrompt });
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
      showToast(error.message || '生成失败', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '重新生成今日计划';
    }
  }

  /**
   * Runs inside the active LinkedIn tab ONLY when the user clicks the read button.
   * Purely read-only; makes zero DOM modifications to LinkedIn.
   */
  function readLinkedInConversationInPage() {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const firstText = (root, selectors) => {
      for (const sel of selectors) {
        const el = root.querySelector(sel);
        const txt = clean(el && el.textContent);
        if (txt) return txt;
      }
      return '';
    };

    const allScopes = Array.from(
      document.querySelectorAll('.msg-overlay-conversation-bubble, .msg-convo-wrapper, .msg-thread')
    ).filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && el.querySelector('.msg-s-event-listitem, .msg-s-message-list__event');
    });

    if (allScopes.length === 0) {
      return { ok: false, error: '当前页面未找到已打开的领英私信窗口，请先点开一个对话（或使用下方手动粘贴兜底）' };
    }

    // Prefer the bubble containing focus, otherwise the last visible open conversation.
    const scope = allScopes.find((el) => el.contains(document.activeElement)) || allScopes[allScopes.length - 1];

    const peerName = firstText(scope, [
      '.msg-entity-lockup__entity-title',
      '.msg-overlay-bubble-header__title',
      '.msg-thread__link-to-profile .t-bold',
      'h2'
    ]);
    const peerHeadline = firstText(scope, [
      '.msg-entity-lockup__entity-info',
      '.msg-thread__link-to-profile .t-12'
    ]);

    const items = Array.from(scope.querySelectorAll('.msg-s-event-listitem'));
    const hasOtherClass = items.some((el) => el.classList.contains('msg-s-event-listitem--other'));

    const lines = [];
    let currentSender = '';
    let currentTime = '';

    const events = Array.from(scope.querySelectorAll('.msg-s-message-list__event'));
    for (const ev of events) {
      const meta = ev.querySelector('.msg-s-message-group__meta');
      if (meta) {
        const s = clean(meta.querySelector('.msg-s-message-group__name')?.textContent);
        const t = clean(meta.querySelector('.msg-s-message-group__timestamp')?.textContent);
        if (s) currentSender = s;
        if (t) currentTime = t;
      }

      const evItems = Array.from(ev.querySelectorAll('.msg-s-event-listitem'));
      for (const item of evItems) {
        const body = clean(
          item.querySelector('.msg-s-event-listitem__body')?.textContent ||
          item.querySelector('p')?.textContent
        );
        if (!body) continue;

        const isOther = hasOtherClass
          ? item.classList.contains('msg-s-event-listitem--other')
          : (peerName && currentSender && currentSender.includes(peerName));
        const role = isOther ? `对方(${currentSender || peerName || '客户'})` : `我方(${currentSender || 'You'})`;
        lines.push(`${currentTime ? `[${currentTime}] ` : ''}${role}: ${body}`);
      }
    }

    if (lines.length === 0) {
      return { ok: false, error: '已定位到私信窗口，但未能提取到文字消息（可能领英前端刚改版，请先用下方手动粘贴兜底）' };
    }

    return {
      ok: true,
      peerName,
      peerHeadline,
      conversation: lines.slice(-30).join('\n')
    };
  }

  /**
   * Inserts a chosen English reply into the active LinkedIn composer box.
   * Never clicks Send.
   */
  function insertLinkedInReplyInPage(replyText) {
    const scopes = Array.from(
      document.querySelectorAll('.msg-overlay-conversation-bubble, .msg-convo-wrapper, .msg-thread, main')
    );
    let composer = null;
    for (let i = scopes.length - 1; i >= 0; i--) {
      const box = scopes[i].querySelector(
        '.msg-form__contenteditable[contenteditable="true"], [role="textbox"][contenteditable="true"]'
      );
      if (box && box.getBoundingClientRect().width > 0) {
        composer = box;
        break;
      }
    }

    if (!composer) {
      return { ok: false, error: '未找到领英私信输入框，请先点开对话窗口或直接点「复制英文」手动粘贴' };
    }

    composer.focus();
    const inserted = document.execCommand && document.execCommand('insertText', false, replyText);
    if (!inserted) {
      const dt = new DataTransfer();
      dt.setData('text/plain', replyText);
      composer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }
    return { ok: true };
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
        func: insertLinkedInReplyInPage,
        args: [text]
      });
      const res = results && results[0] && results[0].result;
      if (res && res.ok) {
        showToast('已填入领英输入框（请检查后手动发送）', 'success');
      } else {
        showToast((res && res.error) || '填入失败，请点「复制英文」手动粘贴', 'error');
      }
    } catch (error) {
      showToast(error.message || '填入失败，请点「复制英文」手动粘贴', 'error');
    }
  }

  function renderReplyAdvice(rawText, peerInfo) {
    const peerBar = $('reply-peer-bar');
    if (peerInfo && (peerInfo.peerName || peerInfo.peerHeadline)) {
      peerBar.textContent = `当前分析对象：${peerInfo.peerName || '未知'}${peerInfo.peerHeadline ? ' · ' + peerInfo.peerHeadline : ''}`;
      peerBar.hidden = false;
    } else {
      peerBar.hidden = true;
    }

    const out = $('reply-output');
    out.textContent = '';

    const advice = TradePrompts.parseReplyAdvice(rawText);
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

      const lbl = document.createElement('div');
      lbl.className = 'draft-label';
      lbl.textContent = `方案 ${idx + 1}：${item.tone}`;
      card.appendChild(lbl);

      if (item.zh) {
        const zh = document.createElement('div');
        zh.className = 'draft-zh';
        zh.textContent = `中文大意：${item.zh}`;
        card.appendChild(zh);
      }

      const en = document.createElement('div');
      en.className = 'draft-text';
      en.textContent = item.text;
      card.appendChild(en);

      const actions = document.createElement('div');
      actions.className = 'reply-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn small secondary';
      copyBtn.textContent = '复制英文';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(item.text);
        showToast('英文回复已复制', 'success');
      });

      const insertBtn = document.createElement('button');
      insertBtn.className = 'btn small primary';
      insertBtn.textContent = '填入输入框';
      insertBtn.addEventListener('click', () => insertReplyToActiveTab(item.text));

      actions.append(copyBtn, insertBtn);
      card.appendChild(actions);
      out.appendChild(card);
    });
  }

  async function runReplyGeneration(payload, triggerBtn, originalLabel) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '分析中...';
    showToast(`正在用 ${state.settings.model || GeminiClient.DEFAULT_MODEL} 分析私信并生成建议...`, 'info');

    try {
      const systemPrompt = TradePrompts.buildSystemPrompt(state.settings, state.docs);
      const userPrompt = TradePrompts.buildReplyPrompt({
        peerName: payload.peerName,
        peerHeadline: payload.peerHeadline,
        conversation: payload.conversation,
        extraNote: $('reply-extra-note').value
      });

      const raw = await callGemini({ systemPrompt, userPrompt });
      renderReplyAdvice(raw, payload);
      showToast('回复建议已生成（请审核后手动发送）', 'success');
    } catch (error) {
      showToast(error.message || '生成失败', 'error');
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalLabel;
    }
  }

  async function handleReadLinkedInAndReply() {
    const btn = $('btn-read-reply');
    try {
      const tab = await getActiveLinkedInTab();
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readLinkedInConversationInPage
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
            inlineData: { mimeType: 'application/pdf', data: base64 }
          });
        } else {
          text = await file.text();
        }

        const cleaned = String(text || '').trim();
        if (!cleaned) {
          throw new Error(`文件内容为空：${file.name}`);
        }

        // Replace existing doc with the same filename rather than duplicating.
        const existingIdx = state.docs.findIndex((d) => d.name === file.name);
        const record = { name: file.name, content: cleaned, addedAt: todayKey() };
        if (existingIdx >= 0) {
          state.docs[existingIdx] = record;
        } else {
          state.docs.push(record);
        }

        await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
        renderHeader();
        renderDocsList();
        showToast(`已导入运营文件「${file.name}」（${cleaned.length.toLocaleString()} 字）`, 'success');
      } catch (error) {
        showToast(error.message || `导入失败：${file.name}`, 'error');
      }
    }

    event.target.value = '';
  }

  async function handleSavePastedDoc() {
    const name = $('paste-doc-name').value.trim() || `粘贴资料-${todayKey()}`;
    const content = $('paste-doc-content').value.trim();
    if (!content) {
      showToast('请先粘贴运营资料内容', 'error');
      return;
    }

    const existingIdx = state.docs.findIndex((d) => d.name === name);
    const record = { name, content, addedAt: todayKey() };
    if (existingIdx >= 0) state.docs[existingIdx] = record;
    else state.docs.push(record);

    await saveStorage({ [STORAGE_KEYS.docs]: state.docs });
    $('paste-doc-name').value = '';
    $('paste-doc-content').value = '';
    renderHeader();
    renderDocsList();
    showToast(`已保存运营资料「${name}」`, 'success');
  }

  function readSettingsFromForm() {
    return {
      apiKey: $('api-key').value.trim(),
      model: $('model-name').value.trim() || GeminiClient.DEFAULT_MODEL,
      accountStage: $('account-stage').value || 'warmup',
      dailyMinutes: Math.max(15, Math.min(240, Number($('daily-minutes').value) || 60)),
      businessProfile: $('business-profile').value.trim()
    };
  }

  async function handleSaveSettings() {
    const next = readSettingsFromForm();
    if (next.apiKey) {
      const check = GeminiClient.validateApiKey(next.apiKey);
      if (!check.valid) {
        showToast(check.message, 'error');
        return;
      }
    }
    state.settings = next;
    await saveStorage({ [STORAGE_KEYS.settings]: state.settings });
    renderHeader();
    showToast('设置已保存', 'success');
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
      const reply = await chrome.runtime.sendMessage({
        action: 'geminiGenerate',
        data: {
          apiKey: check.key,
          model: draft.model,
          systemPrompt: 'Reply with the single word OK.',
          userPrompt: 'OK'
        }
      });
      if (reply && reply.ok) {
        showToast(`连接成功（模型：${draft.model}）`, 'success');
      } else {
        showToast((reply && reply.error) || '连接测试失败', 'error');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
      });
    });

    $('btn-generate-daily').addEventListener('click', generateDailyPlan);
    $('btn-read-reply').addEventListener('click', handleReadLinkedInAndReply);
    $('btn-manual-reply').addEventListener('click', handleManualReply);
    $('doc-file-input').addEventListener('change', handleFileUpload);
    $('btn-save-pasted-doc').addEventListener('click', handleSavePastedDoc);
    $('btn-save-settings').addEventListener('click', handleSaveSettings);
    $('btn-test-api').addEventListener('click', handleTestApi);
  }

  bindEvents();
  loadAll();
})();
