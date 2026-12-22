#!/usr/bin/env node
/**
 * منوزا MENOZA — integration smoke test
 * Run: npm run test:smoke   (server must be running on BASE_URL, default http://localhost:3000)
 * Requires: .env with DATABASE_URL (used only to clean up the temporary test tenant).
 */
require('dotenv').config();
const { query, pool } = require('../src/db');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const results = [];
let failures = 0;

function ok(name, evidence) {
  results.push({ name, status: 'OK', evidence });
  console.log(`  ✅ ${name} — ${evidence}`);
}
function bad(name, evidence) {
  failures++;
  results.push({ name, status: 'FAIL', evidence });
  console.log(`  ❌ ${name} — ${evidence}`);
}
function check(name, cond, evidence) { cond ? ok(name, evidence) : bad(name, evidence); }

async function req(path, opts = {}) {
  const r = await fetch(BASE + path, opts);
  const ct = r.headers.get('content-type') || '';
  const body = ct.includes('application/json') ? await r.json()
    : ct.includes('image/') ? Buffer.from(await r.arrayBuffer())
    : await r.text();
  return { status: r.status, body, json: typeof body === 'object' && !Buffer.isBuffer(body) ? body : null,
           cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const post = (path, body, headers = {}) => req(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body || {})
});
const isPng = (b) => Buffer.isBuffer(b) && b.slice(0, 8).toString('hex') === '89504e470d0a1a0a';

