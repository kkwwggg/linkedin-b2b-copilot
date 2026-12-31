/**
 * Prompt builders, Gemini JSON Schemas, and safe parsers for LinkedIn B2B
 * daily operations, prospect research/icebreakers, and multilingual DM replies.
 */
(function (root, factory) {
  const api = factory();
  if (root) root.TradePrompts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONNECTION_NOTE_LIMIT = 200;

  const ACCOUNT_STAGES = {
    warmup: {
      label: '新号养号期（第1–2周）',
      dailyConnectMax: 5,
      guardrail:
        '【新号严格风控红线】当前是刚起步的新号，严禁激进加人或群发陌生私信！' +
        '每日主动加好友上限严格控制在 3–5 人以内，且优先带高相关度简短备注；' +
        '重点放在完善资料、精准搜索目标买家、高质量专业评论互动与发布非硬广行业内容，防止触发身份验证或封号。'
    },
    growth: {
      label: '成长期（第3–4周）',
      dailyConnectMax: 10,
      guardrail:
        '【成长期风控红线】每日加好友控制在 5–10 人（每周不超过 50 人），保持自然互动与较高通过率，' +
        '避免复制粘贴完全相同的群发话术。'
    },
    mature: {
      label: '稳定运营期（1个月以上）',
      dailyConnectMax: 15,
      guardrail:
        '【稳定期风控红线】每日加好友控制在 10–15 人（每周不超过 80–100 人），注重回复率与线索转化质量。'
    }
  };

  const DOC_SCOPES = {
    all: '全部场景',
    daily: '仅今日运营',
    prospect: '仅客户背调',
    reply: '仅私信回复'
  };

  const REPLY_LANGUAGES = {
    auto: {
      label: '自动跟随对方语言',
      instruction: '自动识别对方最近消息所使用的语言，并用相同的地道商务语言回复（如对方发英文、中文或无法判断，则默认用英语回复）'
    },
    en: {
      label: '英语 (English)',
      instruction: '使用地道、自然的领英商务英语（English）'
    },
    es: {
      label: '西班牙语 (Español)',
      instruction: '使用地道、自然的商务西班牙语（Español）'
    },
    de: {
      label: '德语 (Deutsch)',
      instruction: '使用地道、专业且礼貌的商务德语（Deutsch，恰当使用 Sie 敬称）'
    },
    fr: {
      label: '法语 (Français)',
      instruction: '使用地道、专业且礼貌的商务法语（Français，恰当使用 vous 敬称）'
    },
    ar: {
      label: '阿拉伯语 (العربية)',
      instruction: '使用地道、得体的现代标准商务阿拉伯语（العربية）'
    },
    ja: {
      label: '日语 (日本語)',
      instruction: '使用自然得体的商务日语（敬語・丁寧語）'
    },
    ru: {
      label: '俄语 (Русский)',
      instruction: '使用地道、礼貌的商务俄语（Русский，使用 Вы 敬称）'
    },
    pt: {
      label: '葡萄牙语 (Português)',
      instruction: '使用地道、自然的商务葡萄牙语（Português）'
    }
  };

  const MAX_DOCS_CHARS = 30000;

  const DAILY_PLAN_SCHEMA = {
    type: 'OBJECT',
    properties: {
      summary: { type: 'STRING' },
      tasks: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING' },
            category: { type: 'STRING' },
            title: { type: 'STRING' },
            minutes: { type: 'INTEGER' },
            steps: { type: 'STRING' },
            draftLabel: { type: 'STRING' },
            draftText: { type: 'STRING' },
            draftZh: { type: 'STRING' }
          },
          required: ['id', 'category', 'title', 'minutes', 'steps', 'draftLabel', 'draftText', 'draftZh']
        }
      }
    },
    required: ['summary', 'tasks']
  };

  const REPLY_ADVICE_SCHEMA = {
    type: 'OBJECT',
    properties: {
      detectedLanguage: { type: 'STRING' },
      translation: { type: 'STRING' },
      intent: { type: 'STRING' },
      replies: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            tone: { type: 'STRING' },
            language: { type: 'STRING' },
            zh: { type: 'STRING' },
            text: { type: 'STRING' }
          },
          required: ['tone', 'language', 'zh', 'text']
        }
      }
    },
    required: ['detectedLanguage', 'translation', 'intent', 'replies']
  };

  const PROSPECT_ANALYSIS_SCHEMA = {
    type: 'OBJECT',
    properties: {
      matchLevel: { type: 'STRING' },
      matchLabel: { type: 'STRING' },
      matchReason: { type: 'STRING' },
      buyerInsights: { type: 'STRING' },
      connectionNotes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            angle: { type: 'STRING' },
            language: { type: 'STRING' },
            zh: { type: 'STRING' },
            text: { type: 'STRING' }
          },
          required: ['angle', 'language', 'zh', 'text']
        }
      },
      firstMessage: {
        type: 'OBJECT',
        properties: {
          language: { type: 'STRING' },
          zh: { type: 'STRING' },
          text: { type: 'STRING' }
        },
        required: ['language', 'zh', 'text']
      }
    },
    required: ['matchLevel', 'matchLabel', 'matchReason', 'buyerInsights', 'connectionNotes', 'firstMessage']
  };

  const SINGLE_DRAFT_SCHEMA = {
    type: 'OBJECT',
    properties: {
      text: { type: 'STRING' },
      zh: { type: 'STRING' }
    },
    required: ['text', 'zh']
  };

  function isConnectionNoteDraft(label) {
    const s = String(label || '').trim();
    return /(加好友|连接备注|邀请备注|好友备注|connection\s*note|invite\s*note)/i.test(s);
  }

  function filterDocsForScope(docs, scope) {
    if (!Array.isArray(docs) || docs.length === 0) return [];
    const targetScope = scope && DOC_SCOPES[scope] ? scope : 'all';
    return docs.filter((doc) => {
      if (!doc || !doc.content) return false;
      if (doc.enabled === false) return false;
      if (targetScope === 'all') return true;
      const docScope = doc.scope && DOC_SCOPES[doc.scope] ? doc.scope : 'all';
      return docScope === 'all' || docScope === targetScope;
    });
  }

  function formatUploadedDocs(docs, scope) {
    const activeDocs = filterDocsForScope(docs, scope);
    if (activeDocs.length === 0) return '';
    let combined = '';
    for (const doc of activeDocs) {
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

  function buildSystemPrompt(settings, docs, scope) {
    const safeSettings = settings || {};
    const stage = ACCOUNT_STAGES[safeSettings.accountStage] || ACCOUNT_STAGES.warmup;
    const docsText = formatUploadedDocs(docs, scope || 'all');

    const sections = [
      '你是一名资深外贸 B2B 领英（LinkedIn）运营与海外开发顾问，协助业务员兼顾「主动开发客户」与「专业内容获客」。',
      stage.guardrail,
      '【核心原则】\n' +
        '1. 严格遵守用户上传的运营文件内容：凡是用户运营文件中已明确的产品定位、目标客户、运营节奏、话术规范或禁忌，必须优先按文档执行。\n' +
        '2. 外语表达自然地道、去广告腔：领英用户极度反感群发硬广和冗长邮件体（禁用 "Dear Sir/Madam"、"I hope this finds you well"），所有外语草稿必须简短、真诚、像真实同行交流。\n' +
        '3. 严禁编造数据：绝不虚构价格、MOQ、交期、客户案例或认证，缺数据时一律用 [待确认: 具体项] 标注。\n' +
        '4. 客观判断与风控：区分事实与推测，主动提示可能的无效线索、推销同行或合规风险。'
    ];

    if (safeSettings.businessProfile && safeSettings.businessProfile.trim()) {
      sections.push(`【用户的业务与目标背景】\n${safeSettings.businessProfile.trim()}`);
    }

    if (docsText) {
      sections.push(`【用户上传的运营文件（最高优先级执行依据）】\n${docsText}`);
    }

    return sections.join('\n\n');
  }

  function buildDailyPlanPrompt(options) {
    const opts = options || {};
    const today = opts.today || new Date().toISOString().slice(0, 10);
    const weekday = opts.weekday || '';
    const minutes = Number(opts.dailyMinutes) || 60;
    const stage = ACCOUNT_STAGES[opts.accountStage] || ACCOUNT_STAGES.warmup;
    const extraFocus = String(opts.extraFocus || '').trim();
    const recentHistory = Array.isArray(opts.recentTopics) && opts.recentTopics.length > 0
      ? `\n最近已执行过的主题（今天请避免重复）：${opts.recentTopics.join('；')}`
      : '';

    return `今天是 ${today} ${weekday}。账号阶段：${stage.label}（今日加好友上限 ≤ ${stage.dailyConnectMax} 人）。今日总投入时间预算：约 ${minutes} 分钟。` +
      '目标：兼顾「精准主动开发（找买家+安全加人/破冰）」与「专业内容获客（发帖/有价值的评论互动）」。' +
      (extraFocus ? `\n今日临时补充重点：${extraFocus}` : '') +
      recentHistory +
      `\n\n请严格按你收到的【运营文件】和【业务背景】为我制定今天的领英可执行计划，严格只返回一个合法的 JSON 对象（不要输出额外说明文字），格式如下：
{
  "summary": "今日运营重心与安全红线提醒（2–3句中文，写明今日加好友安全上限）",
  "tasks": [
    {
      "id": "t1",
      "category": "精准开发 / 内容发帖 / 评论互动 / 私信跟进 / 资料优化",
      "title": "具体可执行任务标题（中文）",
      "minutes": 15,
      "steps": "具体怎么操作的分步指令（中文，例如搜索关键词组合、筛选条件、注意事项，如依据上传文件请直接落地其中的具体要求）",
      "draftLabel": "英文草稿用途（如：加好友备注 ≤200字符 / 今日领英短帖 / 专业评论模板 / 破冰私信；若本项不需要英文草稿则留空字符串）",
      "draftText": "可直接复制使用的地道英文草稿（加好友备注务必严格控制在 ${CONNECTION_NOTE_LIMIT} 字符以内，包含空格和标点；若不需要草稿则留空字符串）",
      "draftZh": "该条英文草稿的简短中文大意（无草稿则留空字符串）"
    }
  ]
}
要求：生成 4–5 条任务，各项 minutes 之和约等于 ${minutes} 分钟；至少包含 1 条「加好友备注英文草稿（严格 ≤${CONNECTION_NOTE_LIMIT} 字符）」和 1 条「可直接发布的英文短帖或专业评论草稿」。`;
  }

  function buildReplyPrompt(options) {
    const opts = options || {};
    const peerName = String(opts.peerName || '').trim();
    const peerHeadline = String(opts.peerHeadline || '').trim();
    const conversation = String(opts.conversation || '').trim();
    const extraNote = String(opts.extraNote || '').trim();
    const langKey = opts.replyLanguage && REPLY_LANGUAGES[opts.replyLanguage] ? opts.replyLanguage : 'auto';
    const langCfg = REPLY_LANGUAGES[langKey];

    return `以下是我在领英（LinkedIn）网页端与对方的私信对话记录：
- 对方姓名：${peerName || '（未识别）'}
- 对方头衔/简介：${peerHeadline || '（未识别）'}
- 期望回复语言策略：${langCfg.label}（${langCfg.instruction}）

【对话内容】
${conversation}
${extraNote ? `\n【我方本次回复补充要点】\n${extraNote}` : ''}

请结合【运营文件】和【业务背景】，严格只返回一个合法的 JSON 对象（不要输出额外说明文字），格式如下：
{
  "detectedLanguage": "识别出的对方主要使用语言名称（如 English / Español / Deutsch / 中文 等）",
  "translation": "将对方最近几条核心外语消息准确翻译成中文（如本来就是中文则简明概括）",
  "intent": "中文客观分析（区分事实与推测）：1）对方身份判断（真实采购/决策人/中间商/来推销服务的同行）；2）对方当前意图与顾虑；3）是否存在推销套路或风控点；4）我方下一步最该推进的 1 个具体动作",
  "replies": [
    {
      "tone": "专业推进",
      "language": "本条回复使用的外语名称（如 English / Español）",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的目标外语回复（2–4句，领英商务自然语气，推进沟通或确认采购需求）"
    },
    {
      "tone": "简洁自然",
      "language": "本条回复使用的外语名称",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的目标外语回复（1–3句，轻松不压迫，适合刚通过好友或轻度破冰）"
    },
    {
      "tone": "引流转化 / 礼貌婉拒",
      "language": "本条回复使用的外语名称",
      "zh": "该条回复的简短中文大意",
      "text": "可直接发送的目标外语回复（若是潜在买家则自然引导转邮箱/WhatsApp发资料报价；若判断是推销同行则礼貌婉拒）"
    }
  ]
}`;
  }

  function buildProspectPrompt(options) {
    const opts = options || {};
    const pageType = opts.pageType === 'company' ? '公司主页' : (opts.pageType === 'profile' ? '个人主页' : '手动粘贴资料');
    const name = String(opts.name || '').trim();
    const headline = String(opts.headline || '').trim();
    const location = String(opts.location || '').trim();
    const company = String(opts.company || '').trim();
    const about = String(opts.about || '').trim();
    const experience = String(opts.experience || '').trim();
    const recentActivity = String(opts.recentActivity || '').trim();
    const extraNote = String(opts.extraNote || '').trim();
    const langKey = opts.language && REPLY_LANGUAGES[opts.language] ? opts.language : 'en';
    const langCfg = REPLY_LANGUAGES[langKey];

    const lines = [
      `以下是我在领英（LinkedIn）看到的潜在客户页面信息（来源类型：${pageType}）：`,
      `- 名称/姓名：${name || '（未识别）'}`,
      headline ? `- 头衔/行业简介：${headline}` : '',
      location ? `- 所在地区：${location}` : '',
      company ? `- 关联公司/官网/规模：${company}` : '',
      about ? `\n【About / 简介】\n${about}` : '',
      experience ? `\n【经历 / 核心信息】\n${experience}` : '',
      recentActivity ? `\n【近期动态】\n${recentActivity}` : '',
      extraNote ? `\n【我方本次开发重点】\n${extraNote}` : ''
    ].filter(Boolean);

    return `${lines.join('\n')}

- 期望破冰语言策略：${langCfg.label}（${langCfg.instruction}）

请结合【运营文件】和【业务背景】评估这位客户是否值得开发，并写出高度定制化的破冰文案（必须结合对方的姓名、公司或业务线索，杜绝泛泛群发模板）。严格只返回一个合法的 JSON 对象（不要输出额外说明文字），格式如下：
{
  "matchLevel": "A 或 B 或 C（A=高匹配目标买家/决策人，B=有一定相关性可尝试触达，C=低匹配/非决策人/疑似同行推销）",
  "matchLabel": "如：A级 · 高匹配目标采购决策人 / B级 · 潜在贸易商可尝试 / C级 · 非目标客户建议跳过",
  "matchReason": "中文客观评估（区分事实与推测）：为什么给这个评级、与我方产品的关联度、是否有推销同行或浪费配额的风险",
  "buyerInsights": "中文提炼 2–4 条关键背调信息与切入点（每条换行，如决策角色、潜在采购痛点、沟通切入角度）",
  "connectionNotes": [
    {
      "angle": "切入角度（如：业务关联 / 同行交流）",
      "language": "本条使用的外语名称",
      "zh": "简短中文大意",
      "text": "定制加好友备注（务必严格控制在 ${CONNECTION_NOTE_LIMIT} 字符以内，包含空格和标点，不要硬广报价）"
    },
    {
      "angle": "切入角度（如：产品/供应价值点）",
      "language": "本条使用的外语名称",
      "zh": "简短中文大意",
      "text": "定制加好友备注（务必严格控制在 ${CONNECTION_NOTE_LIMIT} 字符以内，包含空格和标点，自然简洁）"
    }
  ],
  "firstMessage": {
    "language": "本条使用的外语名称",
    "zh": "通过好友后的第一条破冰私信中文大意",
    "text": "对方通过好友后发送的第一条破冰私信（2–4句，延续备注话题，轻度提问确认需求，不发大段推销）"
  }
}`;
  }

  function buildShortenNotePrompt(options) {
    const opts = options || {};
    const maxChars = Number(opts.maxChars) || CONNECTION_NOTE_LIMIT;
    const text = String(opts.text || '').trim();
    const language = String(opts.language || '').trim();

    return `请将下面这条领英加好友备注精简压缩到 **严格不超过 ${maxChars} 个字符**（包含所有空格、标点和换行），保持原意、真诚自然、无硬广腔${language ? `，保持使用 ${language}` : '，保持原文语种'}。

【原备注（当前 ${text.length} 字符）】
${text}

严格只返回一个合法的 JSON 对象：
{
  "text": "压缩后的备注正文（严格 ≤ ${maxChars} 字符）",
  "zh": "压缩后备注的简短中文大意"
}`;
  }

  function buildRefineReplyPrompt(options) {
    const opts = options || {};
    const originalText = String(opts.originalText || '').trim();
    const instruction = String(opts.instruction || '').trim();
    const peerName = String(opts.peerName || '').trim();
    const language = String(opts.language || '').trim();

    return `请按我的要求微调下面这条领英 B2B 私信回复，保持自然地道、不虚构任何价格或参数：
- 对方姓名：${peerName || '（未指定）'}
- 调整要求：${instruction || '更简短自然'}
- 语言要求：${language ? `保持使用 ${language}` : '保持与原回复一致的外语'}

【原回复】
${originalText}

严格只返回一个合法的 JSON 对象：
{
  "text": "微调后的外语回复正文",
  "zh": "微调后的简短中文大意"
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
      detectedLanguage: String(parsed.detectedLanguage || '').trim(),
      translation: String(parsed.translation || '').trim(),
      intent: String(parsed.intent || '').trim(),
      replies: parsed.replies
        .map((item) => ({
          tone: String((item && item.tone) || '外语回复').trim(),
          language: String((item && item.language) || '').trim(),
          zh: String((item && item.zh) || '').trim(),
          text: String((item && item.text) || '').trim()
        }))
        .filter((item) => item.text)
    };
  }

  function parseProspectAnalysis(rawText) {
    const parsed = parseJsonBlock(rawText);
    if (!parsed || typeof parsed !== 'object') return null;
    const notes = Array.isArray(parsed.connectionNotes)
      ? parsed.connectionNotes
          .map((item, idx) => ({
            angle: String((item && item.angle) || `切入方案 ${idx + 1}`).trim(),
            language: String((item && item.language) || 'English').trim(),
            zh: String((item && item.zh) || '').trim(),
            text: String((item && item.text) || '').trim()
          }))
          .filter((item) => item.text)
      : [];

    if (notes.length === 0 && !parsed.matchReason) {
      return null;
    }

    const levelRaw = String(parsed.matchLevel || 'B').trim().toUpperCase();
    const matchLevel = ['A', 'B', 'C'].includes(levelRaw.charAt(0)) ? levelRaw.charAt(0) : 'B';
    const firstMsgObj = parsed.firstMessage && typeof parsed.firstMessage === 'object' ? parsed.firstMessage : null;

    return {
      matchLevel,
      matchLabel: String(parsed.matchLabel || `${matchLevel}级匹配`).trim(),
      matchReason: String(parsed.matchReason || '').trim(),
      buyerInsights: String(parsed.buyerInsights || '').trim(),
      connectionNotes: notes,
      firstMessage: firstMsgObj && String(firstMsgObj.text || '').trim()
        ? {
            language: String(firstMsgObj.language || 'English').trim(),
            zh: String(firstMsgObj.zh || '').trim(),
            text: String(firstMsgObj.text || '').trim()
          }
        : null
    };
  }

  function parseSingleDraft(rawText) {
    const parsed = parseJsonBlock(rawText);
    if (!parsed || typeof parsed !== 'object' || !String(parsed.text || '').trim()) {
      return null;
    }
    return {
      text: String(parsed.text || '').trim(),
      zh: String(parsed.zh || '').trim()
    };
  }

  return {
    CONNECTION_NOTE_LIMIT,
    ACCOUNT_STAGES,
    DOC_SCOPES,
    REPLY_LANGUAGES,
    MAX_DOCS_CHARS,
    DAILY_PLAN_SCHEMA,
    REPLY_ADVICE_SCHEMA,
    PROSPECT_ANALYSIS_SCHEMA,
    SINGLE_DRAFT_SCHEMA,
    isConnectionNoteDraft,
    filterDocsForScope,
    formatUploadedDocs,
    buildSystemPrompt,
    buildDailyPlanPrompt,
    buildReplyPrompt,
    buildProspectPrompt,
    buildShortenNotePrompt,
    buildRefineReplyPrompt,
    parseJsonBlock,
    parseDailyPlan,
    parseReplyAdvice,
    parseProspectAnalysis,
    parseSingleDraft
  };
});
