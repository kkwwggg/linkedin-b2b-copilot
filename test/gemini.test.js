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

test('manifest declares minimal zero-injection permissions for LinkedIn safety', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.ok(manifest.permissions.includes('sidePanel'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
});
