(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const modal = $('#modal'), backdrop = $('#modalBackdrop'), modalBody = $('#modalBody'), modalTitle = $('#modalTitle');
  const money = n => Number(n||0).toLocaleString('fa-IR') + ' تومان';
  const esc = s => String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  let S = null;

  async function api(url, method='GET', body) {
    const opt = { method, credentials:'same-origin', headers:{} };
    if (body) { opt.headers['Content-Type']='application/json'; opt.body=JSON.stringify(body); }
    const r = await fetch(url,opt);
    const data = await r.json().catch(()=>({}));
    if (!r.ok) throw new Error(data.error || 'خطا');
    return data;
  }
  async function refresh(){ S = await api('/api/super/bootstrap'); render(); }

  function openModal(title, html){ modalTitle.textContent=title; modalBody.innerHTML=html; modal.classList.remove('hidden'); backdrop.classList.remove('hidden'); }
  function closeModal(){ modal.classList.add('hidden'); backdrop.classList.add('hidden'); }
  $('#closeModal').onclick=closeModal; backdrop.onclick=closeModal;
  $('#logout').onclick = async () => { await api('/api/auth/logout','POST'); location.href='/login'; };

  $$('.sidebar nav button').forEach(b=>b.onclick=()=>{
    $$('.sidebar nav button').forEach(x=>x.classList.toggle('active',x===b));
    $$('.view').forEach(v=>v.classList.add('hidden'));
    $('#view-'+b.dataset.view).classList.remove('hidden');
    $('#viewTitle').textContent=b.textContent.trim();
  });

  function render(){
    $('#superTenants').textContent=S.tenants.length.toLocaleString('fa-IR');
    $('#superOrders').textContent=S.stats.orders.toLocaleString('fa-IR');
    $('#superRevenue').textContent=money(S.stats.revenue);
    $('#superViews').textContent=S.stats.views.toLocaleString('fa-IR');

    $('#tenantTable').innerHTML = `<table class="data"><thead><tr>
      <th>رستوران</th><th>آدرس</th><th>پلن</th><th>وضعیت</th><th>غذاها</th><th>تغییر</th></tr></thead><tbody>
      ${S.tenants.map(t=>`<tr>
        <td><strong>${esc(t.name_fa)}</strong></td>
        <td dir="ltr" style="font-size:11px">/r/${esc(t.slug)}</td>
        <td>${esc(t.plan_name||'-')}</td>
        <td><span class="status ${t.status}">${t.status}</span></td>
        <td>${t.item_count}</td>
        <td><button class="mini" data-tenant="${t.id}">ویرایش</button></td>
      </tr>`).join('')}</tbody></table>`;
    $$('[data-tenant]').forEach(b=>b.onclick=()=>{
      const t=S.tenants.find(x=>x.id==b.dataset.tenant);
      openModal('ویرایش '+t.name_fa, `<div class="form-stack">
        <label>وضعیت<select id="tStatus">
          ${['trial','active','suspended','ended'].map(s=>`<option value="${s}" ${t.status===s?'selected':''}>${s}</option>`).join('')}
        </select></label>
        <label>پلن<select id="tPlan">
          ${S.plans.map(p=>`<option value="${p.id}" ${t.plan_id===p.id?'selected':''}>${esc(p.name_fa)}</option>`).join('')}
        </select></label>
        <button class="btn btn-full" id="saveTenant">ذخیره</button></div>`);
      $('#saveTenant').onclick=async()=>{
        try{ await api('/api/super/tenants/'+t.id,'PATCH',{status:$('#tStatus').value,plan_id:Number($('#tPlan').value)});
          closeModal(); await refresh(); }catch(e){alert(e.message);}
      };
    });

    $('#planTable').innerHTML = `<table class="data"><thead><tr>
      <th>پلن</th><th>قیمت</th><th>آیتم</th><th>منو</th><th>امکانات</th><th></th></tr></thead><tbody>
      ${S.plans.map(p=>`<tr>
        <td><strong>${esc(p.name_fa)}</strong><br><small dir="ltr">${esc(p.slug)}</small></td>
        <td>${money(p.price_monthly)}</td><td>${p.max_items}</td><td>${p.max_menus}</td>
        <td style="font-size:11px">${[p.ordering&&'سفارش',p.banners&&'بنر',p.custom_domain&&'دامنه',p.multilingual&&'چندزبانه',p.analytics&&'آمار'].filter(Boolean).join(' · ')}</td>
        <td><button class="mini" data-plan="${p.id}">ویرایش</button></td>
      </tr>`).join('')}</tbody></table>`;
    $$('[data-plan]').forEach(b=>b.onclick=()=>{
      const p=S.plans.find(x=>x.id==b.dataset.plan);
      openModal('ویرایش پلن', `<div class="form-stack">
        <label>نام فارسی<input id="pFa" value="${esc(p.name_fa)}"></label>
        <label>قیمت ماهانه<input id="pPrice" type="number" value="${p.price_monthly}"></label>
        <div class="row"><label>حد آیتم<input id="pItems" type="number" value="${p.max_items}"></label>
        <label>حد منو<input id="pMenus" type="number" value="${p.max_menus}"></label></div>
        <label style="display:flex;flex-direction:row;gap:8px;align-items:center"><input id="pActive" type="checkbox" ${p.active?'checked':''}> فعال</label>
        <button class="btn btn-full" id="savePlan">ذخیره</button></div>`);
      $('#savePlan').onclick=async()=>{
        try{ await api('/api/super/plans/'+p.id,'PATCH',{name_fa:$('#pFa').value,price_monthly:Number($('#pPrice').value),
          max_items:Number($('#pItems').value),max_menus:Number($('#pMenus').value),active:$('#pActive').checked});
          closeModal(); await refresh(); }catch(e){alert(e.message);}
      };
    });

    $('#invoiceTable').innerHTML = `<table class="data"><thead><tr>
      <th>#</th><th>رستوران</th><th>مبلغ</th><th> وضعیت</th><th>تاریخ</th></tr></thead><tbody>
      ${S.invoices.map(i=>`<tr><td>${i.id}</td><td>${esc(i.tenant_name)}</td><td>${money(i.amount)}</td>
        <td><span class="status ${i.status}">${i.status}</span></td>
        <td>${new Date(i.issued_at).toLocaleString('fa-IR')}</td></tr>`).join('')}</tbody></table>`;

    $('#addPlanBtn').onclick=()=>{
      openModal('پلن جدید', `<div class="form-stack">
        <label>slug<input id="nSlug" dir="ltr" placeholder="starter"></label>
        <label>نام فارسی<input id="nFa"></label>
        <label>قیمت<input id="nPrice" type="number" value="0"></label>
        <button class="btn btn-full" id="saveNewPlan">افزودن</button></div>`);
      $('#saveNewPlan').onclick=async()=>{
        try{ await api('/api/super/plans','POST',{slug:$('#nSlug').value,name_fa:$('#nFa').value,price_monthly:Number($('#nPrice').value)});
          closeModal(); await refresh(); }catch(e){alert(e.message);}
      };
    };
  }

  refresh().catch(e=>{ if(e.message==='لطفاً وارد شوید.') location.href='/login'; else console.error(e); });
})();
