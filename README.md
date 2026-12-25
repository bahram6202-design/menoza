# منوزا (MENOZA) — سامانه منوی دیجیتال و QR چندمستاجر

منوزا به هر رستوران (مستاجر) اجازه میدهد منوی دیجیتال خودش را داشته باشد، QR و بارکد مخصوص هر میز چاپ کند، سفارش بگیرد، پرداخت آنلاین و اشتراک را مدیریت کند و با دستیار هوشمند به مشتری پاسخ دهد. معماری آن مستقل از میزبانی خاص است و برای اجرای خوشه‌ای با PM2 و PostgreSQL آماده است.

## امکانات

- **چند مستاجر:** مسیر کوتاه `/[slug]`، مسیر `/r/[slug]` و subdomain (`resto.example.com`)؛ تمام کوئریها با `tenant_id` در سمت سرور فیلتر میشوند.
- **منو:** چند منو، دستهبندی، آیتم، توضیحات، عکس، برچسب حساسیت غذایی، آیتم ویژه، موجود/ناموجود، تغییر دسته‌ای قیمت.
- **قالب و برند:** ۵ قالب منو (`classic`، `modern`، `dark`، `cafe`، `minimal`)، فونت (`sans`، `serif`، `rounded`)، رنگهای اصلی و تاکید، لوگو، بنر.
- **QR و بارکد:** هر میز توکن پایدار، QR (`/api/public/qr/:token.png`) و بارکد Code128 (`/api/public/barcode/table/:token.png`)، صفحه چاپ A4 (`/r/:slug/qr`). بارکد سفارش هم برای پیگیری تولید میشود.
- **سفارش:** سبد خرید، ثبت سفارش در PostgreSQL، پیگیری با توکن و بارکد سفارش، ارسال خلاصه به واتساپ، تغییر وضعیت در پنل، فراخوان سالن‌دار و نمایش آن در پنل.
- **پرداخت:** حالت آزمایشی `mock` (پیشفرض)، زرین‌پال (`zarinpal`) و Stripe (`stripe`) با کلید از `.env` و webhook.
- **اشتراک:** پلنها، سقف آیتم/منو، صورتحساب و فعالسازی خودکار پس از پرداخت.
- **ورود:** ایمیل/رمز + ورود با موبایل و OTP (`console` در توسعه، `kavenegar` / `ghasedak` در production)، باطل‌سازی نشست هنگام خروج (`token_version`).
- **ایجنت منو:** پاسخ قانونمحور محلی بدون کلید، یا اتصال اختیاری به مدل سازگار OpenAI (`AI_API_URL`، `AI_API_KEY`، `AI_MODEL`).
- **پنلها:** پنل مالک (`/admin`) شامل نمای کلی، فراخوانها، پرفروشها، منو، میزها، بنرها، سفارشها، تنظیمات و صورتحساب؛ سوپر ادمین (`/super`) برای رستورانها، پلنها و صورتحسابها.
- **امنیت و اسکیل:** Helmet، بررسی Origin، محدودیت نرخ، کوکی HttpOnly/SameSite، لاگ ممیزی، محدودیت IP سوپر ادمین، کش درحافظه با TTL (تعویضپذیر با Redis)، اجرای خوشه‌ای PM2.

## نصب محلی (Windows / macOS / Linux)

پیشنیاز: Node.js 20+ و PostgreSQL 14+.

```bash
npm install
cp .env.example .env
# .env را ویرایش کنید و DATABASE_URL و JWT_SECRET را تنظیم نمایید
npm run migrate
npm run seed
npm start
```

- منوی دمو: `http://localhost:3000/r/safare` (یا `http://localhost:3000/safare`)
- ورود پنل: `http://localhost:3000/login`
- تست یکپارچه (با اجرا بودن سرور): `npm run test:smoke` — ۲۸ سناریو شامل سفارش، پیگیری، QR/بارکد، OTP، خروج، سوپر ادمین و ایزولاسیون دو مستاجر.
- تست نمایش موبایل (با اجرا بودن سرور و نصب Google Chrome): `npm run test:mobile` — بررسی عرضهای ۳۹۰×۸۴۴ و ۳۶۰×۷۴۰ برای اسکرول افقی، تصاویر خراب و هدفهای لمسی کوچک.

## نصب روی VPS (Ubuntu)

```bash
# 1) پیشنیازها
sudo apt update
sudo apt install nodejs npm postgresql nginx certbot python3-certbot-nginx -y

# 2) دیتابیس
sudo -u postgres psql -c "CREATE USER menuuser WITH PASSWORD 'YOUR_STRONG_PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE menu_saas OWNER menuuser;"

# 3) پروژه
sudo mkdir -p /var/www/menoza
sudo cp -r . /var/www/menoza
cd /var/www/menoza
npm install --omit=dev

# 4) تنظیمات production
cp .env.example .env
nano .env
# NODE_ENV=production, BASE_URL=https://yourdomain.com
# DATABASE_URL=postgres://menuuser:...@127.0.0.1:5432/menu_saas
# JWT_SECRET حداقل ۳۲ کاراکتر تصادفی، COOKIE_SECURE=true, TRUST_PROXY=1
# SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD را حتماً عوض کنید

npm run migrate
npm run seed     # فقط برای دمو؛ در محیط واقعی میتوانید حذف یا ویرایش کنید

# 5) اجرا با PM2 (خوشه‌ای متناسب با تعداد CPU)
sudo npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup

# 6) nginx و SSL
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/menoza
sudo ln -s /etc/nginx/sites-available/menoza /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d yourdomain.com
```

