import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateReceipt, toPaymentMetadata, fromPaymentMetadata, fulfil, reconcile, purchaseEventId } from './receipt.mjs';

const t0 = new Date('2026-12-01T10:00:00Z');
const t1 = new Date('2026-12-05T10:00:00Z');

test('the first touch is written once and never overwritten', () => {
  let receipt = updateReceipt(null, 'https://example.com/?utm_source=reddit&utm_campaign=replay-bug', '', t0);
  receipt = updateReceipt(receipt, 'https://example.com/?utm_source=google&utm_campaign=brand&gclid=abc', '', t1);
  assert.equal(receipt.f.source, 'reddit');
  assert.equal(receipt.l.source, 'google');
  assert.equal(receipt.l.gclid, 'abc');
});

test('an organic first visit stays visible, then paid takes the last touch', () => {
  let receipt = updateReceipt(null, 'https://example.com/blog/post', 'https://news.ycombinator.com/item?id=1', t0);
  assert.equal(receipt.f.medium, 'organic');
  assert.equal(receipt.f.source, 'news.ycombinator.com');
  assert.equal(receipt.l, null);
  receipt = updateReceipt(receipt, 'https://example.com/?utm_source=linkedin&utm_campaign=context-layer', '', t1);
  assert.equal(receipt.f.source, 'news.ycombinator.com');
  assert.equal(receipt.l.campaign, 'context-layer');
});

test('a later visit with no campaign keeps the last campaign touch', () => {
  let receipt = updateReceipt(null, 'https://example.com/?utm_source=google&utm_campaign=search&gclid=g1', '', t0);
  receipt = updateReceipt(receipt, 'https://example.com/pricing', '', t1);
  assert.equal(receipt.l.gclid, 'g1');
});

test('payment metadata survives the round trip and fits the 500-character limit', () => {
  const long = 'x'.repeat(400);
  const receipt = updateReceipt(null, `https://example.com/?utm_source=google&utm_campaign=search&utm_term=${long}&utm_content=${long}&gclid=g1`, '', t0);
  const metadata = toPaymentMetadata(receipt);
  assert.ok(metadata.attr_first.length <= 500);
  assert.ok(metadata.attr_last.length <= 500);
  const columns = fromPaymentMetadata(metadata);
  assert.equal(columns.last_campaign, 'search');
  assert.equal(columns.last_click_id, 'g1');
});

test('broken metadata never breaks the webhook', () => {
  assert.deepEqual(fromPaymentMetadata({ attr_last: '{not json' }).last_campaign, null);
});

test('an order paid inside an in-app browser is fulfilled by the webhook, once', () => {
  const orders = new Map([['o1', { id: 'o1', status: 'pending' }]]);
  const metadata = toPaymentMetadata(updateReceipt(null, 'https://example.com/?utm_source=instagram&utm_campaign=story&fbclid=f1', '', t0));
  // The success page loaded inside Instagram but its script never ran, so only the webhook arrives.
  const first = fulfil(orders, { orderId: 'o1', status: 'approved', via: 'webhook', metadata });
  assert.equal(first.didWork, true);
  assert.equal(first.order.fulfilledBy, 'webhook');
  assert.equal(first.order.last_campaign, 'story');
  // A retry, or the success page finally running in another browser, does nothing.
  const second = fulfil(orders, { orderId: 'o1', status: 'approved', via: 'success_page', metadata });
  assert.equal(second.didWork, false);
  assert.equal(orders.get('o1').fulfilledBy, 'webhook');
});

test('a pending cash payment does not fulfil the order', () => {
  const orders = new Map([['o2', { id: 'o2', status: 'pending' }]]);
  assert.equal(fulfil(orders, { orderId: 'o2', status: 'pending', via: 'webhook', metadata: {} }).didWork, false);
});

test('browser and server events share one id', () => {
  assert.equal(purchaseEventId('o1'), 'purchase_o1');
});

test('reconcile names the gap per campaign', () => {
  const orders = [
    { status: 'fulfilled', last_source: 'google', last_campaign: 'search' },
    { status: 'fulfilled', last_source: 'google', last_campaign: 'search' },
    { status: 'fulfilled', last_source: 'google', last_campaign: 'brand' },
    { status: 'fulfilled', last_source: 'reddit', last_campaign: 'replay-bug' },
    { status: 'pending', last_source: 'google', last_campaign: 'search' },
  ];
  const report = [{ campaign: 'search', conversions: 7 }, { campaign: 'brand', conversions: 1 }, { campaign: 'pmax', conversions: 3 }];
  assert.deepEqual(reconcile(report, orders, 'google'), [
    { campaign: 'brand', platform: 1, database: 1, gap: 0 },
    { campaign: 'pmax', platform: 3, database: 0, gap: 3 },
    { campaign: 'search', platform: 7, database: 2, gap: 5 },
  ]);
});
