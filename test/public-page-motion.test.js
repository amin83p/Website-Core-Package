'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const motion = fs.readFileSync(path.join(__dirname, '../public/scripts/publicMotion.js'), 'utf8');

test('only the public layout loads the entrance effect', async () => {
  const render = bodyClass => ejs.renderFile(path.join(__dirname, '../MVC/views/layouts/layout.ejs'), {
    user: null, title: 'Test', body: '<article>Content</article>', bodyClass
  });
  const publicPage = await render('pte-public-body public-zoom-centered-body');
  assert.match(publicPage, /\/styles\/publicMotion\.css/);
  assert.match(publicPage, /defer src="\/scripts\/publicMotion\.js/);
  assert.doesNotMatch(await render('dashboard-body'), /publicMotion/);
});

test('reduced motion and unsupported browsers leave the page alone', () => {
  vm.runInNewContext(motion, { window: {} });
  vm.runInNewContext(motion, {
    window: { IntersectionObserver: class {}, matchMedia: () => ({ matches: true }) }
  });
});

test('cards settle once per viewport entry group and focused items stay in place', () => {
  let onEntries;
  const watching = new Set();
  class IntersectionObserver {
    constructor(callback) { onEntries = callback; }
    observe(card) { watching.add(card); }
    unobserve(card) { watching.delete(card); }
  }
  const listeners = {};
  const cards = Array.from({ length: 5 }, (_, i) => ({
    parentElement: { closest: () => null },
    closest: () => null,
    matches: () => i === 3,
    style: {
      setProperty(key, value) { this[key] = value; },
      removeProperty(key) { delete this[key]; }
    },
    classList: { add(name) { this[name] = true; }, remove(name) { delete this[name]; } }
  }));
  const main = {
    addEventListener(type, listener) { listeners[type] = listener; },
    querySelectorAll: () => cards,
    querySelector: () => null
  };
  vm.runInNewContext(motion, {
    window: { IntersectionObserver, matchMedia: () => ({ matches: false }) },
    document: { querySelector: () => main }, IntersectionObserver
  });
  assert.equal(watching.size, 5);
  onEntries(cards.map((target, i) => ({
    target, isIntersecting: i !== 4, boundingClientRect: { top: i < 2 ? 100 : 400 }
  })));
  assert.deepEqual([...watching], [cards[4]]);
  assert.deepEqual(cards.map(c => c.style['--arrival-delay']), ['0ms', '65ms', '0ms', undefined, undefined]);
  assert.equal(cards[0].classList['public-card-arrival'], true);
  listeners.animationend({ animationName: 'public-settle', target: cards[0] });
  assert.equal(cards[0].classList['public-card-arrival'], undefined);
  assert.equal(cards[0].style['--arrival-delay'], undefined);
});
