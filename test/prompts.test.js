'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const prompts = require('../lib/prompts.js');

test('buildSystemPrompt includes warmup guardrails and uploaded SOP documents', () => {
  const sys = prompts.buildSystemPrompt(
    { accountStage: 'warmup', businessProfile: '304不锈钢出口欧美' },
    [{ name: '领英SOP.md', content: '每天优先联系德国和荷兰采购经理，重点展示SGS认证。' }]
  );

  assert.match(sys, /3–5 人/);
  assert.match(sys, /304不锈钢出口欧美/);
  assert.match(sys, /=== 运营文件：领英SOP\.md ===/);
  assert.match(sys, /德国和荷兰采购经理/);
});

test('formatUploadedDocs respects enabled toggle and scope filtering', () => {
  const docs = [
    { name: 'global.md', content: '全局资料', enabled: true, scope: 'all' },
    { name: 'daily-only.md', content: '每日SOP', enabled: true, scope: 'daily' },
    { name: 'reply-only.md', content: '报价底线', enabled: true, scope: 'reply' },
    { name: 'disabled.md', content: '已停用内容', enabled: false, scope: 'all' }
  ];

  const replyText = prompts.formatUploadedDocs(docs, 'reply');
  assert.match(replyText, /全局资料/);
  assert.match(replyText, /报价底线/);
  assert.doesNotMatch(replyText, /每日SOP/);
  assert.doesNotMatch(replyText, /已停用内容/);

  const dailyText = prompts.formatUploadedDocs(docs, 'daily');
  assert.match(dailyText, /全局资料/);
  assert.match(dailyText, /每日SOP/);
  assert.doesNotMatch(dailyText, /报价底线/);
});

test('formatUploadedDocs truncates safely above MAX_DOCS_CHARS', () => {
  const huge = 'A'.repeat(prompts.MAX_DOCS_CHARS + 5000);
  const out = prompts.formatUploadedDocs([{ name: 'big.txt', content: huge }]);
  assert.ok(out.length <= prompts.MAX_DOCS_CHARS + 100);
  assert.match(out, /已截断/);
});

test('buildDailyPlanPrompt encodes 60-minute budget and requires copyable drafts', () => {
  const prompt = prompts.buildDailyPlanPrompt({
    today: '2026-12-24',
    weekday: '周四',
    dailyMinutes: 60,
    accountStage: 'warmup',
    recentTopics: ['304卷板介绍']
  });

  assert.match(prompt, /60 分钟/);
  assert.match(prompt, /200 字符/);
  assert.match(prompt, /304卷板介绍/);
});

test('parseDailyPlan parses fenced JSON and normalizes tasks', () => {
  const raw = '```json\n{"summary":"新号今天最多加4人","tasks":[{"title":"精准搜索并加人","minutes":20,"steps":"搜 Purchasing Manager","draftLabel":"加好友备注","draftText":"Hi John, glad to connect!","draftZh":"你好，很高兴建立联系"}]}\n```';
  const plan = prompts.parseDailyPlan(raw);
  assert.equal(plan.summary, '新号今天最多加4人');
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].done, false);
  assert.equal(plan.tasks[0].draftText, 'Hi John, glad to connect!');
});

test('buildReplyPrompt supports multilingual options and parseReplyAdvice preserves language metadata', () => {
  const prompt = prompts.buildReplyPrompt({
    peerName: 'Carlos Ruiz',
    peerHeadline: 'Procurement Director at Aceros Iberia',
    conversation: '对方(Carlos Ruiz): Hola, ¿tienen bobinas de acero inoxidable 304?',
    replyLanguage: 'es'
  });
  assert.match(prompt, /西班牙语/);

  const raw = JSON.stringify({
    detectedLanguage: 'Español',
    translation: '对方问是否有304不锈钢卷板',
    intent: '真实采购询价',
    replies: [
      { tone: '专业推进', language: 'Español', zh: '询问规格和数量', text: 'Hola Carlos, sí suministramos bobinas 304. ¿Qué espesor necesitas?' },
      { tone: '空项', language: 'Español', zh: '', text: '   ' }
    ]
  });
  const advice = prompts.parseReplyAdvice(raw);
  assert.equal(advice.detectedLanguage, 'Español');
  assert.equal(advice.translation, '对方问是否有304不锈钢卷板');
  assert.equal(advice.replies.length, 1);
  assert.equal(advice.replies[0].language, 'Español');
});

test('buildProspectPrompt and parseProspectAnalysis handle A/B/C rating and 200-char notes', () => {
  const prompt = prompts.buildProspectPrompt({
    pageType: 'profile',
    name: 'Markus Weber',
    headline: 'Head of Purchasing at Stahlwerk GmbH',
    location: 'Düsseldorf, Germany',
    about: 'Sourcing stainless steel coils across Europe.',
    language: 'de'
  });
  assert.match(prompt, /Markus Weber/);
  assert.match(prompt, /德语/);
  assert.match(prompt, /200 字符/);

  const parsed = prompts.parseProspectAnalysis(JSON.stringify({
    matchLevel: 'a',
    matchLabel: 'A级 · 高匹配欧洲钢材采购负责人',
    matchReason: '职位为德国钢厂采购负责人，与我方 304 卷板高度匹配。',
    buyerInsights: '1. 关注欧洲交期与认证\n2. 决策权高',
    connectionNotes: [
      { angle: '同行共鸣', language: 'Deutsch', zh: '打招呼并提及304不锈钢供应经验', text: 'Hallo Herr Weber, ich verfolge den europäischen Edelstahlmarkt intensiv und würde mich freuen, mich zu vernetzen.' }
    ],
    firstMessage: {
      language: 'Deutsch',
      zh: '感谢通过好友，轻度询问当前采购品类',
      text: 'Vielen Dank für die Vernetzung, Herr Weber! Beziehen Sie aktuell auch 304/316 Edelstahlcoils direkt aus Asien?'
    }
  }));

  assert.equal(parsed.matchLevel, 'A');
  assert.equal(parsed.connectionNotes.length, 1);
  assert.ok(parsed.connectionNotes[0].text.length <= prompts.CONNECTION_NOTE_LIMIT);
  assert.ok(parsed.firstMessage && parsed.firstMessage.text.includes('304/316'));
});

test('shorten/refine prompt builders, single draft parser, and note detector work as expected', () => {
  assert.equal(prompts.isConnectionNoteDraft('加好友备注 ≤200字符'), true);
  assert.equal(prompts.isConnectionNoteDraft('今日领英短帖'), false);

  const shortenPrompt = prompts.buildShortenNotePrompt({ text: 'A'.repeat(230), maxChars: 200, language: 'English' });
  assert.match(shortenPrompt, /200 个字符/);

  const refinePrompt = prompts.buildRefineReplyPrompt({ originalText: 'Hello there.', instruction: '更简短', peerName: 'Alex' });
  assert.match(refinePrompt, /更简短/);

  const draft = prompts.parseSingleDraft('{"text":"Hi Alex, happy to connect!","zh":"你好Alex，很高兴建立联系"}');
  assert.deepEqual(draft, { text: 'Hi Alex, happy to connect!', zh: '你好Alex，很高兴建立联系' });
});
