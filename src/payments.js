const crypto = require('crypto');
const { query } = require('./db');

const PROVIDER = (process.env.PAYMENT_PROVIDER || 'mock').toLowerCase();
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

function moneyLabel(amount) { return Number(amount || 0).toLocaleString('fa-IR') + ' تومان'; }

async function createRecord({ tenantId, invoiceId, orderId, amount, description }) {
  const r = await query(
    `INSERT INTO payments (tenant_id,invoice_id,order_id,provider,amount,description)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [tenantId, invoiceId || null, orderId || null, PROVIDER, amount, description || '']
  );
  return r.rows[0].id;
}

// ---------- Zarinpal ----------
async function zarinpalRequest({ amount, description, paymentId }) {
  const merchant = process.env.ZARINPAL_MERCHANT_ID;
  if (!merchant) throw new Error('ZARINPAL_MERCHANT_ID تنظیم نشده است.');
  const res = await fetch('https://api.zarinpal.com/pg/v4/payment/request.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({
      merchant_id: merchant,
      amount: Number(amount),
      description: description || 'پرداخت اشتراک منوزا',
      callback_url: `${BASE}/api/pay/zarinpal/callback?payment_id=${paymentId}`
    })
  });
  const json = await res.json().catch(() => ({}));
  const authority = json.data && json.data.authority;
  if (!authority) throw new Error((json.errors && json.errors.message) || json.data?.message || 'خطا در ایجاد پرداخت');
  await query('UPDATE payments SET authority=$1 WHERE id=$2', [authority, paymentId]);
  return { url: `https://www.zarinpal.com/pg/StartPay/${authority}` };
}

async function zarinpalVerify(paymentId, authority) {
  const merchant = process.env.ZARINPAL_MERCHANT_ID;
  const payment = (await query('SELECT * FROM payments WHERE id=$1', [paymentId])).rows[0];
  if (!payment || payment.status !== 'pending') return { ok: false, message: 'پرداخت نامعتبر است.' };
  if (String(payment.authority) !== String(authority)) return { ok: false, message: 'عدم تطبیق درگاه.' };

  const res = await fetch('https://api.zarinpal.com/pg/v4/payment/verify.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ merchant_id: merchant, authority, amount: Number(payment.amount) })
  });
  const json = await res.json().catch(() => ({}));
  const code = json.data && Number(json.data.code);
  if (code !== 100 && code !== 101) {
    return { ok: false, message: (json.errors && json.errors.message) || 'پرداخت تأیید نشد.' };
  }
  await markPaid(paymentId, String(json.data.ref_id));
  return { ok: true, refId: String(json.data.ref_id) };
}

// ---------- Stripe ----------
async function stripeCheckout({ amount, description, paymentId }) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY تنظیم نشده است.');
  const currency = process.env.STRIPE_CURRENCY || 'usd';
  const unit = ['jpy','krw'].includes(currency) ? 1 : 100;
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('client_reference_id', String(paymentId));
  params.set('metadata[payment_id]', String(paymentId));
  params.set('line_items[0][price_data][currency]', currency);
  params.set('line_items[0][price_data][product_data][name]', description || 'MENOZA');
  params.set('line_items[0][price_data][unit_amount]', String(Math.round(amount / unit)));
  params.set('line_items[0][quantity]', '1');
  params.set('success_url', `${BASE}/api/pay/stripe/return?payment_id=${paymentId}`);
  params.set('cancel_url', `${BASE}/admin`);

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });
  const json = await res.json().catch(() => ({}));
  if (!json.url) throw new Error(json.error?.message || 'خطا در ایجاد چکاوت Stripe');
  return { url: json.url };
}

function verifyStripeSignature(rawBody, header) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return null;
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')));
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex');
  const got = parts.v1 || '';
  if (expected.length !== got.length) return null;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got)) ? true : null;
}

async function stripeWebhook(rawBody, signature) {
  if (!verifyStripeSignature(rawBody, signature)) return { ok: false, message: 'امضای نامعتبر' };
  const event = JSON.parse(rawBody.toString('utf8'));
  if (event.type === 'checkout.session.completed') {
    const paymentId = event.data?.object?.metadata?.payment_id || event.data?.object?.client_reference_id;
    if (paymentId) await markPaid(paymentId, event.data.object.payment_intent || 'stripe');
  }
  return { ok: true };
}

// ---------- shared ----------
async function markPaid(paymentId, refId) {
  const client = await require('./db').pool.connect();
  try {
    await client.query('BEGIN');
    const p = await client.query(
      `UPDATE payments SET status='paid', ref_id=$1, paid_at=now()
       WHERE id=$2 AND status='pending' RETURNING *`, [refId, paymentId]
    );
    if (!p.rowCount) { await client.query('ROLLBACK'); return; }
    const pay = p.rows[0];

    if (pay.invoice_id) {
      await client.query(`UPDATE invoices SET status='paid', paid_at=now() WHERE id=$1`, [pay.invoice_id]);
      await client.query(
        `UPDATE subscriptions SET status='active', starts_at=now(), ends_at=now()+interval '1 month'
         WHERE id=(SELECT subscription_id FROM invoices WHERE id=$1)`, [pay.invoice_id]
      );
    }
    if (pay.order_id) {
      await client.query(`UPDATE orders SET payment_status='paid', payment_method='gateway' WHERE id=$1`, [pay.order_id]);
    }
    await client.query(`UPDATE tenants SET status='active' WHERE id=$1`, [pay.tenant_id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function startPayment({ tenantId, invoiceId, orderId, amount, description }) {
  const paymentId = await createRecord({ tenantId, invoiceId, orderId, amount, description });
  if (PROVIDER === 'zarinpal') {
    const r = await zarinpalRequest({ amount, description, paymentId });
    return { ...r, paymentId, provider: 'zarinpal' };
  }
  if (PROVIDER === 'stripe') {
    const r = await stripeCheckout({ amount, description, paymentId });
    return { ...r, paymentId, provider: 'stripe' };
  }
  // mock: immediately paid
  await markPaid(paymentId, 'mock-' + paymentId);
  return { ok: true, mock: true, paymentId, provider: 'mock' };
}

module.exports = {
  PROVIDER, startPayment, zarinpalVerify, stripeWebhook, markPaid, moneyLabel
};
