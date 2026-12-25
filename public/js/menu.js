(() => {
  const data = JSON.parse(document.getElementById('menuData').textContent);
  const { categories, items, menus, tenant, tableToken, heroImage } = data;
  const root = document.getElementById('menuRoot');
  const catRail = document.getElementById('catRail');
  const search = document.getElementById('searchInput');
  const empty = document.getElementById('emptyState');
  const cartBtn = document.getElementById('cartBtn');
  const drawer = document.getElementById('cartDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  const cartLines = document.getElementById('cartLines');
  const cartTotal = document.getElementById('cartTotal');
  const cartMsg = document.getElementById('cartMsg');
  const langBtn = document.getElementById('langToggle');

  let lang = 'fa';
  let activeMenu = menus.length ? menus[0].id : null;
  let cart = {};

  try { cart = JSON.parse(localStorage.getItem('menu_cart_' + tenant.id) || '{}'); } catch (e) { cart = {}; }

  const t = (fa, en) => (lang === 'en' && en ? en : fa);
  const pubHeaders = () => ({ 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug || '' });
  const money = (n) => Number(n || 0).toLocaleString('fa-IR') + ' تومان';

  function saveCart() {
    localStorage.setItem('menu_cart_' + tenant.id, JSON.stringify(cart));
    updateCart();
  }

  function itemById(id) { return items.find(i => i.id === Number(id)); }

  function cartEntries() {
    return Object.entries(cart).map(([id, qty]) => ({ item: itemById(id), qty })).filter(e => e.item && e.qty > 0);
  }

  function updateCart() {
    const entries = cartEntries();
    const count = entries.reduce((s, e) => s + e.qty, 0);
    const total = entries.reduce((s, e) => s + e.item.price * e.qty, 0);
    const badge = document.getElementById('cartCount');
    if (badge) badge.textContent = count;
    cartTotal.textContent = money(total);

    if (!entries.length) {
      cartLines.innerHTML = '<p style="color:var(--muted);font-size:13px">سبد خرید خالی است.</p>';
      return;
    }
    cartLines.innerHTML = entries.map(({ item, qty }) => `
      <div class="cart-line">
        <span>${t(item.name_fa, item.name_en)}</span>
        <div class="qty">
          <button data-dec="${item.id}">−</button><b>${qty}</b><button data-inc="${item.id}">+</button>
        </div>
        <strong>${money(item.price * qty)}</strong>
      </div>`).join('');

    cartLines.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => {
      cart[b.dataset.inc] = (cart[b.dataset.inc] || 0) + 1; saveCart();
    });
    cartLines.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => {
      cart[b.dataset.dec] = (cart[b.dataset.dec] || 0) - 1;
      if (cart[b.dataset.dec] <= 0) delete cart[b.dataset.dec];
      saveCart();
    });
  }

  function openDrawer() { drawer.classList.remove('hidden'); backdrop.classList.remove('hidden'); }
  function closeDrawer() { drawer.classList.add('hidden'); backdrop.classList.add('hidden'); }

  const thumb = (item) => item.image_url
    ? `<img src="${esc(item.image_url)}" alt="${esc(t(item.name_fa, item.name_en))}" loading="lazy" decoding="async" />`
    : `<span class="thumb-mark" aria-hidden="true">✦</span>`;

  function render() {
    const q = search.value.trim().toLowerCase();
    const cats = categories.filter(c => !activeMenu || c.menu_id === activeMenu);
    const visible = cats.map(cat => ({
      cat,
      catItems: items.filter(i =>
        i.category_id === cat.id &&
        (!q || (i.name_fa + ' ' + (i.name_en || '') + ' ' + (i.description_fa || '')).toLowerCase().includes(q))
      )
    })).filter(x => x.catItems.length);
    let html = '';
    let shown = 0;

    if (!q && visible.length > 1 && catRail) {
      catRail.innerHTML = visible.map(({ cat, catItems }, idx) => {
        const photo = catItems.find(i => i.image_url);
        return `<a class="cat-circle" href="#cat-${cat.id}" data-target="cat-${cat.id}">
          <span class="cat-circle-img">${photo ? thumb(photo) : '<span class="thumb-mark">✦</span>'}</span>
          <span class="cat-circle-label" data-fa="${esc(cat.name_fa)}" data-en="${esc(cat.name_en || cat.name_fa)}">${t(cat.name_fa, cat.name_en)}</span>
          <span class="cat-circle-num">${String(idx + 1).padStart(2, '0')}</span>
        </a>`;
      }).join('');
      catRail.classList.remove('hidden');
    } else if (catRail) {
      catRail.innerHTML = '';
      catRail.classList.add('hidden');
    }

    const faNum = n => String(n).toLocaleString('fa-IR').padStart(2, '۰');

    visible.forEach(({ cat, catItems }, idx) => {
      shown += catItems.length;
      // One editorial photo per course; avoid repeating the full-width hero shot.
      const lead = catItems.find(i => i.image_url && i.image_url !== heroImage) || catItems.find(i => i.image_url);
      const catDesc = cat.description_fa
        ? `<small data-fa="${esc(cat.description_fa)}" data-en="${esc(cat.description_en || cat.description_fa)}">${t(cat.description_fa, cat.description_en)}</small>`
        : `<small>${catItems.length} گزینه</small>`;

      html += `<section class="cat-section" id="cat-${cat.id}">
        <div class="course-head">
          <div>
            <span class="course-num">${faNum(idx + 1)}</span>
            <h2 data-fa="${esc(cat.name_fa)}" data-en="${esc(cat.name_en || cat.name_fa)}">${t(cat.name_fa, cat.name_en)}</h2>
            ${catDesc}
          </div>
          <span class="course-rule" aria-hidden="true"></span>
        </div>`;

      if (lead && !q) {
        html += `<figure class="course-photo">
          ${thumb(lead)}
          <figcaption><span>✦</span> <span data-fa="${esc(cat.name_fa)}" data-en="${esc(cat.name_en || cat.name_fa)}">${t(cat.name_fa, cat.name_en)}</span></figcaption>
        </figure>`;
      }

      html += '<div class="dish-list">';
      catItems.forEach(i => {
        const allergens = Array.isArray(i.allergens) ? i.allergens : [];
        html += `<article class="dish-row ${i.available ? '' : 'out'} ${i.featured ? 'featured' : ''}">
          <div class="dish-thumb ${i.featured ? 'large' : ''}">${thumb(i)}</div>
          <div class="dish-info">
            <div class="dish-line">
              <h3 data-fa="${esc(i.name_fa)}" data-en="${esc(i.name_en || i.name_fa)}">${t(i.name_fa, i.name_en)}${i.featured ? ' <span class="star" aria-label="ویژه">✦</span>' : ''}</h3>
              <span class="dots" aria-hidden="true"></span>
              <span class="price">${money(i.price)}</span>
            </div>
            ${i.description_fa ? `<p data-fa="${esc(i.description_fa)}" data-en="${esc(i.description_en || i.description_fa)}">${t(i.description_fa, i.description_en)}</p>` : ''}
            <div class="tags">
              ${i.badge_fa ? `<span class="tag" data-fa="${esc(i.badge_fa)}" data-en="${esc(i.badge_fa)}">${i.badge_fa}</span>` : ''}
              ${allergens.map(a => `<span class="tag bad">${esc(a)}</span>`).join('')}
              ${!i.available ? `<span class="tag bad" data-fa="ناموجود" data-en="Sold out">${lang === 'en' ? 'Sold out' : 'ناموجود'}</span>` : ''}
            </div>
          </div>
          <div class="dish-action">
            <button class="add-btn" data-add="${i.id}" aria-label="افزودن ${esc(t(i.name_fa, i.name_en))}" ${!i.available || !tenant.can_order ? 'disabled' : ''}>+</button>
          </div>
        </article>`;
      });
      html += '</div></section>';
    });

    root.innerHTML = html;
    empty.classList.toggle('hidden', shown > 0);
    root.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      const id = b.dataset.add;
      cart[id] = (cart[id] || 0) + 1;
      saveCart();
      b.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 220 });
    });
  }

  function esc(s) { return String(s || '').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

  function applyLang() {
    document.documentElement.lang = lang === 'fa' ? 'fa' : 'en';
    document.documentElement.dir = 'rtl';
    document.querySelectorAll('[data-fa][data-en]').forEach(el => {
      el.textContent = lang === 'fa' ? el.dataset.fa : el.dataset.en;
    });
    if (langBtn) langBtn.textContent = lang === 'fa' ? 'EN' : 'FA';
  }

  function orderPayload(method) {
    return {
      items: cartEntries().map(e => ({ id: e.item.id, qty: e.qty })),
      table_token: tableToken,
      customer_name: document.getElementById('customerName').value.trim(),
      customer_phone: document.getElementById('customerPhone').value.trim(),
      notes: document.getElementById('orderNotes').value.trim(),
      payment_method: method || 'whatsapp'
    };
  }

  function whatsappText(res) {
    const lines = cartEntries().map(e => `• ${t(e.item.name_fa, e.item.name_en)} × ${e.qty} — ${money(e.item.price * e.qty)}`);
    const msg = [
      `سفارش ${tenant.name_fa}`,
      tableToken ? '📍 میز: ' + (document.querySelector('.table-chip')?.textContent || '').trim() : '',
      ...lines,
      `جمع: ${money(cartEntries().reduce((s,e)=>s+e.item.price*e.qty,0))}`,
      `نام: ${document.getElementById('customerName').value || '-'}`,
      `تماس: ${document.getElementById('customerPhone').value || '-'}`,
      `کد سفارش: #${res.order_id}`
    ].filter(Boolean).join('\n');
    return encodeURIComponent(msg);
  }

  async function submitOrder(method) {
    cartMsg.textContent = '';
    if (!cartEntries().length) { cartMsg.textContent = 'سبد خرید خالی است.'; cartMsg.classList.add('error'); return; }
    try {
      const payload = orderPayload(method);
      const r = await fetch('/api/public/order', {
        method: 'POST', headers: pubHeaders(), body: JSON.stringify(payload)
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(res.error || 'خطا در ثبت سفارش');
      cart = {}; saveCart();
      cartMsg.classList.remove('error');
      cartMsg.innerHTML = `سفارش شماره ${res.order_id} ثبت شد. ✔️` +
        (res.track_token
          ? ` <a href="/r/${encodeURIComponent(tenant.slug)}?track=${encodeURIComponent(res.track_token)}" style="text-decoration:underline">پیگیری سفارش</a>` +
            ` <img src="/api/public/barcode/order/${encodeURIComponent(res.track_token)}.png" alt="بارکد سفارش" style="display:block;width:190px;height:48px;object-fit:contain;margin:8px auto 0">`
          : '');
      if (res.payment_url) { location.href = res.payment_url; return; }
      if (res.mock) { cartMsg.textContent += ' پرداخت آزمایشی تأیید شد.'; }
      if (method !== 'gateway' && tenant.whatsapp) {
        setTimeout(() => window.open(`https://wa.me/${tenant.whatsapp}?text=${whatsappText(res)}`, '_blank'), 300);
      }
    } catch (err) { cartMsg.textContent = err.message; cartMsg.classList.add('error'); }
  }

  if (cartBtn) cartBtn.onclick = openDrawer;
  document.getElementById('closeCart').onclick = closeDrawer;
  backdrop.onclick = closeDrawer;
  // AI agent
  const agentFab = document.getElementById('agentFab');
  const agentPanel = document.getElementById('agentPanel');
  const agentChat = document.getElementById('agentChat');
  const agentInput = document.getElementById('agentInput');
  if (agentFab) {
    agentFab.onclick = () => agentPanel.classList.toggle('hidden');
    document.getElementById('agentClose').onclick = () => agentPanel.classList.add('hidden');
    async function sendAgent() {
      const text = agentInput.value.trim();
      if (!text) return;
      agentInput.value = '';
      agentChat.insertAdjacentHTML('beforeend', `<div class="bubble me">${esc(text)}</div>`);
      agentChat.insertAdjacentHTML('beforeend', '<div class="bubble bot">...</div>');
      agentChat.scrollTop = agentChat.scrollHeight;
      try {
        const r = await fetch('/api/public/agent', {
          method: 'POST', headers: pubHeaders(), body: JSON.stringify({ message: text })
        });
        const d = await r.json().catch(() => ({}));
        agentChat.lastElementChild.textContent = d.ok ? d.answer : (d.error || 'خطا');
      } catch (e) { agentChat.lastElementChild.textContent = 'خطای ارتباط'; }
      agentChat.scrollTop = agentChat.scrollHeight;
    }
    document.getElementById('agentSend').onclick = sendAgent;
    agentInput.addEventListener('keydown', e => { if (e.key === 'Enter') sendAgent(); });
  }

  const callBtn = document.getElementById('callWaiter');
  if (callBtn) callBtn.onclick = async () => {
    try {
      const r = await fetch('/api/public/call', {
        method: 'POST', headers: pubHeaders(),
        body: JSON.stringify({ table_token: tableToken })
      });
      const d = await r.json().catch(() => ({}));
      cartMsg.classList.remove('error');
      cartMsg.textContent = r.ok ? 'سالن دار فراخوانده شد. ✔️' : (d.error || 'خطا');
      if (!r.ok) cartMsg.classList.add('error');
    } catch (e) { cartMsg.textContent = 'خطای ارتباط'; cartMsg.classList.add('error'); }
  };

  document.getElementById('submitOrder').onclick = () => submitOrder('whatsapp');
  document.getElementById('whatsappOrder').onclick = () => submitOrder('whatsapp');
  document.getElementById('gatewayOrder').onclick = () => submitOrder('gateway');
  search.addEventListener('input', render);

  document.querySelectorAll('.menu-switcher button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.menu-switcher button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    activeMenu = Number(b.dataset.menu);
    render();
  });

  if (langBtn) langBtn.onclick = () => { lang = lang === 'fa' ? 'en' : 'fa'; applyLang(); render(); };

  const track = new URLSearchParams(location.search).get('track');
  if (track) {
    fetch('/api/public/order/' + encodeURIComponent(track), { headers: { 'X-Tenant-Slug': tenant.slug || '' } })
      .then(r => r.json())
      .then(d => {
        if (!d.id) return;
        const statusMap = { new:'جدید', preparing:'در حال آمادهسازی', ready:'آماده', done:'تحویلشده', cancelled:'لغوشده' };
        const box = document.createElement('div');
        box.className = 'card track-card';
        box.style.cssText = 'margin:16px 0;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--card,#fff)';
        box.innerHTML = `<strong>پیگیری سفارش #${d.id}</strong> · وضعیت: <b>${statusMap[d.status] || esc(d.status)}</b>` +
          ` · پرداخت: ${d.payment_status === 'paid' ? 'پرداختشده' : 'پرداخت نشده'}` +
          ` · جمع: ${money(d.total)}<br><img src="/api/public/barcode/order/${encodeURIComponent(track)}.png" alt="بارکد سفارش" style="width:190px;height:48px;object-fit:contain;margin-top:8px">`;
        root.prepend(box);
      }).catch(() => {});
  }

  function initRailSpy() {
    if (!catRail || !('IntersectionObserver' in window)) return;
    const links = new Map(Array.from(catRail.querySelectorAll('.cat-circle')).map(a => [a.dataset.target, a]));
    const obs = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        links.forEach(a => a.classList.remove('active'));
        const a = links.get(e.target.id);
        if (a) a.classList.add('active');
      });
    }, { rootMargin: '-25% 0px -65% 0px', threshold: 0 });
    root.querySelectorAll('.cat-section').forEach(s => obs.observe(s));
  }

  render();
  initRailSpy();
  updateCart();
  applyLang();
})();
