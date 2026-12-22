const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { query } = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const COOKIE = 'menusaaS';

function sign(user) {
  return jwt.sign(
    { id: user.id, tenant_id: user.tenant_id, role: user.role, tv: user.token_version || 0 },
    SECRET,
    { expiresIn: '30d' }
  );
}

function setCookie(res, user) {
  res.cookie(COOKIE, sign(user), {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/'
  });
}

function clearCookie(res) {
  res.clearCookie(COOKIE, { path: '/' });
}

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

async function loadUser(req) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, SECRET);
    const { rows } = await query(
      `SELECT u.id, u.tenant_id, u.email, u.role, u.token_version,
              t.slug, t.name_fa, t.name_en, t.status, t.theme_color, t.accent_color,
              t.logo_url, t.description_fa, t.description_en, t.address_fa,
              t.phone, t.whatsapp, t.instagram, t.domain, t.plan_id, t.parent_id,
              p.slug AS plan_slug, p.name_fa AS plan_name, p.max_items, p.max_menus,
              p.custom_domain, p.multilingual, p.ordering, p.banners, p.analytics, p.qr_print
       FROM users u
       LEFT JOIN tenants t ON t.id = u.tenant_id
       LEFT JOIN plans p ON p.id = t.plan_id
       WHERE u.id = $1`,
      [payload.id]
    );
    if (!rows[0]) return null;
    if (rows[0].tenant_id && payload.tenant_id !== rows[0].tenant_id) return null;
    if ((payload.tv || 0) !== (rows[0].token_version || 0)) return null;
    return rows[0];
  } catch (err) {
    return null;
  }
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'لطفاً وارد شوید.' });
  next();
}

function requireTenant(req, res, next) {
  if (!req.user || !req.user.tenant_id) {
    return res.status(403).json({ error: 'دسترسی لازم وجود ندارد.' });
  }
  next();
}

function requireSuper(req, res, next) {
  if (!req.user || req.user.role !== 'super') {
    return res.status(403).json({ error: 'دسترسی super-admin لازم است.' });
  }
  next();
}

module.exports = {
  COOKIE, sign, setCookie, clearCookie, hashPassword, verifyPassword,
  loadUser, requireAuth, requireTenant, requireSuper
};
