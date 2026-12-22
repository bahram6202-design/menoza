const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const bwipjs = require('bwip-js');
const rateLimit = require('express-rate-limit');
const { query } = require('./db');
const {
  hashPassword, verifyPassword, setCookie, clearCookie,
  requireAuth, requireTenant, requireSuper
} = require('./auth');
const { publicUrl } = require('./tenant');
const payments = require('./payments');
const sms = require('./sms');
const agent = require('./agent');

const router = express.Router();

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, status, msg) => res.status(status).json({ error: msg });

const RESERVED = new Set(['www', 'app', 'api', 'admin', 'panel', 'static', 'assets', 'r', 'q', 'super', 'menu']);
const slugify = (s) => String(s || '').trim().toLowerCase()
  .replace(/[^\w\u0600-\u06ff-]+/g, '-').replace(/^-+|-+$/g, '');

// ============================================================
// AUTH
// ============================================================
router.post('/api/auth/register', wrap(async (req, res) => {
  const { email, password, name_fa, slug: rawSlug, plan_id } = req.body || {};
  if (!email || !password || !name_fa || !rawSlug) {
    return fail(res, 400, 'ایمیل، رمز، نام رستوران و آدرس اختصاصی الزامیاند.');
  }
  if (String(password).length < 8) return fail(res, 400, 'رمز باید حداقل ۸ کاراکتر باشد.');

  const slug = slugify(rawSlug);
  if (!slug || RESERVED.has(slug)) return fail(res, 400, 'آدرس اختصاصی نامعتبر است.');

  const exists = await query('SELECT 1 FROM tenants WHERE slug=$1', [slug]);
  if (exists.rowCount) return fail(res, 409, 'این آدرس اختصاصی قبلاً گرفته شده است.');

  const userExists = await query('SELECT 1 FROM users WHERE email=$1', [email]);
  if (userExists.rowCount) return fail(res, 409, 'این ایمیل قبلاً ثبت شده است.');

  const client = await require('./db').pool.connect();
  try {
    await client.query('BEGIN');
    const pId = plan_id || (await client.query(`SELECT id FROM plans WHERE slug='free'`)).rows[0].id;
    const t = await client.query(
      `INSERT INTO tenants (slug, name_fa, plan_id, status) VALUES ($1,$2,$3,'trial') RETURNING *`,
      [slug, name_fa, pId]
    );
    const u = await client.query(
      `INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1,$2,$3,'owner') RETURNING id`,
      [t.rows[0].id, email, await hashPassword(password)]
    );
    await client.query(
      `INSERT INTO menus (tenant_id, name_fa, position) VALUES ($1,'منوی اصلی',1)`, [t.rows[0].id]
    );
    await client.query(
      `INSERT INTO tables (tenant_id, label) VALUES ($1,'میز ۱')`, [t.rows[0].id]
    );
    await client.query(
      `INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES ($1,$2,'trial')`, [t.rows[0].id, pId]
    );
    await client.query('COMMIT');

    const user = { id: u.rows[0].id, tenant_id: t.rows[0].id, role: 'owner' };
    setCookie(res, user);
    res.json({ ok: true, slug });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: false, legacyHeaders: false,
  skipSuccessfulRequests: true, message: { error: 'تلاشهای زیاد؛ ۱۵ دقیقه صبر کنید.' }
});

router.post('/api/auth/login', loginLimiter, wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [email]);
  if (!rows[0] || !(await verifyPassword(password || '', rows[0].password_hash))) {
    return fail(res, 401, 'ایمیل یا رمز اشتباه است.');
  }
  setCookie(res, rows[0]);
  res.json({ ok: true, role: rows[0].role });
}));

router.post('/api/auth/logout', wrap(async (req, res) => {
  if (req.user && req.user.id) {
    await query('UPDATE users SET token_version = token_version + 1 WHERE id=$1', [req.user.id]);
  }
  clearCookie(res);
  res.json({ ok: true });
}));

// ---------- OTP login ----------
const otpLimiter = rateLimit({
  windowMs: 60 * 1000, max: 5, standardHeaders: false, legacyHeaders: false,
  message: { error: 'زیاد درخواست دادید، کمی صبر کنید.' }
});

