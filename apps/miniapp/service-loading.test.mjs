import test from 'node:test';
import assert from 'node:assert/strict';
import { installFoodDom } from './test-support/food-dom.mjs';
import { loading, loadingCards, loadingMark } from './ui/loading.js';
import { serviceMark } from './ui/service-marks.js';

test('food and shopping waits share their actual marks and announce only the status', t => {
  installFoodDom(t);
  document.createElementNS = (_, name) => document.createElement(name);
  for (const key of ['food', 'kala']) {
    const label = 'در حال جست‌وجو';
    const [status, cards] = loadingCards(label, key).children;
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, label);
    assert.equal(cards.getAttribute('aria-hidden'), 'true');
    assert.equal(cards.children.length, 3);
    const svg = status.children[0];
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    assert.equal(svg.getAttribute('data-mark'), key);
    assert.equal(svg.getAttribute('class'), loading(label, key).children[0].getAttribute('class'));
    const [body, dot] = serviceMark(key).children;
    if (key === 'food') {
      assert.equal(svg.children[1].getAttribute('d'), body.getAttribute('d'));
      assert.equal(svg.children[0].children[0].getAttribute('d'), dot.getAttribute('d'));
    } else {
      const [bag, , item, handle] = svg.children[0].children;
      assert.equal(bag.getAttribute('d') + handle.getAttribute('d'), body.getAttribute('d'));
      for (const prop of ['cx', 'cy', 'r']) assert.equal(item.getAttribute(prop), dot.getAttribute(prop));
    }
  }
  assert.equal(loadingMark().getAttribute('class'), 'jr-loader');
  assert.equal(loadingMark('route').getAttribute('class'), loadingMark(true).getAttribute('class'));
});
