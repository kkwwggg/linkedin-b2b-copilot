/**
 * Prompt builders and safe JSON parsers for LinkedIn B2B daily operations
 * and DM reply suggestions.
 */
(function (root, factory) {
  const api = factory();
  if (root) root.TradePrompts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACCOUNT_STAGES = {
    warmup: {
      label: '新号养号期（第1–2周）',
      guardrail:
        '【新号严格风控红线】当前是刚起步的新号，严禁激进加人或群发陌生私信！' +
        '每日主动加好友上限严格控制在 3–5 人以内，且优先带高相关度简短备注；' +
        '重点放在完善资料、精准搜索目标买家、高质量专业评论互动与发布非硬广行业内容，防止触发身份验证或封号。'
    },
    growth: {
      label: '成长期（第3–4周）',
      guardrail:
        '【成长期风控红线】每日加好友控制在 5–10 人（每周不超过 50 人），保持自然互动与较高通过率，' +
        '避免复制粘贴完全相同的群发话术。'
    },
    mature: {
      label: '稳定运营期（1个月以上）',
      guardrail:
        '【稳定期风控红线】每日加好友控制在 10–15 人（每周不超过 80–100 人），注重回复率与线索转化质量。'
    }
  };

  const MAX_DOCS_CHARS = 30000;

  function formatUploadedDocs(docs) {
    if (!Array.isArray(docs) || docs.length === 0) return '';
    let combined = '';
    for (const doc of docs) {
      if (!doc || !doc.content) continue;
      const chunk = `=== 运营文件：${doc.name || '未命名文档'} ===\n${String(doc.content).trim()}\n\n`;
      if (combined.length + chunk.length > MAX_DOCS_CHARS) {
        const remaining = MAX_DOCS_CHARS - combined.length;
        if (remaining > 200) {
          combined += chunk.slice(0, remaining) + '\n[...文档过长已截断...]\n';
        }
        break;
      }
      combined += chunk;
    }
    return combined.trim();
  }

  function buildSystemPrompt(settings, docs) {
    const stage = ACCOUNT_STAGES[settings.accountStage] || ACCOUNT_STAGES.warmup;
    const docsText = formatUploadedDocs(docs);

    const sections = [
      '你是一名资深外贸 B2B 领英（LinkedIn）运营与海外开发顾问，协助业务员兼顾「主动开发客户」与「专业内容获客」。',
      stage.guardrail,
      '【核心原则】\n' +
        '1. 严格遵守用户上传的运营文件内容：凡是用户运营文件中已明确的产品定位、目标客户、运营节奏、话术规范或禁忌，必须优先按文档执行。\n' +
        '2. 英文自然地道、去广告腔：领英用户极度反感群发硬广和冗长邮件体（禁用 "Dear Sir/Madam"、"I hope this finds you well"），所有英文草稿必须简短、真诚、像真实同行交流。\n' +
        '3. 严禁编造数据：绝不虚构价格、MOQ、交期、客户案例或认证，缺数据时一律用 [待确认: 具体项] 标注。\n' +
        '4. 客观判断与风控：区分事实与推测，主动提示可能的无效线索、推销同行或合规风险。'
    ];

    if (settings.businessProfile && settings.businessProfile.trim()) {
      sections.push(`【用户的业务与目标背景】\n${settings.businessProfile.trim()}`);
    }

    if (docsText) {
      sections.push(`【用户上传的运营文件（最高优先级执行依据）】\n${docsText}`);
    }

    return sections.join('\n\n');
  }

  function buildDailyPlanPrompt(options) {
    const today = options.today || new Date().toISOString().slice(0, 10);
    const weekday = options.weekday || '';
    const minutes = Number(options.dailyMinutes) || 60;
    const stage = ACCOUNT_STAGES[options.accountStage] || ACCOUNT_STAGES.warmup;
    const extraFocus = String(options.extraFocus || '').trim();
    const recentHistory = Array.isArray(options.recentTopics) && options.recentTopics.length > 0
      ? `\n最近已执行过的主题（今天请避免重复）：${options.recentTopics.join('；')}`
      : '';

    return `今天是 ${today} ${weekday}。账号阶段：${stage.label}。今日总投入时间预算：约 ${minutes} 分钟。` +
      '目标：兼顾「精准主动开发（找买家+安全加人/破冰）」与「专业内容获客（发帖/有价值的评论互动）」。' +
      (extraFocus ? `\n今日临时补充重点：${extraFocus}` : '') +
      recentHistory +
      `\n\n请严格按你收到的【运营文件】和【业务背景】为我制定今天的领英可执行计划，严格只返回一个合法的 JSON 对象（不要输出额外说明文字），格式如下：
{
  "summary": "今日运营重心与新号安全红线提醒（2–3句中文，写明今日加好友安全上限）",
  "tasks": [
    {
      "id": "t1",
      "category": "精准开发 / 内容发帖 / 评论互动 / 私信跟进 / 资料优化",
      "title": "具体可执行任务标题（中文）",
      "minutes": 15,
      "steps": "具体怎么操作的分步指令（中文，例如搜索关键词组合、筛选条件、注意事项，如依据上传文件请直接落地其中的具体要求）",
      "draftLabel": "英文草稿用途（如：加好友备注 ≤200字符 / 今日领英短帖 / 专业评论模板 / 破冰私信；若本项不需要英文草稿则留空字符串）",
      "draftText": "可直接复制使用的地道英文草稿（加好友备注务必控制在 200 字符以内；若不需要草稿则留空字符串）",
      "draftZh": "该条英文草稿的简短中文大意（无草稿则留空字符串）"
    }
  ]
}
要求：生成 4–5 条任务，各项 minutes 之和约等于 ${minutes} 分钟；至少包含 1 条「加好友备注英文草稿（≤200字符）」和 1 条「可直接发布的英文短帖或专业评论草稿」。`;
  }

  function buildReplyPrompt(options) {
    const peerName = String(options.peerName || '').trim();
    const peerHeadline = String(options.peerHeadline || '').trim();
    const conversation = String(options.conversation || '').trim();
    const extraNote = String(options.extraNote || '').trim();

    return `以下是我在领英（LinkedIn）网页端与对方的私信对话记录：
- 对方姓名：${peerName || '（未识别）'}
- 对方头衔/简介：${peerHeadline || '（未识别）'}

【对话内容】
${conversation}
${extraNote ? `\n【我方本次回复补充要点】\n${extraNote}` : ''}

请结合【运营文件】和【业务背景】，严格只返回一个合法的 JSON 对象（不要输出额外说明文字），格式如下：
{
  "translation": "将对方最近几条核心外语消息准确翻译成中文（如本来就是中文则简明概括）",
  "intent": "中文客观分析（区分事实与推测）：1）对方身份判断（真实采购/决策人/中间商/来推销服务的同行）；2）对方当前意图与顾虑；3）是否存在推销套路或风控点；4）我方下一步最该推进的 1 个具体动作",
  "replies": [
    {
      "tone": "专业推进",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的纯英文回复（2–4句，领英商务自然语气，推进沟通或确认采购需求）"
    },
    {
      "tone": "简洁自然",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的纯英文回复（1–3句，轻松不压迫，适合刚通过好友或轻度破冰）"
    },
    {
      "tone": "引流转化 / 礼貌婉拒",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的纯英文回复（若是潜在买家则自然引导转邮箱/WhatsApp发资料报价；若判断是推销同行则礼貌婉拒）"
    }
  ]
}`;
  }

  function parseJsonBlock(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end <= start) return null;

    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch (error) {
      return null;
    }
  }

  function parseDailyPlan(rawText) {
    const parsed = parseJsonBlock(rawText);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
      return null;
    }
    return {
      summary: String(parsed.summary || '').trim(),
      tasks: parsed.tasks.map((task, idx) => ({
        id: String((task && task.id) || `t${idx + 1}`),
        category: String((task && task.category) || '日常运营').trim(),
        title: String((task && task.title) || `任务 ${idx + 1}`).trim(),
        minutes: Number(task && task.minutes) || 15,
        steps: String((task && task.steps) || '').trim(),
        draftLabel: String((task && task.draftLabel) || '').trim(),
        draftText: String((task && task.draftText) || '').trim(),
        draftZh: String((task && task.draftZh) || '').trim(),
        done: false
      }))
    };
  }

  function parseReplyAdvice(rawText) {
    const parsed = parseJsonBlock(rawText);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.replies) || parsed.replies.length === 0) {
      return null;
    }
    return {
      translation: String(parsed.translation || '').trim(),
      intent: String(parsed.intent || '').trim(),
      replies: parsed.replies
        .map((item) => ({
          tone: String((item && item.tone) || '英文回复').trim(),
          zh: String((item && item.zh) || '').trim(),
          text: String((item && item.text) || '').trim()
        }))
        .filter((item) => item.text)
    };
  }

  return {
    ACCOUNT_STAGES,
    MAX_DOCS_CHARS,
    formatUploadedDocs,
    buildSystemPrompt,
    buildDailyPlanPrompt,
    buildReplyPrompt,
    parseJsonBlock,
    parseDailyPlan,
    parseReplyAdvice
  };
});