router.post('/api/auth/otp/request', otpLimiter, wrap(async (req, res) => {
  const phone = sms.normalizePhone((req.body || {}).phone);
  if (phone.length < 10) return fail(res, 400, 'شماره موبایل معتبر نیست.');

  const recent = await query(
    `SELECT created_at FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '60 seconds'
     ORDER BY created_at DESC LIMIT 1`, [phone]
  );
  if (recent.rowCount) return fail(res, 429, 'کد دیگری تا ۶۰ ثانیه دیگر ارسال نمیشود.');

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const hash = await hashPassword(code);
  await query(
    `INSERT INTO otp_codes (phone,code_hash,expires_at) VALUES ($1,$2,now()+interval '5 minutes')`,
    [phone, hash]
  );
  const sent = await sms.sendOtp(phone, code);
  res.json({ ok: true, dev: !!sent.dev, ...(sent.dev ? { dev_code: code } : {}) });
}));

router.post('/api/auth/otp/verify', wrap(async (req, res) => {
  const { phone: rawPhone, code, name_fa, slug: rawSlug } = req.body || {};
  const phone = sms.normalizePhone(rawPhone);
  const { rows } = await query(
    `SELECT * FROM otp_codes WHERE phone=$1 AND used=false AND expires_at > now()
     ORDER BY id DESC LIMIT 1`, [phone]
  );
  if (!rows[0]) return fail(res, 400, 'کد منقضی شده است. دوباره درخواست بدهید.');
  if (rows[0].attempts >= 5) return fail(res, 429, 'تعداد تلاش زیاد است. کد جدید بگیرید.');

  const ok = await verifyPassword(String(code || ''), rows[0].code_hash);
  if (!ok) {
    await query('UPDATE otp_codes SET attempts=attempts+1 WHERE id=$1', [rows[0].id]);
    return fail(res, 400, 'کد اشتباه است.');
  }
  await query('UPDATE otp_codes SET used=true WHERE id=$1', [rows[0].id]);

  let u = (await query('SELECT * FROM users WHERE phone=$1', [phone])).rows[0];
  if (!u) {
    const slug = slugify(rawSlug);
    if (!name_fa || !slug || RESERVED.has(slug)) {
      return res.json({ ok: false, need_signup: true, phone });
    }
    const exists = await query('SELECT 1 FROM tenants WHERE slug=$1', [slug]);
    if (exists.rowCount) return fail(res, 409, 'این آدرس اختصاصی گرفته شده است.');
    const client = await require('./db').pool.connect();
    try {
      await client.query('BEGIN');
      const t = await client.query(
        `INSERT INTO tenants (slug,name_fa,status) VALUES ($1,$2,'trial') RETURNING id`, [slug, name_fa]
      );
      const created = await client.query(
        `INSERT INTO users (tenant_id,email,password_hash,role,phone)
         VALUES ($1,$2,$3,'owner',$4) RETURNING id`,
        [t.rows[0].id, `${slug}@sms.local`, await hashPassword(crypto.randomBytes(12).toString('hex')), phone]
      );
      await client.query(`INSERT INTO menus (tenant_id,name_fa,position) VALUES ($1,'منوی اصلی',1)`, [t.rows[0].id]);
      await client.query(`INSERT INTO tables (tenant_id,label) VALUES ($1,'میز ۱')`, [t.rows[0].id]);
      await client.query('COMMIT');
      u = { id: created.rows[0].id, tenant_id: t.rows[0].id, role: 'owner' };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  setCookie(res, u);
  res.json({ ok: true, role: u.role });
}));

router.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: req.user });
});

// ============================================================
// PUBLIC MENU
// ============================================================
async function getMenuData(tenantId) {
  const [menus, categories, items, banners, tenant] = await Promise.all([
    query('SELECT * FROM menus WHERE tenant_id=$1 AND active ORDER BY position,id', [tenantId]),
    query('SELECT * FROM categories WHERE tenant_id=$1 ORDER BY menu_id,position,id', [tenantId]),
    query('SELECT * FROM items WHERE tenant_id=$1 ORDER BY category_id,position,id', [tenantId]),
    query('SELECT * FROM banners WHERE tenant_id=$1 AND active ORDER BY position,id', [tenantId]),
    query('SELECT * FROM tenants WHERE id=$1', [tenantId])
  ]);
  return {
    tenant: tenant.rows[0],
    menus: menus.rows,
    categories: categories.rows,
    items: items.rows,
    banners: banners.rows
  };
}

router.get('/api/public/menu', wrap(async (req, res) => {
  if (!req.tenant) return fail(res, 404, 'رستوران یافت نشد.');
  const data = await getMenuData(req.tenant.id);
  res.json(data);
}));

const orderLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: false,
  legacyHeaders: false,
  message: { error: 'too many requests' }
});

