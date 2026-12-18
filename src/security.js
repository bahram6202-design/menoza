const { query } = require('./db');

// Blocks cross-site state-changing requests even with SameSite cookies.
function originCheck(req, res, next) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // native apps / curl
  try {
    const host = new URL(origin).host.toLowerCase();
    const allowed = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (host === allowed) return next();
    // Wildcard subdomains share the same registrable domain
    const base = allowed.split('.').slice(-2).join('.');
    if (host.endsWith('.' + base)) return next();
  } catch (e) { /* malformed Origin */ }
  return res.status(403).json({ error: 'درخواست نامعتبر است.' });
}

function superIpCheck(req, res, next) {
  const list = (process.env.SUPER_ADMIN_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) return next();
  if (!req.user || req.user.role !== 'super') return next();
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const ok = list.some(entry => entry === ip || (entry.endsWith('/') && ip.startsWith(entry.slice(0, -1))));
  if (!ok) return res.status(403).json({ error: 'دسترسی از این آدرس مجاز نیست.' });
  next();
}

async function audit(req, action, detail) {
  try {
    await query(
      `INSERT INTO audit_logs (tenant_id,user_id,action,detail,ip)
       VALUES ($1,$2,$3,$4::jsonb,$5)`,
      [req.user?.tenant_id || null, req.user?.id || null, action,
       JSON.stringify(detail || {}), req.ip || null]
    );
  } catch (err) {
    console.error('[audit]', err.message);
  }
}

function assertProductionSecrets() {
  if (process.env.NODE_ENV !== 'production') return;
  const secret = process.env.JWT_SECRET || '';
  if (secret.length < 32) {
    console.error('❌ JWT_SECRET must be at least 32 characters in production.');
    process.exit(1);
  }
  if (process.env.COOKIE_SECURE !== 'true') {
    console.warn('⚠️  COOKIE_SECURE is not true; set it when using HTTPS.');
  }
}

module.exports = { originCheck, superIpCheck, audit, assertProductionSecrets };
