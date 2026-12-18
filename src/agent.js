// MENOZA AI Agent — answers menu questions and takes orders.
// Works without external keys using built-in rules; optionally calls OpenAI-compatible API.
const { query } = require('./db');

const API_URL = process.env.AI_API_URL || '';
const API_KEY = process.env.AI_API_KEY || '';
const MODEL = process.env.AI_MODEL || 'gpt-4o-mini';

async function context(tenantId) {
  const [tenant, items, categories] = await Promise.all([
    query('SELECT name_fa,name_en,description_fa,phone,whatsapp FROM tenants WHERE id=$1', [tenantId]),
    query('SELECT name_fa,name_en,price,description_fa,available,allergens,badge_fa FROM items WHERE tenant_id=$1 ORDER BY position,id', [tenantId]),
    query('SELECT name_fa FROM categories WHERE tenant_id=$1 ORDER BY position,id', [tenantId])
  ]);
  return {
    restaurant: tenant.rows[0] || {},
    categories: categories.rows.map(r => r.name_fa),
    items: items.rows.filter(i => i.available).map(i => ({
      name: i.name_fa, price: i.price, description: i.description_fa,
      allergens: i.allergens, badge: i.badge_fa
    }))
  };
}

const money = n => Number(n || 0).toLocaleString('fa-IR') + ' تومان';

function localAnswer(message, ctx) {
  const m = String(message || '').toLowerCase();
  const items = ctx.items;
  if (!items.length) return 'در حال حاضر آیتمی در منو موجود نیست.';

  if (/(ارزان|قیمت|چند|چقدر|گران)/.test(m)) {
    const sorted = [...items].sort((a, b) => a.price - b.price).slice(0, 5);
    return 'قیمتها:\n' + sorted.map(i => `• ${i.name}: ${money(i.price)}`).join('\n');
  }
  if (/(پرفروش|پیشنهاد|توصیه|بهتر|ویژه)/.test(m)) {
    const top = items.filter(i => i.badge).slice(0, 5);
    const list = top.length ? top : [...items].sort((a, b) => b.price - a.price).slice(0, 3);
    return 'پیشنهاد من:\n' + list.map(i => `• ${i.name} — ${money(i.price)}`).join('\n');
  }
  if (/(حساسیت|آلرژ|گلوتن|لبنیات)/.test(m)) {
    const bad = items.filter(i => (i.allergens || []).length);
    return bad.length
      ? 'آیتمهای دارای حساسیت غذایی:\n' + bad.map(i => `• ${i.name}: ${(i.allergens || []).join('، ')}`).join('\n')
      : 'هیچ آیتمی با حساسیت غذایی ثبت نشده است.';
  }
  if (/(سفارش|خرید|سبد)/.test(m)) {
    return 'برای سفارش، غذای موردنظر را از منو انتخاب کنید و دکمه + بزنید، سپس «ثبت سفارش» را فشار دهید.';
  }
  if (/(تماس|تلفن|شماره|واتساپ|آدرس)/.test(m)) {
    return ctx.restaurant.phone ? `تلفن: ${ctx.restaurant.phone}` : 'برای اطلاعات تماس با رستوران هماهنگ کنید.';
  }
  if (/(منو|غذا|دسته)/.test(m)) {
    return `منوی ${ctx.restaurant.name_fa} شامل ${ctx.categories.join('، ')} است.\nمحبوبها:\n` +
      items.slice(0, 6).map(i => `• ${i.name}: ${money(i.price)}`).join('\n');
  }
  const found = items.filter(i => (i.name + ' ' + (i.description || '')).toLowerCase().includes(m));
  if (found.length) return found.slice(0, 5).map(i => `• ${i.name}: ${money(i.price)} — ${i.description || ''}`).join('\n');
  return ` من میتوانم درباره منو، قیمتهای °حساسیت غذایی، پیشنهادها و نحوه سفارش به شما کمک کنم. مثلاً بپرسید «ارزانترین غذا چیه؟»`;
}

function fixStray(text) {
  return String(text || '').replace(/°/g, '').replace(/^\s+/, '');
}

async function ask(tenantId, message, history = []) {
  const ctx = await context(tenantId);
  if (API_URL && API_KEY) {
    try {
      const system = `شما دستیار رستوران ${ctx.restaurant.name_fa} هستید. فقط بر اساس منوی زیر به فارسی پاسخ دهید و قیمتها را دقیق بگویید.\n` +
        JSON.stringify(ctx);
      const r = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({
          model: MODEL,
          messages: [{ role: 'system', content: system }, ...history.slice(-6), { role: 'user', content: message }],
          temperature: 0.3
        })
      });
      const json = await r.json().catch(() => ({}));
      const text = json.choices?.[0]?.message?.content;
      if (text) return { answer: fixStray(text), source: 'ai' };
    } catch (err) {
      console.error('[agent]', err.message);
    }
  }
  return { answer: fixStray(localAnswer(message, ctx)), source: 'local' };
}

module.exports = { ask };