async function main() {
  console.log(`MENOZA smoke test → ${BASE}\n`);

  // 1. Public pages & branding
  let r = await req('/');
  check('صفحه اصلی', r.status === 200 && r.body.includes('منوزا'), `HTTP ${r.status}`);
  r = await req('/r/safare');
  check('منوی عمومی بدون ورود + برندینگ', r.status === 200 && r.body.includes('سفره') && r.body.includes('منوزا') && r.body.includes('MENOZA'),
    `HTTP ${r.status}, نام رستوران و برند present`);
  check('SEO (canonical / og / description)', r.body.includes('rel="canonical"') && r.body.includes('og:title') && r.body.includes('name="description"'),
    'canonical + Open Graph + description در HTML منو');
  r = await req('/safare');
  check('مسیر کوتاه /[slug]', r.status === 200 && r.body.includes('سفره'), `HTTP ${r.status}`);
  r = await req('/robots.txt');
  check('robots.txt', r.status === 200 && r.body.includes('Sitemap:'), `HTTP ${r.status}`);
  r = await req('/sitemap.xml');
  check('sitemap.xml', r.status === 200 && r.body.includes('/r/safare'), `HTTP ${r.status}`);

  // 2. Public API
  r = await req('/api/public/menu', { headers: { 'X-Tenant-Slug': 'safare' } });
  const menu = r.json || {};
  const item = (menu.items || []).find(i => i.available);
  const tableToken = (await query('SELECT token FROM tables WHERE tenant_id=(SELECT id FROM tenants WHERE slug=$1) LIMIT 1', ['safare'])).rows[0]?.token;
  check('API منو و ایزولاسیون tenant', r.status === 200 && !!item && !!tableToken,
    `${(menu.items || []).length} آیتم، ${(menu.menus || []).length} منو، توکن میز موجود`);

  r = await post('/api/public/agent', { message: 'ارزانترین غذا چیه؟' }, { 'X-Tenant-Slug': 'safare' });
  check('ایجنت منو', r.status === 200 && r.json?.ok && !!r.json?.answer, `source=${r.json?.source}, answer length=${(r.json?.answer || '').length}`);

  r = await post('/api/public/call', { table_token: tableToken }, { 'X-Tenant-Slug': 'safare' });
  check('فراخوان سالن دار / محدودیت تکرار', r.status === 200 || r.status === 429,
    r.status === 200 ? `call_id=${r.json?.call_id}` : `rate-limit=${r.json?.error}`);

  r = await post('/api/public/order', {
    items: [{ id: item.id, qty: 1 }], table_token: tableToken,
    customer_name: 'تست منوزا', customer_phone: '09120000000',
    payment_method: 'mock', notes: 'smoke test'
  }, { 'X-Tenant-Slug': 'safare' });
  const order = r.json || {};
  check('ثبت سفارش + پرداخت آزمایشی', r.status === 200 && order.ok && order.track_token && order.total > 0,
    `order_id=${order.order_id}, total=${order.total}, payment=${order.method}`);

  if (order.track_token) {
    r = await req(`/api/public/order/${order.track_token}`, { headers: { 'X-Tenant-Slug': 'safare' } });
    check('پیگیری سفارش با توکن', r.status === 200 && r.json?.id === order.order_id, `status=${r.json?.status}, payment=${r.json?.payment_status}`);
    r = await req(`/api/public/barcode/order/${order.track_token}.png`);
    check('بارکد سفارش (Code128)', r.status === 200 && isPng(r.body), `PNG ${r.body.length} bytes`);
  }

  r = await req(`/api/public/qr/${tableToken}.png`);
  check('QR میز', r.status === 200 && isPng(r.body), `PNG ${r.body.length} bytes`);
  r = await req(`/api/public/barcode/table/${tableToken}.png`);
  check('بارکد میز (Code128)', r.status === 200 && isPng(r.body), `PNG ${r.body.length} bytes`);

  // 3. Origin protection
  r = await post('/api/public/call', {}, { 'X-Tenant-Slug': 'safare', Origin: 'https://evil.example' });
  check('محافظت Origin', r.status === 403, `HTTP ${r.status} ${r.json?.error || ''}`);

  // 4. OTP request & bad code (unique phone avoids 60s cooldown between runs)
  const otpPhone = '0912' + String(Date.now()).slice(-7);
  r = await post('/api/auth/otp/request', { phone: otpPhone });
  check('درخواست OTP', r.status === 200 && r.json?.ok, `dev_code emitted=${!!r.json?.dev_code}`);
  r = await post('/api/auth/otp/verify', { phone: otpPhone, code: '000000' });
  check('رد کد OTP نادرست', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);

  // 5. Owner login, admin bootstrap, logout
  r = await post('/api/auth/login', { email: 'demo@menu.ir', password: 'demo1234' });
  const ownerCookie = r.cookie;
  check('ورود ادمین رستوران', r.status === 200 && r.json?.role === 'owner', `role=${r.json?.role}`);
  r = await req('/api/admin/bootstrap', { headers: { Cookie: ownerCookie } });
  check('داده پنل ادمین (calls/topItems)', r.status === 200 && Array.isArray(r.json?.calls) && Array.isArray(r.json?.topItems),
    `orders=${r.json?.stats?.orders}, calls=${r.json?.calls?.length}, topItems=${r.json?.topItems?.length}`);
  r = await req('/api/auth/me', { headers: { Cookie: ownerCookie } });
  check('نشست فعال (/api/auth/me)', r.json?.user?.role === 'owner', `role=${r.json?.user?.role}`);
  await req('/api/auth/logout', { method: 'POST', headers: { Cookie: ownerCookie } });
  r = await req('/api/auth/me', { headers: { Cookie: ownerCookie } });
  check('خروج از نشست', r.json?.user == null, 'user=null');

  // 6. Super admin
  r = await post('/api/auth/login', { email: 'admin@example.com', password: 'change-me' });
  const superCookie = r.cookie;
  check('ورود سوپر ادمین', r.status === 200 && r.json?.role === 'super', `role=${r.json?.role}`);
  r = await req('/api/super/bootstrap', { headers: { Cookie: superCookie } });
  check('پنل سوپر ادمین', r.status === 200 && Array.isArray(r.json?.tenants), `tenants=${r.json?.tenants?.length}`);

  // 7. Two-tenant isolation
  const slug = 'smoke-' + Date.now().toString(36);
  const email = `${slug}@example.test`;
  const proPlanId = (await query(`SELECT id FROM plans WHERE slug='pro'`)).rows[0].id;
  r = await post('/api/auth/register', { email, password: 'SmokeTest123!', name_fa: 'رستوران تست', slug, plan_id: proPlanId });
  const tenantCookie = r.cookie;
  check('ثبت مستاجر دوم', r.status === 200 && r.json?.slug === slug, `slug=${slug}`);
  r = await req('/api/public/menu', { headers: { 'X-Tenant-Slug': slug } });
  const secondItems = r.json?.items || [];
  check('ایزولاسیون منوها', secondItems.length === 0, `مستاجر دوم ${secondItems.length} آیتم دارد (باید 0 باشد)`);
  r = await post('/api/public/order', {
    items: [{ id: item.id, qty: 1 }], payment_method: 'mock'
  }, { 'X-Tenant-Slug': slug });
  check('ایزولاسیون سفارش (آیتم مستاجر دیگر رد شود)', r.status === 400, `HTTP ${r.status} ${r.json?.error || ''}`);
  r = await req('/api/admin/bootstrap', { headers: { Cookie: tenantCookie } });
  check('ایزولاسیون پنل ادمین', r.status === 200 && r.json?.tenant?.slug === slug && r.json?.stats?.orders === 0,
    `tenant=${r.json?.tenant?.slug}, orders=${r.json?.stats?.orders}`);

  // Cleanup temp tenant (CASCADE)
  await query('DELETE FROM tenants WHERE slug=$1', [slug]);
  ok('پاکسازی مستاجر آزمایشی', `slug=${slug}`);

  console.log(`\n=== ${results.length - failures}/${results.length} تست موفق ===`);
  if (failures) process.exitCode = 1;
}

main()
  .catch(e => { console.error('❌ خطای اجرای تست:', e); process.exitCode = 1; })
  .finally(() => pool.end());
