// Service worker for LinkedIn 外贸运营助手
// Opens Chrome's native right-side panel on toolbar click and proxies Gemini API calls.

importScripts('lib/gemini.js');

/* global GeminiClient */

function enableSidePanelOnClick() {
  if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err) => {
      console.error('Failed to configure side panel behavior:', err);
    });
  }
}

chrome.runtime.onInstalled.addListener(enableSidePanelOnClick);
chrome.runtime.onStartup.addListener(enableSidePanelOnClick);
enableSidePanelOnClick();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request && request.action === 'geminiGenerate') {
    handleGenerate(request.data).then(sendResponse);
    return true;
  }
  return false;
});

async function handleGenerate(options) {
  try {
    const req = GeminiClient.buildGenerateRequest(options || {});
    let response;
    try {
      response = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body)
      });
    } catch (networkErr) {
      throw new Error('无法连接到 generativelanguage.googleapis.com，请检查代理与网络');
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(GeminiClient.describeError(response.status, data));
    }
    if (!data) {
      throw new Error('Gemini 接口返回的不是有效 JSON');
    }

    const text = GeminiClient.extractText(data);
    return { ok: true, text };
  } catch (error) {
    return { ok: false, error: error.message || '请求失败' };
  }
}
