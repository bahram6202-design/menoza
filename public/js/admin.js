(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const modal = $('#modal'), backdrop = $('#modalBackdrop'), modalBody = $('#modalBody'), modalTitle = $('#modalTitle');
  let S = null;
  const money = (n) => Number(n || 0).toLocaleString('fa-IR') + ' تومان';
  const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');

  async function api(url, method = 'GET', body) {
    const opt = { method, credentials: 'same-origin', headers: {} };
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(url, opt);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'خطای سرور');
    return data;
  }
  async function refresh() { S = await api('/api/admin/bootstrap'); renderAll(); }

  function openModal(title, html) {
    modalTitle.textContent = title; modalBody.innerHTML = html;
    modal.classList.remove('hidden'); backdrop.classList.remove('hidden');
  }
  function closeModal() { modal.classList.add('hidden'); backdrop.classList.add('hidden'); }
  $('#closeModal').onclick = closeModal; backdrop.onclick = closeModal;

  // ---------- navigation ----------
  const titles = {
    overview:'نمای کلی', items:'منو و غذاها', tables:'میزها و QR', banners:'بنرها',
    orders:'سفارشها', settings:'تنظیمات', billing:'اشتراک و صورتحساب'
  };
  $('#sideNav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]'); if (!b) return;
    switchView(b.dataset.view);
  });
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => switchView(b.dataset.go));
  function switchView(v) {
    $$('#sideNav button').forEach(x => x.classList.toggle('active', x.dataset.view === v));
    $$('.view').forEach(x => x.classList.add('hidden'));
    $('#view-' + v).classList.remove('hidden');
    $('#viewTitle').textContent = titles[v] || v;
  }

  $('#logout').onclick = async () => { await api('/api/auth/logout','POST'); location.href = '/login'; };

  // ---------- render all ----------
  function renderAll() {
    const tn = S.tenant;
    $('#viewMenuLink').href = '/r/' + tn.slug;
    $('#printQrBtn').href = '/r/' + tn.slug + '/qr';
    $('#statViews').textContent = S.stats.views.toLocaleString('fa-IR');
    $('#statOrders').textContent = S.stats.orders.toLocaleString('fa-IR');
    $('#statRevenue').textContent = money(S.stats.revenue);
    $('#statItems').textContent = S.items.length.toLocaleString('fa-IR');
    $('#statCalls').textContent = (S.calls || []).length.toLocaleString('fa-IR');
    renderOverviewExtras();
    renderMenus(); renderCats(); renderItems(); renderTables();
    renderBanners(); renderOrders(); renderSettings(); renderBilling();
  }

  function renderOverviewExtras() {
    $('#callList').innerHTML = (S.calls || []).map(c => `
      <div class="item-row">
        <div><strong>${esc(c.table_label || 'بدون میز')}</strong>
          <small>${new Date(c.created_at).toLocaleString('fa-IR')}</small></div>
        <span class="chip">در انتظار</span>
      </div>`).join('') || '<small>فراخوانی ثبت نشده است.</small>';
    $('#topItemList').innerHTML = (S.topItems || []).map(i => `
      <div class="item-row">
        <div><strong>${esc(i.name_fa)}</strong><small>${i.orders_count} سفارش</small></div>
        <span class="chip">${i.qty} عدد</span>
      </div>`).join('') || '<small>هنوز سفارشی ثبت نشده است.</small>';
  }

  // ---------- menus / categories / items ----------
  function renderMenus() {
    $('#menuList').innerHTML = S.menus.map(m => `
      <span class="chip">${esc(m.name_fa)}
        <button data-del-menu="${m.id}" title="حذف">✕</button></span>`).join('') || '<small>منویی وجود ندارد.</small>';
    $$('[data-del-menu]').forEach(b => b.onclick = async () => {
      if (!confirm('حذف منو و تمام دستهها و غذاهای آن؟')) return;
      await api('/api/admin/menus/' + b.dataset.delMenu, 'DELETE'); await refresh();
    });
    $('#filterCat').innerHTML = '<option value="">همه دستهها</option>' +
      S.categories.map(c => `<option value="${c.id}">${esc(c.name_fa)}</option>`).join('');
  }

  function renderCats() {
    $('#catList').innerHTML = S.categories.map(c => `
      <span class="chip">${esc(c.name_fa)} <small>(${esc((S.menus.find(m=>m.id===c.menu_id)||{}).name_fa || '')})</small>
        <button data-edit-cat="${c.id}" title="ویرایش">✎</button>
        <button data-del-cat="${c.id}" title="حذف">✕</button></span>`).join('') || '<small>دستهای وجود ندارد.</small>';
    $$('[data-del-cat]').forEach(b => b.onclick = async () => {
      if (!confirm('حذف این دسته و غذاهای آن؟')) return;
      await api('/api/admin/categories/' + b.dataset.delCat, 'DELETE'); await refresh();
    });
    $$('[data-edit-cat]').forEach(b => b.onclick = () => {
      const c = S.categories.find(x => x.id == b.dataset.editCat);
      openModal('ویرایش دسته', `<div class="form-stack">
        <label>نام فارسی<input id="cfa" value="${esc(c.name_fa)}"></label>
        <label>نام انگلیسی<input id="cen" value="${esc(c.name_en)}"></label>
        <button class="btn btn-full" id="saveCat">ذخیره</button></div>`);
      $('#saveCat').onclick = async () => {
        try { await api('/api/admin/categories/' + c.id, 'PATCH', { name_fa:$('#cfa').value, name_en:$('#cen').value });
          closeModal(); await refresh(); } catch(e){ alert(e.message); }
      };
    });
  }

  function renderItems() {
    const filter = $('#filterCat').value;
    const list = S.items.filter(i => !filter || i.category_id == filter);
    $('#itemList').innerHTML = list.map(i => {
      const cat = S.categories.find(c => c.id === i.category_id);
      return `<div class="item-row">
        <div><strong>${esc(i.name_fa)}${i.featured ? ' ⭐' : ''}</strong>
          <small>${esc(cat ? cat.name_fa : '')} · ${money(i.price)} · ${i.available ? 'موجود' : 'ناموجود'}</small></div>
        <div class="actions">
          <button class="mini ${i.available ? 'on' : ''}" data-toggle="${i.id}">${i.available ? 'موجود' : 'ناموجود'}</button>
          <button class="mini" data-edit-item="${i.id}">ویرایش</button>
          <button class="mini danger" data-del-item="${i.id}">حذف</button>
        </div></div>`;
    }).join('') || '<small>غذایی یافت نشد.</small>';

    $$('[data-toggle]').forEach(b => b.onclick = async () => {
      const item = S.items.find(x => x.id == b.dataset.toggle);
      await api('/api/admin/items/' + item.id, 'PATCH', { available: !item.available }); await refresh();
    });
    $$('[data-del-item]').forEach(b => b.onclick = async () => {
      if (!confirm('حذف این غذا؟')) return;
      await api('/api/admin/items/' + b.dataset.delItem, 'DELETE'); await refresh();
    });
    $$('[data-edit-item]').forEach(b => b.onclick = () => editItem(S.items.find(x => x.id == b.dataset.editItem)));
  }

  function editItem(item) {
    const isNew = !item;
    item = item || { name_fa:'', name_en:'', description_fa:'', description_en:'', price:0,
      image_url:'', available:true, featured:false, allergens:[], badge_fa:'' };
    openModal(isNew ? 'غذای جدید' : 'ویرایش غذا', `<div class="form-stack">
      <div class="row">
        <label>دسته<select id="iCat">${S.categories.map(c=>`<option value="${c.id}" ${item.category_id==c.id?'selected':''}>${esc(c.name_fa)}</option>`).join('')}</select></label>
        <label>قیمت (تومان)<input id="iPrice" type="number" value="${item.price}"></label>
      </div>
      <div class="row">
        <label>نام فارسی<input id="iFa" value="${esc(item.name_fa)}"></label>
        <label>نام انگلیسی<input id="iEn" value="${esc(item.name_en)}"></label>
      </div>
      <label>توضیحات فارسی<input id="iDfa" value="${esc(item.description_fa)}"></label>
      <label>توضیحات انگلیسی<input id="iDen" value="${esc(item.description_en)}"></label>
      <label>لینک عکس<input id="iImg" value="${esc(item.image_url)}" placeholder="https://..."></label>
      <div class="row">
        <label>برچسب (مثلاً پرفروش)<input id="iBadge" value="${esc(item.badge_fa)}"></label>
        <label>حساسیتها (با کاما)<input id="iAllerg" value="${esc((item.allergens||[]).join(', '))}"></label>
      </div>
      <div class="row">
        <label style="display:flex;flex-direction:row;align-items:center;gap:8px"><input id="iAvail" type="checkbox" ${item.available?'checked':''}> موجود</label>
        <label style="display:flex;flex-direction:row;align-items:center;gap:8px"><input id="iFeat" type="checkbox" ${item.featured?'checked':''}> ویژه ⭐</label>
      </div>
      <button class="btn btn-full" id="saveItem">${isNew ? 'افزودن' : 'ذخیره'}</button>
      ${!isNew ? '<button class="btn btn-sm btn-ghost-dark" id="bulkPrice">تغییر دستهای قیمت داخل این دسته</button>' : ''}
    </div>`);

    $('#saveItem').onclick = async () => {
      const body = {
        category_id: Number($('#iCat').value), name_fa: $('#iFa').value, name_en: $('#iEn').value,
        description_fa: $('#iDfa').value, description_en: $('#iDen').value,
        price: Number($('#iPrice').value), image_url: $('#iImg').value,
        badge_fa: $('#iBadge').value,
        allergens: $('#iAllerg').value.split(',').map(s=>s.trim()).filter(Boolean),
        available: $('#iAvail').checked, featured: $('#iFeat').checked
      };
      try {
        if (isNew) await api('/api/admin/items','POST',body);
        else await api('/api/admin/items/' + item.id,'PATCH',body);
        closeModal(); await refresh();
      } catch(e) { alert(e.message); }
    };

    if (!isNew && $('#bulkPrice')) $('#bulkPrice').onclick = async () => {
      const percent = prompt('درصد تغییر قیمت (مثلاً ۱۰ یا -۱۰):');
      if (percent === null) return;
      try { await api('/api/admin/items/bulk-price','POST',{ category_id:item.category_id, percent:Number(percent) });
        closeModal(); await refresh(); } catch(e){ alert(e.message); }
    };
  }

  $('#addMenuBtn').onclick = () => {
    openModal('منوی جدید', `<div class="form-stack">
      <label>نام منو<input id="mFa" placeholder="مثلاً منوی کافه"></label>
      <label>نام انگلیسی<input id="mEn"></label>
      <button class="btn btn-full" id="saveMenu">افزودن</button></div>`);
    $('#saveMenu').onclick = async () => {
      try { await api('/api/admin/menus','POST',{ name_fa:$('#mFa').value, name_en:$('#mEn').value });
        closeModal(); await refresh(); } catch(e){ alert(e.message); }
    };
  };
  $('#addCatBtn').onclick = () => {
    if (!S.menus.length) return alert('اول یک منو بسازید.');
    openModal('دسته جدید', `<div class="form-stack">
      <label>منو<select id="cMenu">${S.menus.map(m=>`<option value="${m.id}">${esc(m.name_fa)}</option>`).join('')}</select></label>
      <label>نام دسته<input id="cFa"></label>
      <label>نام انگلیسی<input id="cEn"></label>
      <label>توضیحات<input id="cDesc"></label>
      <button class="btn btn-full" id="saveCat">افزودن</button></div>`);
    $('#saveCat').onclick = async () => {
      try { await api('/api/admin/categories','POST',{ menu_id:Number($('#cMenu').value), name_fa:$('#cFa').value,
        name_en:$('#cEn').value, description_fa:$('#cDesc').value });
        closeModal(); await refresh(); } catch(e){ alert(e.message); }
    };
  };
  $('#addItemBtn').onclick = () => { if (!S.categories.length) return alert('اول یک دسته بسازید.'); editItem(null); };
  $('#filterCat').onchange = renderItems;

  // ---------- tables ----------
  function renderTables() {
    $('#tableList').innerHTML = S.tables.map(t => `
      <div class="table-card">
        <img src="/api/public/qr/${t.token}.png" alt="QR">
        <img src="/api/public/barcode/table/${t.token}.png" alt="Barcode" style="width:100%;max-width:170px;height:44px;object-fit:contain;margin:4px auto 0">
        <strong>${esc(t.label)}</strong>
        <div class="row" style="justify-content:center;margin-top:6px">
          <button class="mini" data-rename-table="${t.id}">✎</button>
          <button class="mini danger" data-del-table="${t.id}">✕</button>
        </div>
      </div>`).join('') || '<small>میزی وجود ندارد.</small>';
    $$('[data-del-table]').forEach(b=>b.onclick = async () => {
      if (!confirm('حذف میز؟')) return;
      await api('/api/admin/tables/'+b.dataset.delTable,'DELETE'); await refresh();
    });
    $$('[data-rename-table]').forEach(b=>b.onclick = () => {
      const t = S.tables.find(x=>x.id==b.dataset.renameTable);
      const label = prompt('نام جدید میز:', t.label);
      if (!label) return;
      api('/api/admin/tables/'+t.id,'PATCH',{label}).then(refresh).catch(e=>alert(e.message));
    });
  }
  $('#addTableBtn').onclick = async () => {
    const label = $('#newTableLabel').value.trim();
    if (!label) return alert('نام میز را وارد کنید.');
    try { await api('/api/admin/tables','POST',{label}); $('#newTableLabel').value=''; await refresh(); }
    catch(e){ alert(e.message); }
  };

  // ---------- banners ----------
  function renderBanners() {
    $('#bannerList').innerHTML = S.banners.map(b => `
      <div class="item-row">
        <div><strong>${esc(b.title_fa)}</strong><small>${esc(b.subtitle_fa||'')} · ${b.active?'فعال':'غیرفعال'}</small></div>
        <div class="actions">
          <button class="mini" data-edit-banner="${b.id}">ویرایش</button>
          <button class="mini danger" data-del-banner="${b.id}">حذف</button>
        </div></div>`).join('') || '<small>بنری وجود ندارد. بنرها در بالای منو نمایش داده میشوند.</small>';
    $$('[data-del-banner]').forEach(x=>x.onclick = async () => {
      await api('/api/admin/banners/'+x.dataset.delBanner,'DELETE'); await refresh();
    });
    $$('[data-edit-banner]').forEach(x=>x.onclick = () => editBanner(S.banners.find(b=>b.id==x.dataset.editBanner)));
  }
  function editBanner(b) {
    const isNew = !b;
    b = b || { title_fa:'', title_en:'', subtitle_fa:'', link:'', image_url:'', active:true, position:1 };
    openModal(isNew?'بنر جدید':'ویرایش بنر', `<div class="form-stack">
      <label>عنوان<input id="bFa" value="${esc(b.title_fa)}"></label>
      <label>زیرعنوان<input id="bSub" value="${esc(b.subtitle_fa)}"></label>
      <label>لینک (اختیاری)<input id="bLink" value="${esc(b.link)}" placeholder="#menu یا https://..."></label>
      <label>عکس (اختیاری)<input id="bImg" value="${esc(b.image_url)}"></label>
      <label style="display:flex;flex-direction:row;align-items:center;gap:8px"><input id="bActive" type="checkbox" ${b.active?'checked':''}> فعال</label>
      <button class="btn btn-full" id="saveBanner">ذخیره</button></div>`);
    $('#saveBanner').onclick = async () => {
      const body = { title_fa:$('#bFa').value, subtitle_fa:$('#bSub').value, link:$('#bLink').value,
        image_url:$('#bImg').value, active:$('#bActive').checked, position:1 };
      try {
        if (isNew) await api('/api/admin/banners','POST',body);
        else await api('/api/admin/banners/'+b.id,'PATCH',body);
        closeModal(); await refresh();
      } catch(e){ alert(e.message); }
    };
  }
  $('#addBannerBtn').onclick = () => editBanner(null);

  // ---------- orders ----------
  function renderOrders() {
    $('#orderList').innerHTML = S.orders.map(o => {
      const lines = typeof o.items === 'string' ? JSON.parse(o.items) : o.items;
      const table = S.tables.find(t=>t.id===o.table_id);
      return `<div class="order">
        <div class="order-head"><strong>#${o.id} · ${money(o.total)}</strong>
          <span>${new Date(o.created_at).toLocaleString('fa-IR')} · ${esc(table?table.label:'بدون میز')} · ${esc(o.customer_phone||'')}</span></div>
        <ul>${lines.map(l=>`<li>${esc(l.name)} × ${l.qty} — ${money(l.price*l.qty)}</li>`).join('')}</ul>
        <div class="row"><span class="order-total">${money(o.total)}</span>
          <select class="mini" data-order-status="${o.id}">
            ${['new','preparing','ready','done','cancelled'].map(s=>`<option value="${s}" ${o.status===s?'selected':''}>${s}</option>`).join('')}
          </select><span class="status ${o.payment_status}">${o.payment_status === 'paid'?'پرداختشده':'پرداخت نشده'}</span></div>
        ${o.notes?`<small>یادداشت: ${esc(o.notes)}</small>`:''}
      </div>`;
    }).join('') || '<small>سفارشی ثبت نشده است.</small>';
    $$('[data-order-status]').forEach(s=>s.onchange = async () => {
      try { await api('/api/admin/orders/'+s.dataset.orderStatus,'PATCH',{status:s.value}); await refresh(); }
      catch(e){ alert(e.message); }
    });
  }

  // ---------- settings ----------
  function renderSettings() {
    const tn = S.tenant;
    const fields = [
      ['name_fa','نام رستوران'],['name_en','نام انگلیسی'],['description_fa','توضیحات'],
      ['address_fa','آدرس'],['phone','تلفن'],['whatsapp','واتساپ (شماره)'],['instagram','اینستاگرام'],
      ['theme_color','رنگ اصلی'],['accent_color','رنگ تاکید'],['logo_url','لینک لوگو'],['domain','دامنه اختصاصی'],
      ['theme','قالب منو'],['font','فونت منو']
    ];
    const themes = [['classic','کلاسیک'],['modern','مدرن'],['dark','تاریک'],['cafe','کافه'],['minimal','مینیمال']];
    const fonts = [['sans','پیشفرض'],['serif','کلاسیک (سریف)'],['rounded','گرد و نرم']];
    $('#settingsForm').innerHTML = fields.map(([k,label]) => {
      if (k === 'theme') return `<label>${label}<select data-setting="theme">
        ${themes.map(([v,n])=>`<option value="${v}" ${tn.theme===v?'selected':''}>${n}</option>`).join('')}</select></label>`;
      if (k === 'font') return `<label>${label}<select data-setting="font">
        ${fonts.map(([v,n])=>`<option value="${v}" ${tn.font===v?'selected':''}>${n}</option>`).join('')}</select></label>`;
      return `<label class="${['description_fa','logo_url','domain'].includes(k)?'full':''}">${label}
        <input data-setting="${k}" value="${esc(tn[k])}" ${['theme_color','accent_color'].includes(k)?'type="color"':''}
          ${k==='domain' && !tn.custom_domain ? 'disabled title="ارتقا به پلن پلاس"' : ''}></label>`;
    }).join('');
    $('#saveSettings').onclick = async () => {
      const body = {};
      $$('[data-setting]').forEach(i => { if (!i.disabled) body[i.dataset.setting] = i.value; });
      $('#settingsMsg').textContent = '';
      try { await api('/api/admin/settings','PATCH',body); $('#settingsMsg').textContent='ذخیره شد ✔️'; await refresh(); }
      catch(e){ $('#settingsMsg').textContent=e.message; $('#settingsMsg').classList.add('error'); }
    };
  }

  // ---------- billing ----------
  function renderBilling() {
    $('#currentPlan').textContent = S.tenant.plan_name || S.tenant.plan_slug;
    $('#planCards').innerHTML = S.plans.map(p => `
      <div class="plan-card ${p.slug===S.tenant.plan_slug?'current':''}" data-plan="${p.id}">
        <h4>${esc(p.name_fa)}</h4>
        <p>${money(p.price_monthly)} / ماه</p>
        <small>${p.max_items} آیتم · ${p.max_menus} منو</small>
      </div>`).join('');
    $$('[data-plan]').forEach(c => c.onclick = async () => {
      if (!confirm('انتخاب این پلن و ایجاد صورتحساب؟')) return;
      try {
        const inv = await api('/api/admin/subscribe','POST',{plan_id:Number(c.dataset.plan)});
        const pay = await api('/api/pay/start','POST',{invoice_id:inv.id});
        if (pay.url) return location.href = pay.url;
        await refresh(); switchView('billing');
        alert(pay.mock ? 'پرداخت آزمایشی تأیید شد. اشتراک فعال گردید.' : 'صورتحساب ایجاد شد.');
      } catch(e){ alert(e.message); }
    });
    $('#invoiceList').innerHTML = S.invoices.map(i => `
      <div class="item-row">
        <div><strong>#${i.id} · ${money(i.amount)}</strong><small>${new Date(i.issued_at).toLocaleString('fa-IR')}</small></div>
        <span class="status ${i.status}">${i.status}</span>
        ${i.status==='pending' ? `<button class="mini" data-pay="${i.id}">پرداخت (آزمایشی)</button>` : ''}
      </div>`).join('') || '<small>صورتحسابی وجود ندارد.</small>';
    $$('[data-pay]').forEach(b=>b.onclick = async () => {
      try { await api('/api/admin/invoices/'+b.dataset.pay+'/pay','POST',{}); await refresh(); }
      catch(e){ alert(e.message); }
    });
  }

  refresh().catch(e => { if (e.message === 'لطفاً وارد شوید.') location.href='/login'; else console.error(e); });
})();