router.post('/api/public/order', orderLimiter, wrap(async (req, res) => {
  if (!req.tenant) return fail(res, 404, 'رستوران یافت نشد.');
  if (!req.tenant.can_order) return fail(res, 403, 'سفارش آنلاین برای این رستوران فعال نیست.');

  const { items, table_token, customer_name, customer_phone, payment_method, notes } = req.body || {};
  if (!Array.isArray(items) || !items.length) return fail(res, 400, 'سبد خرید خالی است.');

  const ids = items.map(i => Number(i.id)).filter(Boolean);
  const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
  const { rows: found } = await query(
    `SELECT id,name_fa,name_en,price,available FROM items WHERE tenant_id=$${ids.length + 1} AND id IN (${placeholders})`,
    [...ids, req.tenant.id]
  );
  const map = new Map(found.map(i => [i.id, i]));
  const snapshot = [];
  let total = 0;
  for (const line of items) {
    const item = map.get(Number(line.id));
    const qty = Math.min(Math.max(parseInt(line.qty, 10) || 1, 1), 50);
    if (!item || !item.available) continue;
    total += item.price * qty;
    snapshot.push({ id: item.id, name: item.name_fa, name_en: item.name_en, price: item.price, qty });
  }
  if (!snapshot.length) return fail(res, 400, 'هیچیک از آیتمهای سفارش موجود نیستند.');

  let tableId = null;
  if (table_token) {
    const t = await query('SELECT id FROM tables WHERE token=$1 AND tenant_id=$2', [table_token, req.tenant.id]);
    tableId = t.rows[0] ? t.rows[0].id : null;
  }

  const method = payment_method === 'mock' ? 'mock' : payment_method === 'gateway' ? 'gateway' : 'whatsapp';
  const { rows: inserted } = await query(
    `INSERT INTO orders (tenant_id,table_id,customer_name,customer_phone,items,total,payment_method,payment_status,notes)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) RETURNING id,created_at,track_token`,
    [req.tenant.id, tableId, customer_name || null, customer_phone || null,
     JSON.stringify(snapshot), total, method, method === 'mock' ? 'paid' : 'unpaid', notes || null]
  );

  const result = {
    ok: true, order_id: inserted[0].id, track_token: inserted[0].track_token,
    total, method, created_at: inserted[0].created_at
  };
  if (method === 'gateway') {
    const pay = await payments.startPayment({
      tenantId: req.tenant.id, orderId: inserted[0].id, amount: total,
      description: `سفارش #${inserted[0].id} - ${req.tenant.name_fa}`
    });
    result.payment_url = pay.url || null;
    result.payment_id = pay.paymentId;
    result.mock = !!pay.mock;
  }
  res.json(result);
}));

// ============================================================
// PAYMENTS
// ============================================================
router.post('/api/pay/start', requireAuth, requireTenant, wrap(async (req, res) => {
  const { invoice_id, order_id } = req.body || {};
  let amount, description;
  if (invoice_id) {
    const inv = await query('SELECT * FROM invoices WHERE id=$1 AND tenant_id=$2', [invoice_id, req.user.tenant_id]);
    if (!inv.rows[0]) return fail(res, 404, 'صورتحساب یافت نشد.');
    if (inv.rows[0].status === 'paid') return fail(res, 400, 'این صورتحساب پرداخت شده است.');
    amount = inv.rows[0].amount;
    description = `اشتراک منوزا - ${req.user.name_fa}`;
  } else if (order_id) {
    const o = await query('SELECT * FROM orders WHERE id=$1 AND tenant_id=$2', [order_id, req.user.tenant_id]);
    if (!o.rows[0]) return fail(res, 404, 'سفارش یافت نشد.');
    amount = o.rows[0].total;
    description = `سفارش #${order_id} - ${req.user.name_fa}`;
  } else {
    return fail(res, 400, 'صورتحساب یا سفارش مشخص کنید.');
  }
  const pay = await payments.startPayment({
    tenantId: req.user.tenant_id,
    invoiceId: invoice_id || null, orderId: order_id || null,
    amount, description
  });
  res.json(pay);
}));

router.get('/api/pay/zarinpal/callback', wrap(async (req, res) => {
  const { payment_id, Authority, Status } = req.query;
  if (Status !== 'OK') return res.redirect('/admin?pay=failed');
  try {
    const r = await payments.zarinpalVerify(payment_id, Authority);
    res.redirect('/admin?pay=' + (r.ok ? 'ok' : 'failed'));
  } catch (err) {
    console.error('[zarinpal]', err.message);
    res.redirect('/admin?pay=failed');
  }
}));

