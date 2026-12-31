/**
 * Self-contained LinkedIn DOM read/insert helpers.
 * IMPORTANT: Each exported page function is serialized by chrome.scripting.executeScript,
 * so every function below MUST remain 100% self-contained (no outer helper references).
 * Strictly read-only on inspection; insertion only fills active composer/note box and NEVER clicks Send.
 */
(function (root, factory) {
  const api = factory();
  if (root) root.LinkedInDom = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Read the currently focused or most recent visible LinkedIn DM conversation.
   * Supports overlay bubbles, /messaging/ page, and Sales Navigator /sales/inbox/.
   * Purely read-only.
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
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const scopeSelector = [
      '.msg-overlay-conversation-bubble',
      '.msg-convo-wrapper',
      '.msg-thread',
      '.thread-container',
      '[data-x--thread-container]'
    ].join(', ');

    const msgItemSelector = [
      '.msg-s-event-listitem',
      '.msg-s-message-list__event',
      '[data-test-message-item]',
      '.message-item'
    ].join(', ');

    const allScopes = Array.from(document.querySelectorAll(scopeSelector)).filter(
      (el) => isVisible(el) && el.querySelector(msgItemSelector)
    );

    if (allScopes.length === 0) {
      return {
        ok: false,
        error: '当前页面未找到已打开的领英私信窗口，请先点开一个对话（或使用下方手动粘贴兜底）'
      };
    }

    // Prefer the conversation container holding focus, otherwise the last visible open conversation.
    const scope = allScopes.find((el) => el.contains(document.activeElement)) || allScopes[allScopes.length - 1];

    const peerName = firstText(scope, [
      '.msg-entity-lockup__entity-title',
      '.msg-overlay-bubble-header__title',
      '.msg-thread__link-to-profile .t-bold',
      '[data-test-conversation-header-name]',
      '.artdeco-entity-lockup__title',
      'h2'
    ]);

    const peerHeadline = firstText(scope, [
      '.msg-entity-lockup__entity-info',
      '.msg-thread__link-to-profile .t-12',
      '[data-test-conversation-header-headline]',
      '.artdeco-entity-lockup__subtitle'
    ]);

    const norm = (s) => clean(s).toLowerCase();
    const peerNorm = norm(peerName);
    const peerFirstToken = peerNorm.split(' ')[0] || '';

    const items = Array.from(scope.querySelectorAll('.msg-s-event-listitem, [data-test-message-item], .message-item'));
    const hasOtherClass = items.some((el) => el.classList && el.classList.contains('msg-s-event-listitem--other'));

    const detectAttachmentPlaceholder = (el) => {
      if (el.querySelector('img.msg-s-event-listitem__image, .msg-s-event-listitem__image-attachment, img[src*="media"]')) {
        return '[图片消息]';
      }
      if (el.querySelector('.msg-s-event-listitem__attachment, [data-test-attachment], a[download], .msg-s-event-listitem__file-attachment')) {
        const fileName = clean(el.querySelector('.msg-s-event-listitem__attachment-name, .t-bold')?.textContent);
        return fileName ? `[附件: ${fileName}]` : '[附件文件]';
      }
      if (el.querySelector('audio, .msg-s-event-listitem__audio, [aria-label*="voice"], [aria-label*="语音"]')) {
        return '[语音消息]';
      }
      if (el.querySelector('.msg-s-event-listitem__shared-content, .feed-shared-mini-update-v2, a[href*="/posts/"], a[href*="/in/"]')) {
        return '[分享卡片/链接]';
      }
      return '';
    };

    const isSenderPeer = (item, senderName) => {
      if (hasOtherClass && item.classList) {
        return item.classList.contains('msg-s-event-listitem--other');
      }
      const sNorm = norm(senderName);
      if (peerNorm && sNorm) {
        if (sNorm === peerNorm || sNorm.includes(peerNorm) || peerNorm.includes(sNorm)) return true;
        if (peerFirstToken.length >= 2 && sNorm.startsWith(peerFirstToken)) return true;
      }
      return false;
    };

    const lines = [];
    let currentSender = '';
    let currentTime = '';

    const events = Array.from(scope.querySelectorAll('.msg-s-message-list__event'));
    if (events.length > 0) {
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
          const textBody = clean(
            item.querySelector('.msg-s-event-listitem__body')?.textContent ||
            item.querySelector('p')?.textContent
          );
          const attachment = detectAttachmentPlaceholder(item);
          const body = [textBody, attachment].filter(Boolean).join(' ');
          if (!body) continue;

          const isOther = isSenderPeer(item, currentSender);
          const role = isOther ? `对方(${currentSender || peerName || '客户'})` : `我方(${currentSender || 'You'})`;
          lines.push(`${currentTime ? `[${currentTime}] ` : ''}${role}: ${body}`);
        }
      }
    } else {
      // Sales Navigator / alternative inbox markup fallback
      for (const item of items) {
        const sender = clean(
          item.querySelector('[data-test-message-sender], .message-sender, address, .t-bold')?.textContent
        ) || currentSender;
        if (sender) currentSender = sender;
        const ts = clean(item.querySelector('time, [data-test-message-timestamp]')?.textContent);
        if (ts) currentTime = ts;

        const textBody = clean(
          item.querySelector('[data-test-message-body], .message-body, p')?.textContent
        );
        const attachment = detectAttachmentPlaceholder(item);
        const body = [textBody, attachment].filter(Boolean).join(' ');
        if (!body) continue;

        const isOther = isSenderPeer(item, currentSender);
        const role = isOther ? `对方(${currentSender || peerName || '客户'})` : `我方(${currentSender || 'You'})`;
        lines.push(`${currentTime ? `[${currentTime}] ` : ''}${role}: ${body}`);
      }
    }

    if (lines.length === 0) {
      return {
        ok: false,
        error: '已定位到私信窗口，但未能提取到文字消息（可能领英前端刚改版，请先用下方手动粘贴兜底）'
      };
    }

    return {
      ok: true,
      peerName,
      peerHeadline,
      openCount: allScopes.length,
      conversation: lines.slice(-30).join('\n')
    };
  }

  /**
   * Inserts a chosen reply into the LinkedIn composer box, verifying target peerName when provided
   * to prevent inserting into the wrong open chat bubble. Cleanly replaces existing draft text.
   * Never clicks Send.
   */
  function insertLinkedInReplyInPage(replyText, expectedPeerName) {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const norm = (s) => clean(s).toLowerCase();
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const getScopePeer = (root) => {
      const selectors = [
        '.msg-entity-lockup__entity-title',
        '.msg-overlay-bubble-header__title',
        '.msg-thread__link-to-profile .t-bold',
        '[data-test-conversation-header-name]',
        '.artdeco-entity-lockup__title',
        'h2'
      ];
      for (const sel of selectors) {
        const el = root.querySelector(sel);
        const txt = clean(el && el.textContent);
        if (txt) return txt;
      }
      return '';
    };

    const composerSelector = [
      '.msg-form__contenteditable[contenteditable="true"]',
      '[role="textbox"][contenteditable="true"]',
      'textarea[name="message"]',
      '.compose-form__message-field'
    ].join(', ');

    const scopeSelector = [
      '.msg-overlay-conversation-bubble',
      '.msg-convo-wrapper',
      '.msg-thread',
      '.thread-container',
      '[data-x--thread-container]'
    ].join(', ');

    const visibleScopes = Array.from(document.querySelectorAll(scopeSelector)).filter((scope) => {
      if (!isVisible(scope)) return false;
      const box = scope.querySelector(composerSelector);
      return Boolean(box && isVisible(box));
    });

    const expectedNorm = norm(expectedPeerName);
    let targetScope = null;
    let composer = null;

    if (expectedNorm && visibleScopes.length > 0) {
      targetScope = visibleScopes.find((scope) => {
        const actual = norm(getScopePeer(scope));
        return actual && (actual === expectedNorm || actual.includes(expectedNorm) || expectedNorm.includes(actual));
      });

      if (!targetScope) {
        const openedPeers = visibleScopes.map((s) => getScopePeer(s)).filter(Boolean);
        return {
          ok: false,
          mismatch: true,
          error:
            `为防止填错人已拦截：当前未找到「${expectedPeerName}」的聊天输入框` +
            (openedPeers.length ? `（当前打开的是：${openedPeers.join(' / ')}）` : '') +
            '。请切回对应对话，或点击「复制」手动粘贴。'
        };
      }
      composer = targetScope.querySelector(composerSelector);
    } else if (visibleScopes.length > 0) {
      targetScope = visibleScopes[visibleScopes.length - 1];
      composer = targetScope.querySelector(composerSelector);
    } else {
      const mainBox = document.querySelector(`main ${composerSelector}`);
      if (mainBox && isVisible(mainBox)) {
        composer = mainBox;
      }
    }

    if (!composer) {
      return {
        ok: false,
        error: '未找到领英私信输入框，请先点开对话窗口或直接点「复制」手动粘贴'
      };
    }

    composer.focus();

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const hadExisting = Boolean(clean(composer.value));
      composer.value = replyText;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, replaced: hadExisting, targetPeer: targetScope ? getScopePeer(targetScope) : '' };
    }

    const hadExisting = Boolean(clean(composer.textContent));
    // Select all existing text in the composer so repeated clicks replace cleanly instead of concatenating.
    try {
      const selection = window.getSelection && window.getSelection();
      if (selection && document.createRange) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch (e) {
      // Ignore selection API edge cases and proceed with insertion fallback
    }

    let inserted = false;
    if (typeof document.execCommand === 'function') {
      inserted = document.execCommand('insertText', false, replyText);
    }
    if (!inserted) {
      if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
        const dt = new DataTransfer();
        dt.setData('text/plain', replyText);
        composer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      } else {
        composer.textContent = replyText;
        composer.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    return { ok: true, replaced: hadExisting, targetPeer: targetScope ? getScopePeer(targetScope) : '' };
  }

  /**
   * Read the currently opened LinkedIn personal profile (/in/...) or company page (/company/...).
   * Purely read-only; zero DOM modifications.
   */
  function readLinkedInProfileInPage() {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const clip = (s, max) => {
      const str = clean(s);
      return str.length > max ? str.slice(0, max) + '...' : str;
    };
    const firstText = (root, selectors) => {
      for (const sel of selectors) {
        const el = root.querySelector(sel);
        const txt = clean(el && el.textContent);
        if (txt) return txt;
      }
      return '';
    };

    const pathname = (window.location && window.location.pathname) || '';
    const url = (window.location && window.location.href) || '';
    const isProfile = /^\/in\/[^/]+/i.test(pathname);
    const isCompany = /^\/company\/[^/]+/i.test(pathname);

    if (!isProfile && !isCompany) {
      return {
        ok: false,
        error: '当前页面不是领英个人主页（/in/...）或公司主页（/company/...）。请打开目标客户主页后再点，或使用下方「手动粘贴兜底」。'
      };
    }

    const main = document.querySelector('main') || document.body;

    if (isCompany) {
      const name = firstText(main, [
        'h1.org-top-card-summary__title',
        'h1 span',
        'h1'
      ]);
      const headline = firstText(main, [
        '.org-top-card-summary__tagline',
        '.org-top-card-summary-info-list__info-item',
        '.org-top-card-summary-info-list'
      ]);
      const infoItems = Array.from(main.querySelectorAll('.org-top-card-summary-info-list__info-item'))
        .map((el) => clean(el.textContent))
        .filter(Boolean);
      const aboutSection = main.querySelector('.org-about-module, .org-grid__content-height-enforcer, section');
      const about = clip(
        firstText(main, [
          '.org-about-us-organization-description__text',
          '.org-about-module__description',
          'section p.break-words'
        ]) || (aboutSection ? aboutSection.textContent : ''),
        1500
      );

      if (!name && !about) {
        return {
          ok: false,
          error: '未能读取到公司主页内容，请确认页面已加载完成，或使用下方手动粘贴兜底。'
        };
      }

      return {
        ok: true,
        pageType: 'company',
        url,
        name,
        headline,
        location: infoItems[1] || '',
        company: infoItems.join(' · '),
        about,
        experience: '',
        recentActivity: ''
      };
    }

    // Personal Profile (/in/...)
    const name = firstText(main, [
      'h1.text-heading-xlarge',
      '.pv-text-details__left-panel h1',
      'section h1',
      'h1'
    ]);
    const headline = firstText(main, [
      '.text-body-medium.break-words',
      '.pv-text-details__left-panel .text-body-medium',
      '[data-generated-suggestion-target]'
    ]);
    const location = firstText(main, [
      '.pv-text-details__left-panel .text-body-small.inline.t-black--light',
      '.text-body-small.inline.t-black--light.break-words'
    ]);

    // Locate sections by anchor id (#about, #experience, #content_collections) or heading text.
    const sections = Array.from(main.querySelectorAll('section'));
    const findSectionText = (idHints, headingPattern, maxLen) => {
      for (const sec of sections) {
        const anchorMatch = idHints.some((id) => sec.querySelector(`#${id}`));
        const heading = clean(sec.querySelector('h2')?.textContent);
        const headingMatch = heading && headingPattern.test(heading);
        if (anchorMatch || headingMatch) {
          // Prefer visible aria-hidden="true" spans or clean text without duplicated screen-reader copies
          const visibleTexts = Array.from(sec.querySelectorAll('span[aria-hidden="true"], p'))
            .map((el) => clean(el.textContent))
            .filter((t) => t && t !== heading && t.length > 1);
          const unique = [];
          for (const t of visibleTexts) {
            if (unique[unique.length - 1] !== t) unique.push(t);
          }
          const combined = unique.length > 0 ? unique.join(' | ') : sec.textContent;
          return clip(combined, maxLen);
        }
      }
      return '';
    };

    const about = findSectionText(['about'], /^(about|关于|简介)/i, 1200);
    const experience = findSectionText(['experience'], /^(experience|工作经历|经历)/i, 1200);
    const recentActivity = findSectionText(['content_collections', 'recent_activity'], /^(activity|动态)/i, 800);

    const company = firstText(main, [
      'button[aria-label*="Current company"] span',
      '.pv-text-details__right-panel-item-text',
      '[aria-label*="当前公司"]'
    ]);

    if (!name && !headline && !about) {
      return {
        ok: false,
        error: '未能读取到个人主页关键信息，请确认页面已加载完成，或使用下方手动粘贴兜底。'
      };
    }

    return {
      ok: true,
      pageType: 'profile',
      url,
      name,
      headline,
      location,
      company,
      about,
      experience,
      recentActivity
    };
  }

  /**
   * Inserts a connection invitation note into an already-open LinkedIn "Add a note" modal textarea.
   * Never clicks Connect or Send.
   */
  function insertLinkedInNoteInPage(noteText) {
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const selectors = [
      'textarea#custom-message',
      '.send-invite textarea[name="message"]',
      'div[role="dialog"] textarea[name="message"]',
      'div[role="dialog"] textarea'
    ];

    let textarea = null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) {
        textarea = el;
        break;
      }
    }

    if (!textarea) {
      return {
        ok: false,
        error: '未检测到已打开的「添加备注（Add a note）」输入框。请先在领英点「Connect → Add a note」，或直接点「复制」粘贴。'
      };
    }

    textarea.focus();
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(textarea, noteText);
    } else {
      textarea.value = noteText;
    }
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));

    return { ok: true, length: noteText.length };
  }

  return {
    readLinkedInConversationInPage,
    insertLinkedInReplyInPage,
    readLinkedInProfileInPage,
    insertLinkedInNoteInPage
  };
});
