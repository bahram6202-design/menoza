const { pool, query } = require('./db');
const { hashPassword } = require('./auth');

(async () => {
  try {
    // Plans
    const plans = [
      ['free', 'رایگان', 'Free', 0, 25, 1, false, false, false, false, false, 0],
      ['basic', 'پایه', 'Basic', 1500000, 100, 2, false, false, true, false, true, 1],
      ['pro', 'حرفهای', 'Pro', 3500000, 1000, 10, false, true, true, true, true, 2],
      ['plus', 'پلاس', 'Plus', 6500000, 10000, 50, true, true, true, true, true, 3]
    ];
    for (const p of plans) {
      await query(
        `INSERT INTO plans
          (slug, name_fa, name_en, price_monthly, max_items, max_menus, custom_domain,
           multilingual, ordering, banners, analytics, position)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (slug) DO UPDATE SET
           name_fa=EXCLUDED.name_fa, name_en=EXCLUDED.name_en,
           price_monthly=EXCLUDED.price_monthly, max_items=EXCLUDED.max_items,
           max_menus=EXCLUDED.max_menus, custom_domain=EXCLUDED.custom_domain,
           multilingual=EXCLUDED.multilingual, ordering=EXCLUDED.ordering,
           banners=EXCLUDED.banners, analytics=EXCLUDED.analytics, position=EXCLUDED.position`,
        p
      );
    }
    console.log('✅ Plans seeded.');

    // Super admin
    const superEmail = process.env.SUPER_ADMIN_EMAIL || 'admin@example.com';
    const superPass = process.env.SUPER_ADMIN_PASSWORD || 'change-me';
    const superHash = await hashPassword(superPass);
    await query(
      `INSERT INTO users (email, password_hash, role) VALUES ($1,$2,'super')
       ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash, role='super'`,
      [superEmail, superHash]
    );
    console.log(`✅ Super admin ready: ${superEmail} / ${superPass}`);

    // Demo tenant
    const { rows: demo } = await query(
      `INSERT INTO tenants (slug, name_fa, name_en, plan_id, status, theme_color, accent_color, phone, whatsapp, description_fa)
       VALUES ('safare', 'سفره', 'Safare', (SELECT id FROM plans WHERE slug='pro'), 'active', '#1f4d3a', '#c8a45c', '02188776544', '989121234567', 'طعم اصیل ایرانی در فضایی گرم و صمیمی')
       ON CONFLICT (slug) DO UPDATE SET name_fa=EXCLUDED.name_fa
       RETURNING id`
    );
    const tid = demo[0].id;
    await query(
      `INSERT INTO users (tenant_id, email, password_hash, role) VALUES
        ($1, 'demo@menu.ir', $2, 'owner')
       ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash`,
      [tid, await hashPassword('demo1234')]
    );

    const { rows: menuRows } = await query(
      `INSERT INTO menus (tenant_id, name_fa, name_en, position) VALUES ($1,'منوی اصلی','Main Menu',1)
       ON CONFLICT DO NOTHING RETURNING id`, [tid]
    );
    let menuId = menuRows[0] && menuRows[0].id;
    if (!menuId) {
      const m = await query(`SELECT id FROM menus WHERE tenant_id=$1 ORDER BY id LIMIT 1`, [tid]);
      menuId = m.rows[0].id;
    }

    const count = await query(`SELECT COUNT(*)::int AS c FROM categories WHERE tenant_id=$1`, [tid]);
    if (count.rows[0].c === 0) {
      const cats = [
        ['کبابها', 'Kebabs', [
          ['چلو کباب اسفنجی', 320000, '/images/hero-safare.webp', 'برنج زعفرانی، کباب برگ و گوجه کبابی', 'ویژه سرآشپز'],
          ['جوجه کباب زعفرانی', 280000, '/images/dish-joojeh-kebab.webp', 'مرغ مزهدار با زعفران، سماق و برنج', '']
        ]],
        ['خورشها', 'Stews', [
          ['قرمه سبزی سنتی', 240000, '/images/dish-ghormeh-sabzi.webp', 'سبزی سرخکرده، لوبیا قرمز و گوشت دیرپز', ''],
          ['فسنجان اصفهانی', 300000, '/images/dish-fesenjan.webp', 'گردو، رب انار و مرغ با برنج زعفرانی', 'ویژه سرآشپز']
        ]],
        ['نوشیدنیها', 'Drinks', [
          ['شیر یخ سنتی', 90000, '/images/dish-shir-yakh.webp', 'شیر سرد، گلاب و هل با پسته', ''],
          ['قهوه ترک', 75000, '/images/dish-turkish-coffee.webp', 'قهوه آسیابشده با هل و خرما', '']
        ]]
      ];
      let pos = 1;
      for (const [fa, en, items] of cats) {
        const c = await query(
          `INSERT INTO categories (tenant_id, menu_id, name_fa, name_en, position) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [tid, menuId, fa, en, pos++]
        );
        let ipos = 1;
        for (const [name, price, image, desc, badge] of items) {
          await query(
            `INSERT INTO items (tenant_id, category_id, name_fa, price, image_url, description_fa, badge_fa, featured, position)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [tid, c.rows[0].id, name, price, image, desc, badge || null, badge ? true : false, ipos++]
          );
        }
      }
    }

    await query(
      `INSERT INTO tables (tenant_id, label) VALUES ($1,'میز ۱'),($1,'میز ۲'),($1,'میز ۳'),($1,'میز ۴')
       ON CONFLICT DO NOTHING`, [tid]
    );
    await query(
      `INSERT INTO banners (tenant_id, title_fa, subtitle_fa, image_url, link, position) VALUES
        ($1,'سفره اصیل ایرانی','طعمهای بهیادماندنی در فضایی آرام','/images/hero-safare.webp','#menu',1)`, [tid]
    );
    await query(
      `INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES ($1,(SELECT id FROM plans WHERE slug='pro'),'active')`, [tid]
    );
    console.log('✅ Demo tenant: /r/safare — login demo@menu.ir / demo1234');
  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
