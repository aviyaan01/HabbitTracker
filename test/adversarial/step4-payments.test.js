'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { startTestApp } = require('./helpers');

function signWebhook(bodyObj, secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(bodyObj);
  const sig = crypto.createHmac('sha256', secret).update(`${timestampSec}.${raw}`).digest('hex');
  return { raw, header: `t=${timestampSec},v1=${sig}` };
}

describe('Step 4 - Payments, Price Tampering, Coupon Races & Webhook Security (V3, V4, A2-07)', () => {
  let ctx;

  test('Setup actors for Step 4', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s4');
  });

  test('V3 & A2-07: Server-persisted orders bind webhook amount/currency/user/item and reject tampered webhooks', async () => {
    const { alice, mallory } = await ctx.setupActors('s4v3');
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;

    // 1. Tampered extra price/amount/currency/quantity on create-order rejected with 400
    const badOrder = await ctx.req('POST', '/api/payments/create-order', {
      token: alice.token,
      body: { planId: 'pro', priceCents: 1, amount: 1, currency: 'JPY', quantity: -1 }
    });
    assert.strictEqual(badOrder.status, 400, `create-order accepted client price fields: ${badOrder.status}`);

    // 2. Valid create-order persists order on server & uses UUID/high-entropy ID
    const orderRes = await ctx.req('POST', '/api/payments/create-order', {
      token: alice.token,
      body: { planId: 'pro' }
    });
    assert.strictEqual(orderRes.status, 200);
    assert.strictEqual(orderRes.json.authoritativePriceCents, 999);
    assert.strictEqual(orderRes.json.currency, 'USD');
    const { orderId } = orderRes.json;

    const dbAdapter = require('../../src/database');
    assert.strictEqual(typeof dbAdapter.getPaymentOrder, 'function', 'Orders must be persisted in dbAdapter');
    const storedOrder = await dbAdapter.getPaymentOrder(orderId);
    assert.ok(storedOrder && storedOrder.username === alice.username && storedOrder.amountCents === 999,
      'Order must be persisted with authoritative username and amountCents');

    // 3. Webhook with signed payload but tampered amountCents (1 instead of 999) MUST be rejected & not upgrade Alice
    const lowAmtEvt = signWebhook({
      id: `evt_low_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, planId: 'pro', orderId, amountCents: 1, currency: 'USD' }
    }, secret);
    const lowRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': lowAmtEvt.header },
      rawBody: lowAmtEvt.raw
    });
    assert.strictEqual(lowRes.status, 400, `Tampered 1-cent webhook succeeded with ${lowRes.status}`);

    // 4. Webhook with wrong currency MUST be rejected
    const badCurrEvt = signWebhook({
      id: `evt_curr_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, planId: 'pro', orderId, amountCents: 999, currency: 'INR' }
    }, secret);
    const currRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': badCurrEvt.header },
      rawBody: badCurrEvt.raw
    });
    assert.strictEqual(currRes.status, 400, `Wrong currency webhook got ${currRes.status}`);

    // 5. Webhook trying to credit Mallory using Alice's orderId MUST be rejected
    const wrongUserEvt = signWebhook({
      id: `evt_user_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: mallory.username, planId: 'pro', orderId, amountCents: 999, currency: 'USD' }
    }, secret);
    const wrongUserRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': wrongUserEvt.header },
      rawBody: wrongUserEvt.raw
    });
    assert.strictEqual(wrongUserRes.status, 400, `Order user mismatch got ${wrongUserRes.status}`);

    // Alice and Mallory must still be on free plan
    const pAlice = await ctx.req('GET', '/api/plan', { token: alice.token });
    const pMallory = await ctx.req('GET', '/api/plan', { token: mallory.token });
    assert.strictEqual(pAlice.json.plan, 'free');
    assert.strictEqual(pMallory.json.plan, 'free');

    // 6. Legitimate webhook matching stored order upgrades Alice (15 concurrent duplicates -> atomic once!)
    const okEvt = signWebhook({
      id: `evt_ok_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, planId: 'pro', orderId, amountCents: 999, currency: 'USD' }
    }, secret);
    const raceResults = await ctx.parallel(15, () => ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': okEvt.header },
      rawBody: okEvt.raw
    }));
    const upgradedCount = raceResults.filter(r => r.status === 200 && r.json?.message === 'Payment verified and entitlement activated.').length;
    assert.strictEqual(upgradedCount, 1, `Expected strictly 1 primary activation across 15 concurrent webhooks, got ${upgradedCount}`);

    const pAlicePro = await ctx.req('GET', '/api/plan', { token: alice.token });
    assert.strictEqual(pAlicePro.json.plan, 'pro');

    // 7. Refund webhook revokes Alice's Pro entitlement cleanly
    const refEvt = signWebhook({
      id: `evt_ref_${Date.now()}`,
      eventType: 'charge.refunded',
      data: { username: alice.username, planId: 'pro', orderId }
    }, secret);
    const refRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': refEvt.header },
      rawBody: refEvt.raw
    });
    assert.strictEqual(refRes.status, 200);
    const pAliceAfterRefund = await ctx.req('GET', '/api/plan', { token: alice.token });
    assert.strictEqual(pAliceAfterRefund.json.plan, 'free', 'Refund webhook must revoke plan back to free');
  });

  test('V4: Transactional single-use per-user & global-capped coupon redemption stops 20x concurrency race', async () => {
    const { alice, bob, mallory } = await ctx.setupActors('s4v4');
    const dbAdapter = require('../../src/database');
    assert.strictEqual(typeof dbAdapter.redeemCoupon, 'function', 'Transactional dbAdapter.redeemCoupon is required');

    // 1. Seed a promo code capped at maxPerUser: 1, maxGlobalUses: 2, discountCents: 300
    const promoCode = `PROMO_${Date.now().toString(36).toUpperCase()}`;
    await dbAdapter.createCoupon({
      code: promoCode,
      discountCents: 300,
      maxPerUser: 1,
      maxGlobalUses: 2,
      active: true
    });

    // 2. Alice launches 20 parallel coupon redemptions via POST /api/coupons/redeem -> strictly 1 wins!
    const aliceRace = await ctx.parallel(20, () => ctx.req('POST', '/api/coupons/redeem', {
      token: alice.token,
      body: { code: promoCode, planId: 'pro' }
    }));
    const aliceWins = aliceRace.filter(r => r.status === 200).length;
    const aliceRejects = aliceRace.filter(r => r.status === 409).length;
    assert.strictEqual(aliceWins, 1, `Expected 1 winning single-use redemption for Alice across 20 concurrent calls, got ${aliceWins}`);
    assert.strictEqual(aliceRejects, 19);

    const winBody = aliceRace.find(r => r.status === 200).json;
    assert.strictEqual(winBody.finalPriceCents, 699, '999 - 300 cents integer arithmetic must equal 699');

    // 3. Bob takes the 2nd global slot -> succeeds; Mallory must fail with COUPON_EXHAUSTED (409)
    const bobRes = await ctx.req('POST', '/api/coupons/redeem', {
      token: bob.token,
      body: { code: promoCode, planId: 'pro' }
    });
    assert.strictEqual(bobRes.status, 200);

    const malloryRes = await ctx.req('POST', '/api/coupons/redeem', {
      token: mallory.token,
      body: { code: promoCode, planId: 'pro' }
    });
    assert.strictEqual(malloryRes.status, 409, 'Global coupon cap must block 3rd distinct user');
  });

  test('Bypass variations: float/negative webhook amounts, unknown orderId, item mismatch, coupon case/expiry/floor-at-0 & dispute revocation', async () => {
    const { alice, bob } = await ctx.setupActors('s4var');
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    const dbAdapter = require('../../src/database');

    // Variation 1: Float & negative amounts in webhook rejected cleanly (400 INVALID_AMOUNT)
    for (const badAmt of [999.5, -1, '999']) {
      const evt = signWebhook({
        id: `evt_badamt_${Math.random()}`,
        eventType: 'payment.succeeded',
        data: { username: alice.username, planId: 'pro', amountCents: badAmt }
      }, secret);
      const r = await ctx.req('POST', '/api/payments/webhook', {
        headers: { 'Content-Type': 'application/json', 'stripe-signature': evt.header },
        rawBody: evt.raw
      });
      assert.strictEqual(r.status, 400, `Expected 400 for amount ${JSON.stringify(badAmt)}, got ${r.status}`);
    }

    // Variation 2: Unknown orderId rejected with 404
    const ghostOrdEvt = signWebhook({
      id: `evt_ghost_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, planId: 'pro', orderId: 'ord_nonexistent_12345', amountCents: 999 }
    }, secret);
    const ghostRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': ghostOrdEvt.header },
      rawBody: ghostOrdEvt.raw
    });
    assert.strictEqual(ghostRes.status, 404);

    // Variation 3: Item substitution (order created for mindful-30, webhook claims productivity-14)
    const chOrder = await ctx.req('POST', '/api/payments/create-order', {
      token: alice.token,
      body: { challengeId: 'mindful-30' }
    });
    assert.strictEqual(chOrder.status, 200);
    const chOrderId = chOrder.json.orderId;
    const itemSwapEvt = signWebhook({
      id: `evt_swap_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, challengeId: 'productivity-14', orderId: chOrderId, amountCents: 4900 }
    }, secret);
    const swapRes = await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': itemSwapEvt.header },
      rawBody: itemSwapEvt.raw
    });
    assert.strictEqual(swapRes.status, 400);

    // Variation 4: Coupon case/whitespace bypass, expired/inactive coupons, negative floor at 0 & float guard
    const singleCode = `CASE_${Date.now().toString(36).toUpperCase()}`;
    await dbAdapter.createCoupon({ code: singleCode, discountCents: 50000, maxPerUser: 1 });
    const hugeDiscRes = await ctx.req('POST', '/api/coupons/redeem', {
      token: alice.token,
      body: { code: singleCode, planId: 'pro' }
    });
    assert.strictEqual(hugeDiscRes.status, 200);
    assert.strictEqual(hugeDiscRes.json.finalPriceCents, 0, 'Final price must floor at 0, never negative');
    const caseReplay = await ctx.req('POST', '/api/coupons/redeem', {
      token: alice.token,
      body: { code: ` ${singleCode.toLowerCase()} `, planId: 'pro' }
    });
    assert.strictEqual(caseReplay.status, 409, 'Lowercase/padded duplicate redemption must fail 409');

    const expCode = `EXP_${Date.now().toString(36).toUpperCase()}`;
    await dbAdapter.createCoupon({ code: expCode, discountPercent: 50, expiresAt: '2020-01-01T00:00:00.000Z' });
    const expRes = await ctx.req('POST', '/api/coupons/redeem', { token: bob.token, body: { code: expCode, planId: 'pro' } });
    assert.strictEqual(expRes.status, 409);
    await assert.rejects(async () => dbAdapter.createCoupon({ code: 'FLOAT1', discountCents: 12.5 }));

    // Variation 5: Paid challenge activated then disputed via charge.dispute.created removes active challenge
    const chOkEvt = signWebhook({
      id: `evt_chok_${Date.now()}`,
      eventType: 'payment.succeeded',
      data: { username: alice.username, challengeId: 'mindful-30', orderId: chOrderId, amountCents: 4900 }
    }, secret);
    assert.strictEqual((await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': chOkEvt.header },
      rawBody: chOkEvt.raw
    })).status, 200);
    const chDisputeEvt = signWebhook({
      id: `evt_disp_${Date.now()}`,
      eventType: 'charge.dispute.created',
      data: { username: alice.username, challengeId: 'mindful-30', orderId: chOrderId }
    }, secret);
    assert.strictEqual((await ctx.req('POST', '/api/payments/webhook', {
      headers: { 'Content-Type': 'application/json', 'stripe-signature': chDisputeEvt.header },
      rawBody: chDisputeEvt.raw
    })).status, 200);
    const orderAfterDispute = await dbAdapter.getPaymentOrder(chOrderId);
    assert.strictEqual(orderAfterDispute.status, 'disputed');
    const upgAttempt = await ctx.req('POST', '/api/upgrade', { token: alice.token, body: { plan: 'pro', amount: 0 } });
    assert.strictEqual(upgAttempt.status, 403);
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
