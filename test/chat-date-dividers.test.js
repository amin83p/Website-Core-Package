'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

test('chat modal defines day divider helpers and styles', () => {
  const view = fs.readFileSync(path.join(ROOT_DIR, 'MVC/views/partials/chatModal.ejs'), 'utf8');
  assert.match(view, /\.chat-day-divider/);
  assert.match(view, /function formatChatDayLabel/);
  assert.match(view, /Intl\.DateTimeFormat\('en-US', formatOptions\)/);
  assert.doesNotMatch(view, /formatChatDayLabel[\s\S]*?formatInstant\(ms, \{ month: 'short'/);
  assert.match(view, /function insertChatDayDividerIfNeeded/);
  assert.match(view, /insertChatDayDividerIfNeeded\(getChatMessageDayKey\(msg\)\)/);
});