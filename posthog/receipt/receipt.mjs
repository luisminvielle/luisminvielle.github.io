// receipt.mjs: a small reference version of the ad-attribution pattern I run at DraconicChart.
// It is a rewrite for this page, not the production code. No dependencies; run the tests with `node --test`.
//
// The idea: an ad platform can tell you a campaign brought 14 sales. It can't tell you which 14.
// So the site keeps its own receipt. A first-party cookie stores two touches:
//   first: the touch that discovered us. Written once, never overwritten.
//   last:  the latest touch that carried a campaign signal. That's what the platform's last-click report credits.
// Checkout copies both into the payment's metadata. The payment webhook writes them onto the order.
// Then each order names its campaign. The platform's report can be checked against our own rows.

export const CAMPAIGN_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid', 'rdt_cid', 'li_fat_id'];
const METADATA_LIMIT = 500; // Mercado Pago keeps 500 characters per metadata value and lowercases keys.

/** Reads campaign signals from a landing URL. Returns null for a visit with no campaign signal (organic, direct). */
export function touchFromUrl(url, now = new Date()) {
  const params = new URL(url).searchParams;
  const touch = {};
  for (const key of CAMPAIGN_PARAMS) {
    const value = params.get(key);
    if (value) touch[key.replace('utm_', '')] = value.slice(0, 100);
  }
  if (Object.keys(touch).length === 0) return null;
  touch.ts = now.toISOString().slice(0, 19);
  touch.path = new URL(url).pathname;
  return touch;
}

/** The first visit is recorded even without a campaign, so organic discovery stays visible next to paid. */
export function organicTouch(url, referrer = '', now = new Date()) {
  return { source: referrer ? new URL(referrer).hostname : 'direct', medium: 'organic', ts: now.toISOString().slice(0, 19), path: new URL(url).pathname };
}

/**
 * Updates the two-touch receipt for one page view.
 * `receipt` is the parsed cookie (or null on a first visit).
 */
export function updateReceipt(receipt, url, referrer = '', now = new Date()) {
  const campaign = touchFromUrl(url, now);
  const first = receipt?.f ?? campaign ?? organicTouch(url, referrer, now);
  const last = campaign ?? receipt?.l ?? null;
  return { f: first, l: last };
}

/** Packs the receipt into payment metadata: short lowercase keys, each value under the provider's limit. */
export function toPaymentMetadata(receipt) {
  const pack = (touch) => {
    if (!touch) return undefined;
    let json = JSON.stringify(touch);
    // Drop the least useful fields first until it fits.
    for (const field of ['term', 'content', 'path', 'li_fat_id', 'rdt_cid']) {
      if (json.length <= METADATA_LIMIT) break;
      const { [field]: _dropped, ...rest } = JSON.parse(json);
      json = JSON.stringify(rest);
    }
    return json.length <= METADATA_LIMIT ? json : JSON.stringify({ source: touch.source, campaign: touch.campaign, ts: touch.ts });
  };
  return { attr_first: pack(receipt?.f), attr_last: pack(receipt?.l) };
}

/** The webhook side: turns payment metadata back into columns for the order row. */
export function fromPaymentMetadata(metadata = {}) {
  const read = (value) => {
    try { return value ? JSON.parse(value) : null; } catch { return null; }
  };
  const first = read(metadata.attr_first);
  const last = read(metadata.attr_last);
  return {
    first_source: first?.source ?? null,
    first_campaign: first?.campaign ?? null,
    last_source: last?.source ?? null,
    last_campaign: last?.campaign ?? null,
    last_click_id: last?.gclid ?? last?.fbclid ?? last?.rdt_cid ?? last?.li_fat_id ?? null,
  };
}

/** One id for the browser event and the server event, so the platform counts the purchase once. */
export function purchaseEventId(orderId) {
  return `purchase_${orderId}`;
}

/**
 * Fulfils a paid order from the payment webhook. It's idempotent: the browser's success page, the webhook
 * and any retry can all call it. Only the first call does the work.
 * This is the fix for a checkout that never finishes in an in-app browser (Instagram, TikTok, Gmail):
 * the success page there may load without running its script, so the order can't depend on it.
 */
export function fulfil(orders, payment) {
  const order = orders.get(payment.orderId);
  if (!order) throw new Error(`unknown order ${payment.orderId}`);
  if (order.status === 'fulfilled') return { order, didWork: false };
  if (payment.status !== 'approved') return { order, didWork: false };
  const updated = {
    ...order,
    status: 'fulfilled',
    fulfilledBy: payment.via, // 'webhook' or 'success_page'
    ...fromPaymentMetadata(payment.metadata),
  };
  orders.set(order.id, updated);
  return { order: updated, didWork: true };
}

/**
 * Checks a platform's last-click conversion report against our own orders.
 * platformReport: [{ campaign, conversions }]. orders: rows with last_campaign and last_source.
 * Returns one row per campaign with both counts and the gap, so a mismatch has a name.
 */
export function reconcile(platformReport, orders, source) {
  const ours = new Map();
  for (const order of orders) {
    if (order.status !== 'fulfilled' || order.last_source !== source) continue;
    const key = order.last_campaign ?? '(no campaign)';
    ours.set(key, (ours.get(key) ?? 0) + 1);
  }
  const campaigns = new Set([...platformReport.map((row) => row.campaign), ...ours.keys()]);
  return [...campaigns].sort().map((campaign) => {
    const platform = platformReport.find((row) => row.campaign === campaign)?.conversions ?? 0;
    const database = ours.get(campaign) ?? 0;
    return { campaign, platform, database, gap: platform - database };
  });
}
