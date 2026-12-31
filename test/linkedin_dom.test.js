'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const LinkedInDom = require('../lib/linkedin_dom.js');

/**
 * Helper to execute an exported page function inside a fresh isolated VM sandbox,
 * guaranteeing it behaves identically to chrome.scripting.executeScript serialization
 * (zero reliance on outer closures).
 */
function runSerialized(fn, sandbox, args = []) {
  const ctx = vm.createContext(sandbox);
  const wrapped = `(${fn.toString()}).apply(null, __args__)`;
  ctx.__args__ = args;
  return vm.runInContext(wrapped, ctx);
}

function makeFakeElement({
  tagName = 'DIV',
  textContent = '',
  value = '',
  classes = [],
  visible = true,
  childrenBySelector = {}
} = {}) {
  const el = {
    tagName,
    textContent,
    value,
    focused: false,
    dispatched: [],
    classList: {
      contains: (c) => classes.includes(c)
    },
    getBoundingClientRect: () => (visible ? { width: 320, height: 120 } : { width: 0, height: 0 }),
    contains: () => false,
    focus() {
      this.focused = true;
    },
    dispatchEvent(ev) {
      this.dispatched.push(ev.type || ev);
      return true;
    },
    querySelector(sel) {
      const list = this.querySelectorAll(sel);
      return list[0] || null;
    },
    querySelectorAll(sel) {
      const parts = sel.split(',').map((s) => s.trim());
      const out = [];
      for (const p of parts) {
        if (childrenBySelector[p]) {
          out.push(...childrenBySelector[p]);
        }
      }
      return out;
    }
  };
  return el;
}

test('insertLinkedInReplyInPage blocks insertion when open chat bubble belongs to a different peer', () => {
  const bobComposer = makeFakeElement({ tagName: 'DIV', textContent: '' });
  const bobBubble = makeFakeElement({
    childrenBySelector: {
      '.msg-overlay-bubble-header__title': [makeFakeElement({ textContent: 'Bob Miller' })],
      '.msg-form__contenteditable[contenteditable="true"]': [bobComposer]
    }
  });

  const sandbox = {
    document: {
      querySelectorAll: (sel) => (sel.includes('.msg-overlay-conversation-bubble') ? [bobBubble] : []),
      querySelector: () => null,
      execCommand: () => true
    },
    window: { getSelection: () => null },
    Event: class { constructor(type) { this.type = type; } }
  };

  // Attempting to insert Alice's reply while only Bob's window is open MUST be blocked!
  const blocked = runSerialized(LinkedInDom.insertLinkedInReplyInPage, sandbox, ['Hi Alice!', 'Alice Chen']);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.mismatch, true);
  assert.match(blocked.error, /防.*填错人|防止填错人/);
  assert.match(blocked.error, /Bob Miller/);
  assert.equal(bobComposer.focused, false);

  // Inserting Bob's reply matches and succeeds
  const allowed = runSerialized(LinkedInDom.insertLinkedInReplyInPage, sandbox, ['Hi Bob!', 'Bob Miller']);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.targetPeer, 'Bob Miller');
  assert.equal(bobComposer.focused, true);
});

test('insertLinkedInReplyInPage cleanly replaces existing text in textarea composer', () => {
  const textarea = makeFakeElement({ tagName: 'TEXTAREA', value: 'old unfinished draft' });
  const bubble = makeFakeElement({
    childrenBySelector: {
      '.msg-entity-lockup__entity-title': [makeFakeElement({ textContent: 'Sarah Lee' })],
      'textarea[name="message"]': [textarea]
    }
  });

  const sandbox = {
    document: {
      querySelectorAll: (sel) => (sel.includes('.msg-overlay-conversation-bubble') ? [bubble] : []),
      querySelector: () => null
    },
    window: {},
    Event: class { constructor(type) { this.type = type; } }
  };

  const res = runSerialized(LinkedInDom.insertLinkedInReplyInPage, sandbox, ['Fresh reply', 'Sarah Lee']);
  assert.equal(res.ok, true);
  assert.equal(res.replaced, true);
  assert.equal(textarea.value, 'Fresh reply');
});