router.get('/api/pay/stripe/return', (req, res) => {
  res.redirect('/admin?pay=processing');
});

// ---------- Waiter call ----------
const callLimiter = rateLimit({
  windowMs: 60 * 1000, max: 8, standardHeaders: false, legacyHeaders: false,
  message: { error: 'زیاد درخواست دادید.' }
});

router.post('/api/public/call', callLimiter, wrap(async (req, res) => {
  if (!req.tenant) return fail(res, 404, 'رستوران یافت نشد.');
  const token = (req.body || {}).table_token;
  const t = token
    ? (await query('SELECT id FROM tables WHERE token=$1 AND tenant_id=$2', [token, req.tenant.id])).rows[0]
    : null;
  const recent = await query(
    `SELECT 1 FROM waiter_calls WHERE tenant_id=$1 AND table_id IS NOT DISTINCT FROM $2
     AND created_at > now() - interval '40 seconds' LIMIT 1`,
    [req.tenant.id, t ? t.id : null]
  );
  if (recent.rowCount) return fail(res, 429, 'درخواست قبلی هنوز در صف است.');
  const r = await query(
    'INSERT INTO waiter_calls (tenant_id,table_id) VALUES ($1,$2) RETURNING id',
    [req.tenant.id, t ? t.id : null]
  );
  res.json({ ok: true, call_id: r.rows[0].id });
}));

// ---------- AI Agent ----------
const agentLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20, standardHeaders: false, legacyHeaders: false,
  message: { error: 'زیاد سوال پرسیدید، کمی صبر کنید.' }
});

router.post('/api/public/agent', agentLimiter, wrap(async (req, res) => {
  if (!req.tenant) return fail(res, 404, 'رستوران یافت نشد.');
  const b = req.body || {};
  const message = String(b.message || '').trim().slice(0, 500);
  if (!message) return fail(res, 400, 'پیام خالی است.');
  const out = await agent.ask(req.tenant.id, message, Array.isArray(b.history) ? b.history : []);
  res.json({ ok: true, ...out });
}));

// ---------- Order tracking ----------
router.get('/api/public/order/:token', wrap(async (req, res) => {
  if (!req.tenant) return fail(res, 404, 'رستوران یافت نشد.');
  const { rows } = await query(
    `SELECT o.id,o.status,o.payment_status,o.total,o.items,o.created_at,t.label AS table_label
     FROM orders o LEFT JOIN tables t ON t.id=o.table_id
     WHERE o.track_token=$1 AND o.tenant_id=$2`,
    [req.params.token, req.tenant.id]
  );
  if (!rows[0]) return fail(res, 404, 'سفارش یافت نشد.');
  res.json(rows[0]);
}));

