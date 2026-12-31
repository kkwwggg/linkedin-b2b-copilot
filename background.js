// Service worker for LinkedIn 外贸运营助手
// Opens Chrome's native right-side panel on toolbar click and provides fallback Gemini proxy.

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
    const text = await GeminiClient.generateContent(options || {});
    return { ok: true, text };
  } catch (error) {
    return { ok: false, error: error.message || '请求失败' };
  }
}
