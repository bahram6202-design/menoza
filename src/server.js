require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { query } = require('./db');
const { loadUser } = require('./auth');
const { resolveTenant, isSubdomainHost, publicUrl } = require('./tenant');
const routes = require('./routes');
const payments = require('./payments');
const security = require('./security');

security.assertProductionSecrets();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: false
}));
app.use(compression());

// Stripe needs the raw body for signature verification.
app.post('/api/pay/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const r = await payments.stripeWebhook(req.body, req.headers['stripe-signature']);
    res.status(r.ok ? 200 : 400).json(r);
  } catch (err) {
    console.error('[stripe webhook]', err.message);
    res.status(400).json({ ok: false, message: err.message });
  }
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.get('/favicon.ico', (req, res) => res.redirect(302, '/favicon.svg'));
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0
}));

app.use(security.originCheck);

app.use(async (req, res, next) => {
  req.user = await loadUser(req);
  next();
});
app.use(security.superIpCheck);

// Audit every state-changing API call.
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    res.on('finish', () => security.audit(req, `${req.method} ${req.path}`, { status: res.statusCode }));
  }
  next();
});

// ---------- Public landing (main domain) ----------
app.get('/', async (req, res, next) => {
  if (isSubdomainHost(req)) return next();
  if (req.user) {
    if (req.user.role === 'super') return res.redirect('/super');
    return res.redirect('/admin');
  }
  const { rows: plans } = await query('SELECT * FROM plans WHERE active ORDER BY position,id');
  res.render('landing', { plans, user: req.user });
});

// ---------- Auth pages ----------
app.get('/login', (req, res) => {
  if (req.user) return res.redirect(req.user.role === 'super' ? '/super' : '/admin');
  res.render('login', { user: null });
});

app.get('/admin', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (!req.user.tenant_id) return res.redirect('/super');
  res.render('admin', { user: req.user });
});

app.get('/super', (req, res) => {
  if (!req.user || req.user.role !== 'super') return res.redirect('/login');
  res.render('super', { user: req.user });
});

// ---------- Public tenant menu ----------
async function renderMenu(req, res) {
  const tid = req.tenant.id;
  const [menus, categories, items, banners] = await Promise.all([
    query('SELECT * FROM menus WHERE tenant_id=$1 AND active ORDER BY position,id', [tid]),
    query('SELECT * FROM categories WHERE tenant_id=$1 ORDER BY menu_id,position,id', [tid]),
    query('SELECT * FROM items WHERE tenant_id=$1 ORDER BY category_id,position,id', [tid]),
    query('SELECT * FROM banners WHERE tenant_id=$1 AND active ORDER BY position,id', [tid])
  ]);

  let table = null;
  if (req.query.table) {
    const t = await query('SELECT id,label,token FROM tables WHERE token=$1 AND tenant_id=$2', [req.query.table, tid]);
    table = t.rows[0] || null;
  }

  if (req.tenant.can_analytics) {
    query(
      'INSERT INTO page_views (tenant_id,path,table_id) VALUES ($1,$2,$3)',
      [tid, req.originalUrl, table && table.id ? table.id : null]
    ).catch(() => {});
  }

  const bannerImage = banners.rows.find(b => b.image_url);
  const itemImage = items.rows.find(i => i.image_url);
  const heroImage = (bannerImage && bannerImage.image_url) || (itemImage && itemImage.image_url) || '/images/hero-safare.webp';

  res.render('menu', {
    tenant: req.tenant,
    menus: menus.rows,
    categories: categories.rows,
    items: items.rows,
    banners: banners.rows,
    heroImage,
    table,
    baseUrl: process.env.BASE_URL || '',
    canonical: publicUrl(req.tenant, req.originalUrl.includes('?') ? '' : '')
  });
}

app.get('/r/:slug', resolveTenant, renderMenu);
app.get('/r/:slug/qr', resolveTenant, async (req, res, next) => {
  if (!req.tenant.qr_print) return res.status(403).send('چاپ QR در پلن شما فعال نیست.');
  const { rows: tables } = await query('SELECT id,label,token FROM tables WHERE tenant_id=$1 ORDER BY id', [req.tenant.id]);
  res.render('qr-print', {
    tenant: req.tenant, tables: tables.rows,
    qrUrl: (token) => publicUrl(req.tenant, `?table=${token}`)
  });
});

// Subdomain root
app.get('/', resolveTenant, renderMenu);

// ---------- API ----------
app.use('/api/public/menu', resolveTenant);
app.use('/api/public/order', resolveTenant);
app.use('/api/public/call', resolveTenant);
app.use('/api/public/agent', resolveTenant);
app.use(routes);

// ---------- SEO: robots & sitemap ----------
app.get('/robots.txt', (req, res) => {
  const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /super\nDisallow: /login\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
});

app.get('/sitemap.xml', wrap(async (req, res) => {
  const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const { rows } = await query("SELECT slug FROM tenants WHERE status IN ('active','trial') ORDER BY id");
  const urls = [`<url><loc>${base}/</loc></url>`, ...rows.map(t => `<url><loc>${base}/r/${t.slug}</loc></url>`)];
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`
  );
}));

// ---------- Short public menu URL: /[slug] ----------
const RESERVED_SLUGS = new Set(['www','app','api','admin','panel','static','assets','r','q','super','menu','login','favicon','robots','sitemap']);
app.get('/:slug', (req, res, next) => {
  const s = String(req.params.slug || '').toLowerCase();
  if (!/^[a-z0-9\u0600-\u06ff-]+$/.test(s) || RESERVED_SLUGS.has(s)) return next('route');
  req.headers['x-tenant-slug'] = s;
  next();
}, resolveTenant, renderMenu);

// ---------- Errors ----------
app.use((req, res) => res.status(404).json({ error: 'not found' }));
app.use((err, req, res, next) => {
  console.error('[error]', req.method, req.originalUrl, err.message);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: process.env.NODE_ENV === 'production' ? 'خطای سرور' : err.message });
});

app.listen(PORT, () => {
  console.log(`🚀 MENOZA running on http://localhost:${PORT}`);
});