## حسابهای آزمایشی

| نقش | ایمیل | رمز |
|---|---|---|
| سوپر ادمین | `admin@example.com` (یا `SUPER_ADMIN_EMAIL`) | `change-me` (یا `SUPER_ADMIN_PASSWORD`) |
| رستوران دمو | `demo@menu.ir` | `demo1234` |

**قبل از تحویل به مشتری رمزها را تغییر دهید.**

## متغیرهای محیطی

| متغیر | توضیح |
|---|---|
| `PORT` | پورت برنامه (پیشفرض ۳۰۰۰) |
| `NODE_ENV` | `production` برای بررسی اسرار و رفتار HTTPS |
| `BASE_URL` | آدرس کامل سایت برای ساخت لینک QR و sitemap |
| `DATABASE_URL` | رشته اتصال PostgreSQL (کاراکترهای ویژه را کدگذاری کنید، مثلاً `@` → `%40`) |
| `DB_SSL` | `true` اگر دیتابیس SSL نیاز دارد |
| `JWT_SECRET` | کلید امضای کوکی؛ در production حداقل ۳۲ کاراکتر |
| `COOKIE_SECURE` | `true` هنگام HTTPS |
| `TRUST_PROXY` | `1` پشت nginx |
| `PAYMENT_PROVIDER` | `mock` (پیشفرض)، `zarinpal` یا `stripe` |
| `ZARINPAL_MERCHANT_ID` | شناسه پذیرنده زرین‌پال |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | کلیدها و webhook Stripe |
| `SMS_PROVIDER` | `console` (توسعه)، `kavenegar` یا `ghasedak` |
| `KAVENEGAR_API_KEY` / `GHASEDAK_API_KEY` / `GHASEDAK_LINE` | کلیدهای سرویس پیامک OTP |
| `AI_API_URL` / `AI_API_KEY` / `AI_MODEL` | اختیاری؛ اتصال ایجنت به مدل سازگار OpenAI |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` | حساب مدیر سامانه |
| `SUPER_ADMIN_IPS` | اختیاری؛ لیست IP مجاز سوپر ادمین با کاما |

## پرداخت واقعی

- **زرین‌پال:** `PAYMENT_PROVIDER=zarinpal` و `ZARINPAL_MERCHANT_ID` را تنظیم کنید. بازگشت از درگاه `/api/pay/zarinpal/callback` است و تأیید آنلاین انجام میشود.
- **Stripe:** `PAYMENT_PROVIDER=stripe`، `STRIPE_SECRET_KEY` و `STRIPE_WEBHOOK_SECRET`؛ webhook در `/api/pay/stripe/webhook` با بررسی امضا.
- بدون کلید، پرداخت در حالت `mock` تأیید میشود و **نباید برای پول واقعی استفاده شود**.

## پشتیبان‌گیری و بازیابی

```bash
# پشتیبان دیتابیس (روزانه با cron)
pg_dump "$DATABASE_URL" | gzip > /var/backups/menoza/db-$(date +%F).sql.gz
sha256sum /var/backups/menoza/db-$(date +%F).sql.gz > /var/backups/menoza/db-$(date +%F).sha256

# بازیابی در محیط آزمایشی
gunzip -c db-YYYY-MM-DD.sql.gz | psql "$DATABASE_URL_TEST"
```

اگر بعداً آپلود فایل اضافه شود، پوشه رسانهها جداگانه پشتیبانگیری شود. پیش از هر migration، از یک پشتیبان قابل بازیابی مطمئن شوید.

## ساختار پروژه

```
src/
  server.js     راهانداز Express، صفحات، robots/sitemap، مسیر /[slug]
  routes.js     تمام APIها
  db.js         Pool دیتابیس
  auth.js       لاگین، JWT، باطل‌سازی نشست و نقشها
  tenant.js     تشخیص مستاجر از /[slug]، /r/:slug، subdomain یا هدر
  security.js   Origin، محدودیت IP سوپر ادمین، audit و بررسی اسرار
  payments.js   mock / Zarinpal / Stripe و webhook
  sms.js        OTP با console / kavenegar / ghasedak
  agent.js      دستیار منو (محلی یا OpenAI-compatible)
  cache.js      کش TTL درحافظه (قابل تعویض با Redis)
  migrate.js    اعمال schema.sql
  seed.js       پلنها و دادههای آزمایشی
views/          قالبهای EJS
public/         CSS و JavaScript
deploy/         نمونه nginx و systemd
ecosystem.config.js  تنظیم خوشه‌ای PM2
tests/smoke.js        تست یکپارچه دود
tests/mobile-check.js بررسی نمایش موبایل با Chrome headless (CDP)
```