// ============================================================
// QR CODE
// ============================================================
router.get('/api/public/qr/:token.png', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT t.*, tn.slug, tn.domain, tn.name_fa FROM tables t JOIN tenants tn ON tn.id=t.tenant_id WHERE t.token=$1`,
    [req.params.token]
  );
  if (!rows[0]) return fail(res, 404, 'میز یافت نشد.');
  const url = publicUrl(rows[0], `?table=${rows[0].token}`);
  const png = await QRCode.toBuffer(url, {
    width: 600,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: { dark: '#1f4d3a', light: '#ffffff' }
  });
  res.type('png').send(png);
}));

// BARCODE (Code128) for tables and orders — for scanners/print
router.get('/api/public/barcode/:kind/:token.png', wrap(async (req, res) => {
  const { kind, token } = req.params;
  if (!['table', 'order'].includes(kind)) return fail(res, 400, 'نوع بارکد نامعتبر است.');
  const sql = kind === 'table'
    ? `SELECT t.token, t.label, tn.slug FROM tables t JOIN tenants tn ON tn.id=t.tenant_id WHERE t.token=$1`
    : `SELECT o.track_token AS token, o.id AS label, tn.slug FROM orders o JOIN tenants tn ON tn.id=o.tenant_id WHERE o.track_token=$1`;
  const { rows } = await query(sql, [token]);
  if (!rows[0]) return fail(res, 404, 'کد یافت نشد.');
  const text = kind === 'table' ? `TBL:${rows[0].slug}:${token}` : `ORD:${rows[0].id}:${token}`;
  const png = await bwipjs.toBuffer({
    bcid: 'code128', text, scale: 3, height: 12, includetext: true,
    textxalign: 'center'
  });
  res.type('png').send(png);
}));

// ============================================================
// ADMIN — bootstrap
// ============================================================
router.get('/api/admin/bootstrap', requireAuth, requireTenant, wrap(async (req, res) => {
  const tid = req.user.tenant_id;
  const [menus, categories, items, tables, banners, orders, invoices, plans, views, revenue, calls, topItems] = await Promise.all([
    query('SELECT * FROM menus WHERE tenant_id=$1 ORDER BY position,id', [tid]),
    query('SELECT * FROM categories WHERE tenant_id=$1 ORDER BY menu_id,position,id', [tid]),
    query('SELECT * FROM items WHERE tenant_id=$1 ORDER BY category_id,position,id', [tid]),
    query('SELECT o.*, (SELECT COUNT(*) FROM orders oo WHERE oo.table_id=o.id) AS order_count FROM tables o WHERE tenant_id=$1 ORDER BY id', [tid]),
    query('SELECT * FROM banners WHERE tenant_id=$1 ORDER BY position,id', [tid]),
    query('SELECT * FROM orders WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100', [tid]),
    query(`SELECT i.*, p.name_fa AS plan_name FROM invoices i
           LEFT JOIN subscriptions s ON s.id=i.subscription_id
           LEFT JOIN plans p ON p.id=s.plan_id
           WHERE i.tenant_id=$1 ORDER BY i.issued_at DESC`, [tid]),
    query('SELECT * FROM plans WHERE active ORDER BY position,id'),
    query('SELECT COUNT(*)::int AS c FROM page_views WHERE tenant_id=$1', [tid]),
    query(`SELECT COALESCE(SUM(total),0)::bigint AS s FROM orders WHERE tenant_id=$1 AND payment_status='paid'`, [tid]),
    query(`SELECT c.*, t.label AS table_label FROM waiter_calls c LEFT JOIN tables t ON t.id=c.table_id
           WHERE c.tenant_id=$1 ORDER BY c.created_at DESC LIMIT 50`, [tid]),
    query(`SELECT i.name_fa, SUM((item->>'qty')::int)::int AS qty, COUNT(*)::int AS orders_count
           FROM orders o, jsonb_array_elements(o.items) AS item
           JOIN items i ON i.id=(item->>'id')::int
           WHERE o.tenant_id=$1 GROUP BY i.name_fa ORDER BY qty DESC LIMIT 5`, [tid])
  ]);

  res.json({
    user: req.user,
    tenant: {
      id: tid, slug: req.user.slug, name_fa: req.user.name_fa, name_en: req.user.name_en,
      domain: req.user.domain, status: req.user.status, theme_color: req.user.theme_color,
      accent_color: req.user.accent_color, logo_url: req.user.logo_url,
      theme: req.user.theme, font: req.user.font,
      description_fa: req.user.description_fa, description_en: req.user.description_en,
      address_fa: req.user.address_fa, phone: req.user.phone, whatsapp: req.user.whatsapp,
      instagram: req.user.instagram, plan_slug: req.user.plan_slug, plan_name: req.user.plan_name,
      max_items: req.user.max_items, max_menus: req.user.max_menus,
      custom_domain: req.user.custom_domain, multilingual: req.user.multilingual,
      ordering: req.user.ordering, banners: req.user.banners, analytics: req.user.analytics,
      qr_print: req.user.qr_print
    },
    menus: menus.rows, categories: categories.rows, items: items.rows,
    tables: tables.rows, banners: banners.rows, orders: orders.rows,
    invoices: invoices.rows, plans: plans.rows,
    calls: calls.rows, topItems: topItems.rows,
    stats: { views: views.rows[0].c, revenue: Number(revenue.rows[0].s), orders: orders.rowCount }
  });
}));

// ---------- menus ----------
router.post('/api/admin/menus', requireAuth, requireTenant, wrap(async (req, res) => {
  const { name_fa, name_en } = req.body || {};
  if (!name_fa) return fail(res, 400, 'نام منو لازم است.');
  const limit = req.user.max_menus || 1;
  const c = await query('SELECT COUNT(*)::int AS c FROM menus WHERE tenant_id=$1', [req.user.tenant_id]);
  if (c.rows[0].c >= limit) return fail(res, 403, `پلن شما حداکثر ${limit} منو اجازه میدهد.`);
  const r = await query(
    'INSERT INTO menus (tenant_id,name_fa,name_en,position) VALUES ($1,$2,$3,$4) RETURNING *',
    [req.user.tenant_id, name_fa, name_en || null, c.rows[0].c + 1]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/admin/menus/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const { name_fa, name_en, active, position } = req.body || {};
  const r = await query(
    `UPDATE menus SET name_fa=COALESCE($1,name_fa), name_en=COALESCE($2,name_en),
      active=COALESCE($3,active), position=COALESCE($4,position)
     WHERE id=$5 AND tenant_id=$6 RETURNING *`,
    [name_fa || null, name_en ?? null, active ?? null, position ?? null, req.params.id, req.user.tenant_id]
  );
  res.json(r.rows[0]);
}));

router.delete('/api/admin/menus/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  await query('DELETE FROM menus WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenant_id]);
  res.json({ ok: true });
}));

// ---------- categories ----------
router.post('/api/admin/categories', requireAuth, requireTenant, wrap(async (req, res) => {
  const { menu_id, name_fa, name_en, description_fa } = req.body || {};
  if (!menu_id || !name_fa) return fail(res, 400, 'منو و نام دسته لازم است.');
  const c = await query('SELECT COUNT(*)::int AS c FROM categories WHERE tenant_id=$1 AND menu_id=$2', [req.user.tenant_id, menu_id]);
  const r = await query(
    `INSERT INTO categories (tenant_id,menu_id,name_fa,name_en,description_fa,position)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.user.tenant_id, menu_id, name_fa, name_en || null, description_fa || null, c.rows[0].c + 1]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/admin/categories/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const b = req.body || {};
  const r = await query(
    `UPDATE categories SET name_fa=COALESCE($1,name_fa), name_en=COALESCE($2,name_en),
      description_fa=COALESCE($3,description_fa), description_en=COALESCE($4,description_en),
      position=COALESCE($5,position)
     WHERE id=$6 AND tenant_id=$7 RETURNING *`,
    [b.name_fa || null, b.name_en ?? null, b.description_fa ?? null, b.description_en ?? null,
     b.position ?? null, req.params.id, req.user.tenant_id]
  );
  res.json(r.rows[0]);
}));

