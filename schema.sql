-- ============================================================
-- MENOZA schema — PostgreSQL 14+
-- ============================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Plans (what you sell to restaurants) ----------
CREATE TABLE IF NOT EXISTS plans (
  id              SERIAL PRIMARY KEY,
  slug            TEXT UNIQUE NOT NULL,
  name_fa         TEXT NOT NULL,
  name_en         TEXT,
  price_monthly   BIGINT NOT NULL DEFAULT 0,
  max_items       INTEGER NOT NULL DEFAULT 25,
  max_menus       INTEGER NOT NULL DEFAULT 1,
  custom_domain   BOOLEAN NOT NULL DEFAULT false,
  multilingual    BOOLEAN NOT NULL DEFAULT false,
  ordering        BOOLEAN NOT NULL DEFAULT false,
  banners         BOOLEAN NOT NULL DEFAULT false,
  analytics       BOOLEAN NOT NULL DEFAULT false,
  qr_print        BOOLEAN NOT NULL DEFAULT true,
  position        INTEGER NOT NULL DEFAULT 0,
  active          BOOLEAN NOT NULL DEFAULT true
);

-- ---------- Tenants (restaurants / branches) ----------
CREATE TABLE IF NOT EXISTS tenants (
  id            SERIAL PRIMARY KEY,
  slug          TEXT UNIQUE NOT NULL,
  name_fa       TEXT NOT NULL,
  name_en       TEXT,
  domain        TEXT UNIQUE,
  plan_id       INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  parent_id     INTEGER REFERENCES tenants(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'trial',
  theme_color   TEXT NOT NULL DEFAULT '#1f4d3a',
  accent_color  TEXT NOT NULL DEFAULT '#c8a45c',
  logo_url      TEXT,
  description_fa TEXT,
  description_en TEXT,
  address_fa    TEXT,
  phone         TEXT,
  whatsapp      TEXT,
  instagram     TEXT,
  theme         TEXT NOT NULL DEFAULT 'classic',
  font          TEXT NOT NULL DEFAULT 'sans',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Users ----------
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  tenant_id     INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'owner', -- super | owner | staff
  phone         TEXT UNIQUE,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Menus (multiple menus per tenant) ----------
CREATE TABLE IF NOT EXISTS menus (
  id       SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name_fa  TEXT NOT NULL,
  name_en  TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  active   BOOLEAN NOT NULL DEFAULT true
);

-- ---------- Categories ----------
CREATE TABLE IF NOT EXISTS categories (
  id           SERIAL PRIMARY KEY,
  tenant_id    INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  menu_id      INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  name_fa      TEXT NOT NULL,
  name_en      TEXT,
  description_fa TEXT,
  description_en TEXT,
  position     INTEGER NOT NULL DEFAULT 0
);

-- ---------- Items ----------
CREATE TABLE IF NOT EXISTS items (
  id            SERIAL PRIMARY KEY,
  tenant_id     INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category_id   INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name_fa       TEXT NOT NULL,
  name_en       TEXT,
  description_fa TEXT,
  description_en TEXT,
  price         BIGINT NOT NULL DEFAULT 0,
  image_url     TEXT,
  available     BOOLEAN NOT NULL DEFAULT true,
  featured      BOOLEAN NOT NULL DEFAULT false,
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  badge_fa      TEXT,
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Tables (QR destinations) ----------
CREATE TABLE IF NOT EXISTS tables (
  id        SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  label     TEXT NOT NULL,
  token     TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(9), 'hex'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Promo banners ----------
CREATE TABLE IF NOT EXISTS banners (
  id         SERIAL PRIMARY KEY,
  tenant_id  INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title_fa   TEXT,
  title_en   TEXT,
  subtitle_fa TEXT,
  link       TEXT,
  image_url  TEXT,
  active     BOOLEAN NOT NULL DEFAULT true,
  position   INTEGER NOT NULL DEFAULT 0
);

-- ---------- Orders ----------
CREATE TABLE IF NOT EXISTS orders (
  id             SERIAL PRIMARY KEY,
  tenant_id      INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  table_id       INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  customer_name  TEXT,
  customer_phone TEXT,
  items          JSONB NOT NULL,
  total          BIGINT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'new', -- new | preparing | ready | done | cancelled
  payment_method TEXT, -- whatsapp | mock | gateway
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  track_token    TEXT UNIQUE DEFAULT encode(gen_random_bytes(9), 'hex'),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Subscriptions & invoices ----------
CREATE TABLE IF NOT EXISTS subscriptions (
  id         SERIAL PRIMARY KEY,
  tenant_id  INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id    INTEGER NOT NULL REFERENCES plans(id),
  starts_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at    TIMESTAMPTZ,
  status     TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS invoices (
  id              SERIAL PRIMARY KEY,
  tenant_id       INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
  amount          BIGINT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | paid | void
  issued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at         TIMESTAMPTZ
);

-- ---------- Analytics ----------
CREATE TABLE IF NOT EXISTS page_views (
  id        BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  path      TEXT,
  table_id  INTEGER,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- OTP login ----------
CREATE TABLE IF NOT EXISTS otp_codes (
  id         SERIAL PRIMARY KEY,
  phone      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used       BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, created_at DESC);

-- ---------- Payment attempts ----------
CREATE TABLE IF NOT EXISTS payments (
  id         SERIAL PRIMARY KEY,
  tenant_id  INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  order_id   INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  provider   TEXT NOT NULL,
  amount     BIGINT NOT NULL,
  authority  TEXT,
  ref_id     TEXT,
  description TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at    TIMESTAMPTZ
);

-- ---------- Waiter calls ----------
CREATE TABLE IF NOT EXISTS waiter_calls (
  id        SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  table_id  INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  status    TEXT NOT NULL DEFAULT 'waiting',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Audit log ----------
CREATE TABLE IF NOT EXISTS audit_logs (
  id        BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER,
  user_id   INTEGER,
  action    TEXT NOT NULL,
  detail    JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip        TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- ---------- Indexes ----------
CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories(tenant_id, menu_id, position);
CREATE INDEX IF NOT EXISTS idx_items_tenant ON items(tenant_id, category_id, position);
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_views_tenant ON page_views(tenant_id, viewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_tables_token ON tables(token);

-- Safe upgrades for existing databases
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS font TEXT NOT NULL DEFAULT 'sans';
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS track_token TEXT UNIQUE DEFAULT encode(gen_random_bytes(9),'hex');
