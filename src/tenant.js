const { query } = require('./db');
const cache = require('./cache');

const RESERVED = new Set(['www', 'app', 'api', 'admin', 'panel', 'static', 'assets', 'localhost', 'menu', 'menus']);

function hostParts(req) {
  const raw = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return raw.split(':')[0].split('.');
}

function isSubdomainHost(req) {
  const parts = hostParts(req);
  if (process.env.NODE_ENV !== 'production' && parts.length < 3) return false;
  if (parts.length < 3) return false;
  const sub = parts[0].toLowerCase();
  return !RESERVED.has(sub);
}

async function resolveTenant(req, res, next) {
  try {
    let slug = null;
    let domain = null;

    const source = req.originalUrl || req.url || req.path;
    const pathMatch = source.match(/\/r\/([^/?#]+)/);
    if (pathMatch) {
      try { slug = decodeURIComponent(pathMatch[1]).toLowerCase(); }
      catch (e) { slug = pathMatch[1].toLowerCase(); }
    } else if (isSubdomainHost(req)) {
      slug = hostParts(req)[0].toLowerCase();
    } else if (req.headers['x-tenant-slug'] || req.query.tenant || (req.body && req.body.tenant_slug)) {
      // Public menu requests may carry the visible slug as a header/param.
      slug = String(req.headers['x-tenant-slug'] || req.query.tenant || req.body.tenant_slug).toLowerCase();
    } else {
      domain = hostParts(req).join('.').toLowerCase();
    }

    if (!slug && !domain) return res.status(404).send('رستوران یافت نشد.');

    const sql = slug
      ? `SELECT t.*, p.slug AS plan_slug, p.ordering AS can_order, p.banners AS can_banner,
                p.analytics AS can_analytics, p.multilingual AS can_lang
         FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
         WHERE t.slug = $1 AND t.status IN ('active','trial')`
      : `SELECT t.*, p.slug AS plan_slug, p.ordering AS can_order, p.banners AS can_banner,
                p.analytics AS can_analytics, p.multilingual AS can_lang
         FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
         WHERE t.domain = $1 AND t.status IN ('active','trial')`;

    const cacheKey = 'tenant:' + (slug || domain);
    let rows = cache.get(cacheKey);
    if (!rows) {
      rows = (await query(sql, [slug || domain])).rows;
      cache.set(cacheKey, rows, 10000);
    }
    if (!rows[0]) return res.status(404).send('رستوران یافت نشد.');

    req.tenant = rows[0];
    req.tenantSlug = rows[0].slug;
    next();
  } catch (err) {
    next(err);
  }
}

function publicUrl(tenant, path = '') {
  const base = (process.env.BASE_URL || '').replace(/\/$/, '');
  if (tenant.domain && process.env.NODE_ENV === 'production') {
    return `https://${tenant.domain}${path}`;
  }
  return `${base}/r/${tenant.slug}${path}`;
}

module.exports = { resolveTenant, publicUrl, isSubdomainHost };