router.delete('/api/admin/categories/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  await query('DELETE FROM categories WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenant_id]);
  res.json({ ok: true });
}));

// ---------- items ----------
router.post('/api/admin/items', requireAuth, requireTenant, wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.category_id || !b.name_fa) return fail(res, 400, 'دسته و نام غذا لازم است.');
  const limit = req.user.max_items || 25;
  const c = await query('SELECT COUNT(*)::int AS c FROM items WHERE tenant_id=$1', [req.user.tenant_id]);
  if (c.rows[0].c >= limit) return fail(res, 403, `پلن شما حداکثر ${limit} آیتم اجازه میدهد.`);
  const r = await query(
    `INSERT INTO items (tenant_id,category_id,name_fa,name_en,description_fa,description_en,
      price,image_url,available,featured,allergens,badge_fa,position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [req.user.tenant_id, b.category_id, b.name_fa, b.name_en || null, b.description_fa || null,
     b.description_en || null, Number(b.price) || 0, b.image_url || null,
     b.available !== false, !!b.featured, b.allergens || [], b.badge_fa || null, c.rows[0].c + 1]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/admin/items/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const b = req.body || {};
  const fields = ['name_fa','name_en','description_fa','description_en','price','image_url',
                  'available','featured','allergens','badge_fa','position','category_id'];
  const sets = [];
  const vals = [];
  fields.forEach((f) => {
    if (Object.prototype.hasOwnProperty.call(b, f)) {
      vals.push(f === 'price' ? Number(b[f]) : b[f]);
      sets.push(`${f}=$${vals.length}`);
    }
  });
  if (!sets.length) return fail(res, 400, 'هیچ فیلدی برای تغییر ارسال نشد.');
  vals.push(req.params.id, req.user.tenant_id);
  const r = await query(
    `UPDATE items SET ${sets.join(',')} WHERE id=$${vals.length - 1} AND tenant_id=$${vals.length} RETURNING *`,
    vals
  );
  res.json(r.rows[0]);
}));

router.post('/api/admin/items/bulk-price', requireAuth, requireTenant, wrap(async (req, res) => {
  const { category_id, percent, fixed } = req.body || {};
  if (!category_id || (percent == null && fixed == null)) {
    return fail(res, 400, 'دسته و میزان تغییر لازم است.');
  }
  const expr = percent != null
    ? `ROUND(price * (1 + ${Number(percent) / 100}))`
    : `price + ${Number(fixed) || 0}`;
  const r = await query(
    `UPDATE items SET price=GREATEST(0,${expr})
     WHERE tenant_id=$1 AND category_id=$2 RETURNING id,price`,
    [req.user.tenant_id, category_id]
  );
  res.json({ updated: r.rowCount });
}));

router.delete('/api/admin/items/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  await query('DELETE FROM items WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenant_id]);
  res.json({ ok: true });
}));

// ---------- tables ----------
router.post('/api/admin/tables', requireAuth, requireTenant, wrap(async (req, res) => {
  const label = (req.body || {}).label;
  if (!label) return fail(res, 400, 'برچسب میز لازم است.');
  const r = await query(
    'INSERT INTO tables (tenant_id,label) VALUES ($1,$2) RETURNING *', [req.user.tenant_id, label]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/admin/tables/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const r = await query(
    'UPDATE tables SET label=$1 WHERE id=$2 AND tenant_id=$3 RETURNING *',
    [req.body.label, req.params.id, req.user.tenant_id]
  );
  res.json(r.rows[0]);
}));

router.delete('/api/admin/tables/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  await query('DELETE FROM tables WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenant_id]);
  res.json({ ok: true });
}));

// ---------- banners ----------
router.post('/api/admin/banners', requireAuth, requireTenant, wrap(async (req, res) => {
  if (!req.user.banners) return fail(res, 403, 'بنرها در پلن شما فعال نیستند.');
  const b = req.body || {};
  const r = await query(
    `INSERT INTO banners (tenant_id,title_fa,title_en,subtitle_fa,link,image_url,position)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user.tenant_id, b.title_fa, b.title_en || null, b.subtitle_fa || null,
     b.link || null, b.image_url || null, Number(b.position) || 1]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/admin/banners/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const b = req.body || {};
  const r = await query(
    `UPDATE banners SET title_fa=COALESCE($1,title_fa), title_en=COALESCE($2,title_en),
      subtitle_fa=COALESCE($3,subtitle_fa), link=COALESCE($4,link),
      image_url=COALESCE($5,image_url), active=COALESCE($6,active)
     WHERE id=$7 AND tenant_id=$8 RETURNING *`,
    [b.title_fa || null, b.title_en ?? null, b.subtitle_fa ?? null, b.link ?? null,
     b.image_url ?? null, b.active ?? null, req.params.id, req.user.tenant_id]
  );
  res.json(r.rows[0]);
}));

