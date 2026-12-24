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

test('parseReplyAdvice parses structured replies and drops empty items', () => {
  const raw = JSON.stringify({
    translation: '对方问能否提供304钢板报价',
    intent: '真实采购询价',
    replies: [
      { tone: '专业推进', zh: '询问规格和数量', text: 'Hi, could you share the thickness and quantity?' },
      { tone: '空项', zh: '', text: '   ' }
    ]
  });
  const advice = prompts.parseReplyAdvice(raw);
  assert.equal(advice.translation, '对方问能否提供304钢板报价');
  assert.equal(advice.replies.length, 1);
  assert.equal(advice.replies[0].tone, '专业推进');
});
