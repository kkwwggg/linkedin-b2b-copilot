'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const gemini = require('../lib/gemini.js');

test('validateApiKey accepts AQ. and AIza prefixes and rejects invalid shapes', () => {
  assert.equal(gemini.validateApiKey('AQ.Ab8RNExample').valid, true);
  assert.equal(gemini.validateApiKey('AIzaSyExample').valid, true);
  assert.equal(gemini.validateApiKey('').valid, false);
  assert.equal(gemini.validateApiKey('sk-openai-key').valid, false);
});

test('buildGenerateRequest for gemini-4-neon omits sampling params and configures low thinking', () => {
  const req = gemini.buildGenerateRequest({
    apiKey: 'AQ.test',
    model: 'gemini-4-neon',
    systemPrompt: 'System rules',
    userPrompt: 'Hello',
    maxTokens: 16
  });

  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent');
  assert.equal(req.headers['x-goog-api-key'], 'AQ.test');
  assert.equal(req.body.generationConfig.temperature, undefined);
  assert.deepEqual(req.body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.ok(req.body.generationConfig.maxOutputTokens >= 8192);
  assert.equal(req.body.systemInstruction.parts[0].text, 'System rules');
});

test('buildGenerateRequest attaches responseMimeType and responseSchema for structured JSON output', () => {
  const schema = {
    type: 'OBJECT',
    properties: { text: { type: 'STRING' } },
    required: ['text']
  };
  const req = gemini.buildGenerateRequest({
    apiKey: 'AQ.test',
    model: 'gemini-4-neon',
    userPrompt: 'Return JSON',
    responseSchema: schema
  });

  assert.equal(req.body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(req.body.generationConfig.responseSchema, schema);
});

test('buildGenerateRequest includes inlineData for PDF extraction', () => {
  const req = gemini.buildGenerateRequest({
    apiKey: 'AQ.test',
    model: 'gemini-4-neon',
    userPrompt: 'Extract PDF',
    inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQ=' }
  });

  assert.equal(req.body.contents[0].parts.length, 2);
  assert.deepEqual(req.body.contents[0].parts[1], {
    inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQ=' }
  });
});

test('extractText skips thought parts and surfaces truncation clearly', () => {
  const text = gemini.extractText({
    candidates: [{
      content: {
        parts: [
          { thought: true, text: 'secret reasoning' },
          { text: '{"ok":true}' }
        ]
      }
    }]
  });
  assert.equal(text, '{"ok":true}');

  assert.throws(
    () => gemini.extractText({ candidates: [{ finishReason: 'MAX_TOKENS', content: {} }] }),
    /截断/
  );
});

test('generateContent supports clean cancellation via AbortController and timeout errors', async () => {
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () =>
      gemini.generateContent({
        apiKey: 'AQ.test',
        userPrompt: 'Hi',
        signal: controller.signal,
        fetchImpl: async () => {
          throw new Error('should not be called');
        }
      }),
    (err) => err && err.isAborted === true && /已取消/.test(err.message)
  );

  await assert.rejects(
    () =>
      gemini.generateContent({
        apiKey: 'AQ.test',
        userPrompt: 'Hi',
        timeoutMs: 20,
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          })
      }),
    /超时/
  );
});

test('manifest declares minimal zero-injection permissions and valid extension icons', () => {
  const rootDir = path.join(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.ok(manifest.permissions.includes('sidePanel'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));

  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons[size];
    assert.ok(iconRel, `Missing manifest.icons[${size}]`);
    assert.equal(manifest.action.default_icon[size], iconRel);
    assert.ok(fs.existsSync(path.join(rootDir, iconRel)), `Missing icon file: ${iconRel}`);
  }
});