router.delete('/api/admin/banners/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  await query('DELETE FROM banners WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenant_id]);
  res.json({ ok: true });
}));

// ---------- settings ----------
router.patch('/api/admin/settings', requireAuth, requireTenant, wrap(async (req, res) => {
  const b = req.body || {};
  const allowed = ['name_fa','name_en','domain','theme_color','accent_color','logo_url',
                   'description_fa','description_en','address_fa','phone','whatsapp','instagram',
                   'theme','font'];
  if (b.domain && !req.user.custom_domain) {
    // still allow saving but note that DNS is required; no hard block
  }
  const sets = [];
  const vals = [];
  allowed.forEach((f) => {
    if (Object.prototype.hasOwnProperty.call(b, f)) {
      vals.push(b[f]);
      sets.push(`${f}=$${vals.length}`);
    }
  });
  if (!sets.length) return fail(res, 400, 'هیچ تنظیماتی ارسال نشد.');
  vals.push(req.user.tenant_id);
  const r = await query(
    `UPDATE tenants SET ${sets.join(',')} WHERE id=$${vals.length} RETURNING *`, vals
  );
  res.json(r.rows[0]);
}));

// ---------- orders ----------
router.patch('/api/admin/orders/:id', requireAuth, requireTenant, wrap(async (req, res) => {
  const r = await query(
    'UPDATE orders SET status=$1 WHERE id=$2 AND tenant_id=$3 RETURNING *',
    [req.body.status, req.params.id, req.user.tenant_id]
  );
  res.json(r.rows[0]);
}));