test('readLinkedInConversationInPage extracts text and non-text attachment placeholders', () => {
  const imgItem = makeFakeElement({
    classes: ['msg-s-event-listitem', 'msg-s-event-listitem--other'],
    childrenBySelector: {
      '.msg-s-event-listitem__body': [makeFakeElement({ textContent: 'See our drawing' })],
      'img.msg-s-event-listitem__image': [makeFakeElement()]
    }
  });
  const fileItem = makeFakeElement({
    classes: ['msg-s-event-listitem'],
    childrenBySelector: {
      '.msg-s-event-listitem__attachment': [makeFakeElement()],
      '.msg-s-event-listitem__attachment-name': [makeFakeElement({ textContent: '304-spec.pdf' })]
    }
  });
  const ev1 = makeFakeElement({
    childrenBySelector: {
      '.msg-s-message-group__meta': [
        makeFakeElement({
          childrenBySelector: {
            '.msg-s-message-group__name': [makeFakeElement({ textContent: 'Elena Gomez' })],
            '.msg-s-message-group__timestamp': [makeFakeElement({ textContent: '10:15 AM' })]
          }
        })
      ],
      '.msg-s-event-listitem': [imgItem, fileItem]
    }
  });

  const bubble = makeFakeElement({
    childrenBySelector: {
      '.msg-entity-lockup__entity-title': [makeFakeElement({ textContent: 'Elena Gomez' })],
      '.msg-entity-lockup__entity-info': [makeFakeElement({ textContent: 'Buyer at Iberia Metal' })],
      '.msg-s-message-list__event': [ev1],
      '.msg-s-event-listitem': [imgItem, fileItem]
    }
  });

  const sandbox = {
    document: {
      activeElement: null,
      querySelectorAll: (sel) => (sel.includes('.msg-overlay-conversation-bubble') ? [bubble] : [])
    }
  };

  const res = runSerialized(LinkedInDom.readLinkedInConversationInPage, sandbox);
  assert.equal(res.ok, true);
  assert.equal(res.peerName, 'Elena Gomez');
  assert.match(res.conversation, /对方\(Elena Gomez\): See our drawing \[图片消息\]/);
  assert.match(res.conversation, /我方\(Elena Gomez\): \[附件: 304-spec\.pdf\]/);
});

test('readLinkedInProfileInPage parses personal profiles and rejects non-profile URLs', () => {
  const aboutSec = makeFakeElement({
    childrenBySelector: {
      '#about': [makeFakeElement()],
      'h2': [makeFakeElement({ textContent: 'About' })],
      'span[aria-hidden="true"]': [makeFakeElement({ textContent: '15 years sourcing industrial fasteners in Germany.' })]
    }
  });

  const main = makeFakeElement({
    childrenBySelector: {
      'h1.text-heading-xlarge': [makeFakeElement({ textContent: 'Hans Becker' })],
      '.text-body-medium.break-words': [makeFakeElement({ textContent: 'VP Procurement at EuroMach GmbH' })],
      'section': [aboutSec]
    }
  });

  const profileRes = runSerialized(LinkedInDom.readLinkedInProfileInPage, {
    window: { location: { pathname: '/in/hans-becker/', href: 'https://www.linkedin.com/in/hans-becker/' } },
    document: { querySelector: (sel) => (sel === 'main' ? main : null), body: main }
  });

  assert.equal(profileRes.ok, true);
  assert.equal(profileRes.pageType, 'profile');
  assert.equal(profileRes.name, 'Hans Becker');
  assert.match(profileRes.about, /industrial fasteners/);

  const feedRes = runSerialized(LinkedInDom.readLinkedInProfileInPage, {
    window: { location: { pathname: '/feed/', href: 'https://www.linkedin.com/feed/' } },
    document: { querySelector: () => main, body: main }
  });
  assert.equal(feedRes.ok, false);
  assert.match(feedRes.error, /个人主页|公司主页/);
});

test('insertLinkedInNoteInPage fills open invitation modal and handles missing modal gracefully', () => {
  const noteArea = makeFakeElement({ tagName: 'TEXTAREA', value: '' });
  const okRes = runSerialized(
    LinkedInDom.insertLinkedInNoteInPage,
    {
      document: { querySelector: (sel) => (sel === 'textarea#custom-message' ? noteArea : null) },
      window: { HTMLTextAreaElement: { prototype: {} } },
      Event: class { constructor(type) { this.type = type; } }
    },
    ['Hi Hans, glad to connect!']
  );
  assert.equal(okRes.ok, true);
  assert.equal(noteArea.value, 'Hi Hans, glad to connect!');

  const missRes = runSerialized(
    LinkedInDom.insertLinkedInNoteInPage,
    {
      document: { querySelector: () => null },
      window: { HTMLTextAreaElement: { prototype: {} } },
      Event: class { constructor(type) { this.type = type; } }
    },
    ['Hi Hans']
  );
  assert.equal(missRes.ok, false);
  assert.match(missRes.error, /Add a note/);
});
