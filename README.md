# منوزا (MENOZA) — سامانه منوی دیجیتال و QR چندمستاجر

سامانهای است که به هر رستوران (مستاجر) اجازه میدهد منوی دیجیتال خودش را داشته باشد، QR و بارکد مخصوص هر میز چاپ کند، سفارش بگیرد و با پلن اشتراک مدیریت شود. منوزا آماده اسکیل افقی (چند نمونه با PM2) و اتصال ایجنت هوش مصنوعی است.

## امکانات نسخه اول

- **چند مستاجر:** هم با subdomain (`resto.example.com`) و هم با مسیر (`example.com/r/resto`)
- **منو:** چند منو، دستهبندی، آیتمها، عکس، توضیحات، برچسب حساسیت غذایی، آیتم ویژه، موجود/ناموجود
- **بروزرسانی لحظهای:** تغییر قیمت بهصورت دستهای و مخفی کردن آیتم بدون تعویض QR
- **QR میز:** هر میز توکن مخصوص، صفحه چاپ A4، لینک پایدار حتی با تغییر منو
- **سفارش:** سبد خرید مشتری، ثبت سفارش در دیتابیس، ارسال خلاصه به واتساپ، وضعیت سفارش در پنل
- **پرداخت:** حالت آزمایشی (mock) و جایگاه اتصال Stripe
- **اشتراک و صورتحساب:** پلنها، سقف آیتم/منو، صورتحساب و پرداخت آزمایشی
- **پنل ادمین:** ویرایش منو، بنرها، میزها، سفارشها، تنظیمات برند و تم رنگی
- **سوپر ادمین:** مدیریت رستورانها، پلنها و صورتحسابها

## نصب روی VPS (Ubuntu)

```bash
# 1) پیشنیازها
sudo apt update
sudo apt install nodejs npm postgresql nginx -y

# 2) دیتابیس
sudo -u postgres psql -c "CREATE USER menuuser WITH PASSWORD 'strongpassword';"
sudo -u postgres psql -c "CREATE DATABASE menu_saas OWNER menuuser;"

# 3) پروژه
sudo mkdir -p /var/www/menu-saas
sudo cp -r . /var/www/menu-saas
cd /var/www/menu-saas
npm install --omit=dev

# 4) تنظیمات
cp .env.example .env
nano .env
# حتماً JWT_SECRET، DATABASE_URL، BASE_URL و SUPER_ADMIN_* را تغییر دهید

# 5) ساخت جداول و داده اولیه
npm run migrate
npm run seed

# 6) اجرا با systemd
sudo cp deploy/menu-saas.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now menu-saas

# 7) nginx
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/menu-saas
sudo ln -s /etc/nginx/sites-available/menu-saas /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

## حسابهای آزمایشی

| نقش | ایمیل | رمز |
|---|---|---|
| سوپر ادمین | مقدار `SUPER_ADMIN_EMAIL` در `.env` | مقدار `SUPER_ADMIN_PASSWORD` |
| رستوران دمو | `demo@menu.ir` | `demo1234` |

منوی دمو: `http://YOUR_DOMAIN/r/safare`

## متغیرهای محیطی

| متغیر | توضیح |
|---|---|
| `PORT` | پورت برنامه (پیشفرض ۳۰۰۰) |
| `BASE_URL` | آدرس کامل سایت، برای ساخت لینک QR |
| `DATABASE_URL` | رشته اتصال PostgreSQL |
| `JWT_SECRET` | کلید امضای کوکی لاگین—حتماً تصادفی و بلند |
| `DB_SSL` | `true` اگر دیتابیس SSL نیاز دارد |
| `COOKIE_SECURE` | `true` وقتی HTTPS دارید |
| `STRIPE_SECRET_KEY` | اختیاری؛ خالی به معنی پرداخت آزمایشی است |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` | حساب مدیر سامانه |

## نکات مهم

- قبل از راهاندازی، قیمت پلنها را در `src/seed.js` و نام/اطلاعات رستوران دمو را ویرایش کنید.
- دامنه اختصاصی فقط در پلن `plus` فعال است و نیاز به DNS دارد.
- پرداخت فعلاً **آزمایشی** است؛ برای پول واقعی باید Stripe یا درگاه ایرانی متصل شود.
- برای ایمیل/پیامک واقعی باید سرویس خارجی اضافه شود.
- فونت و عکسها همگی محلی/CSSاند و وابستگی خارجی ندارند.

## ساختار پروژه

```
src/
  server.js     راهانداز Express و صفحات
  routes.js     تمام APIها
  db.js         Pool دیتابیس
  auth.js       لاگین، JWT و نقشها
  tenant.js     تشخیص مستاجر از subdomain یا /r/:slug
  migrate.js    اعمال schema.sql
  seed.js       پلنها و دادههای آزمایشی
views/          قالبهای EJS
public/         CSS و JavaScript
deploy/         نمونه nginx و systemd
```