// ---------- subscription / billing ----------
router.post('/api/admin/subscribe', requireAuth, requireTenant, wrap(async (req, res) => {
  const planId = Number((req.body || {}).plan_id);
  const p = await query('SELECT * FROM plans WHERE id=$1 AND active', [planId]);
  if (!p.rows[0]) return fail(res, 404, 'پلن یافت نشد.');

  const client = await require('./db').pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE subscriptions SET status='ended', ends_at=now()
       WHERE tenant_id=$1 AND status IN ('active','trial')`, [req.user.tenant_id]
    );
    const sub = await client.query(
      `INSERT INTO subscriptions (tenant_id,plan_id,status) VALUES ($1,$2,'pending') RETURNING id`,
      [req.user.tenant_id, planId]
    );
    const inv = await client.query(
      `INSERT INTO invoices (tenant_id,subscription_id,amount,status) VALUES ($1,$2,$3,'pending') RETURNING *`,
      [req.user.tenant_id, sub.rows[0].id, p.rows[0].price_monthly]
    );
    await client.query('UPDATE tenants SET plan_id=$1 WHERE id=$2', [planId, req.user.tenant_id]);
    await client.query('COMMIT');
    res.json(inv.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

router.post('/api/admin/invoices/:id/pay', requireAuth, requireTenant, wrap(async (req, res) => {
  const client = await require('./db').pool.connect();
  try {
    await client.query('BEGIN');
    const inv = await client.query(
      `UPDATE invoices SET status='paid', paid_at=now()
       WHERE id=$1 AND tenant_id=$2 AND status='pending' RETURNING *`,
      [req.params.id, req.user.tenant_id]
    );
    if (!inv.rowCount) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'صورتحساب قابل پرداخت نیست.');
    }
    await client.query(
      `UPDATE subscriptions SET status='active', starts_at=now(), ends_at=now() + interval '1 month'
       WHERE tenant_id=$1 AND status='pending'`, [req.user.tenant_id]
    );
    await client.query(`UPDATE tenants SET status='active' WHERE id=$1`, [req.user.tenant_id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

// ============================================================
// SUPER ADMIN
// ============================================================
router.get('/api/super/bootstrap', requireAuth, requireSuper, wrap(async (req, res) => {
  const [tenants, plans, invoices, orders, views] = await Promise.all([
    query(`SELECT t.*, p.name_fa AS plan_name,
            (SELECT COUNT(*) FROM items i WHERE i.tenant_id=t.id) AS item_count
           FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id ORDER BY t.id DESC`),
    query('SELECT * FROM plans ORDER BY position,id'),
    query(`SELECT i.*, t.name_fa AS tenant_name FROM invoices i JOIN tenants t ON t.id=i.tenant_id
           ORDER BY i.issued_at DESC LIMIT 100`),
    query(`SELECT COUNT(*)::int AS c, COALESCE(SUM(total),0)::bigint AS s FROM orders`),
    query('SELECT COUNT(*)::int AS c FROM page_views')
  ]);
  res.json({
    tenants: tenants.rows, plans: plans.rows, invoices: invoices.rows,
    stats: { orders: orders.rows[0].c, revenue: Number(orders.rows[0].s), views: views.rows[0].c }
  });
}));

router.patch('/api/super/tenants/:id', requireAuth, requireSuper, wrap(async (req, res) => {
  const b = req.body || {};
  const sets = [];
  const vals = [];
  if (b.status) { vals.push(b.status); sets.push(`status=$${vals.length}`); }
  if (b.plan_id) { vals.push(b.plan_id); sets.push(`plan_id=$${vals.length}`); }
  if (!sets.length) return fail(res, 400, 'هیچ فیلدی ارسال نشد.');
  vals.push(req.params.id);
  const r = await query(`UPDATE tenants SET ${sets.join(',')} WHERE id=$${vals.length} RETURNING *`, vals);
  res.json(r.rows[0]);
}));

router.post('/api/super/plans', requireAuth, requireSuper, wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.slug || !b.name_fa) return fail(res, 400, 'slug و نام لازم است.');
  const r = await query(
    `INSERT INTO plans (slug,name_fa,name_en,price_monthly,max_items,max_menus,custom_domain,
      multilingual,ordering,banners,analytics,position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [slugify(b.slug), b.name_fa, b.name_en || null, Number(b.price_monthly) || 0,
     Number(b.max_items) || 25, Number(b.max_menus) || 1, !!b.custom_domain, !!b.multilingual,
     b.ordering !== false, !!b.banners, !!b.analytics, Number(b.position) || 0]
  );
  res.json(r.rows[0]);
}));

router.patch('/api/super/plans/:id', requireAuth, requireSuper, wrap(async (req, res) => {
  const b = req.body || {};
  const allowed = ['name_fa','name_en','price_monthly','max_items','max_menus','custom_domain',
                   'multilingual','ordering','banners','analytics','active','position'];
  const sets = []; const vals = [];
  allowed.forEach((f) => {
    if (Object.prototype.hasOwnProperty.call(b, f)) {
      vals.push(b[f]); sets.push(`${f}=$${vals.length}`);
    }
  });
  if (!sets.length) return fail(res, 400, 'هیچ فیلدی ارسال نشد.');
  vals.push(req.params.id);
  const r = await query(`UPDATE plans SET ${sets.join(',')} WHERE id=$${vals.length} RETURNING *`, vals);
  res.json(r.rows[0]);
}));

module.exports = router;
