const headers = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'access-control-allow-headers': 'Content-Type,Authorization'
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers });

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const money = n => Math.round(Number(n) || 0);

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function unb64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function price(p, rate) {
  const raw = Number(p.weight || 0) * rate;
  const labor = raw * Number(p.labor_percent || 0) / 100;
  const profit = (raw + labor) * Number(p.profit_percent || 0) / 100;
  const tax = (labor + profit) * Number(p.tax_percent || 0) / 100;
  return money(raw + labor + profit + tax);
}

async function admin(req, env) {
  const h = req.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const pass = env.ADMIN_PASSWORD || '';

  if (!pass || !token) return false;

  const a = new TextEncoder().encode(token);
  const b = new TextEncoder().encode(pass);

  if (a.length !== b.length) return false;

  let x = 0;
  for (let i = 0; i < a.length; i++) {
    x |= a[i] ^ b[i];
  }

  return x === 0;
}

async function rateData(env) {
  try {
    const r = await env.DB
      .prepare("SELECT value FROM settings WHERE key='gold18_rate'")
      .first();

    return {
      rate: r ? Number(r.value) : 0,
      source: 'manual',
      verified: false,
      updatedAt: now()
    };
  } catch {
    return {
      rate: 0,
      source: 'not_configured',
      verified: false,
      updatedAt: now()
    };
  }
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const p = u.pathname;

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (p === '/api/health') {
      return json({ ok: true, service: 'DELSA GOLD' });
    }

    if (p === '/api/rate' && req.method === 'GET') {
      return json(await rateData(env));
    }

    if (p === '/api/products' && req.method === 'GET') {
      try {
        const { results = [] } = await env.DB.prepare(`
          SELECT p.*,
          EXISTS(
            SELECT 1 FROM product_images i
            WHERE i.product_id = p.id
          ) AS has_image
          FROM products p
          WHERE p.active = 1
          ORDER BY p.created_at DESC
        `).all();

        const r = await rateData(env);

        return json({
          products: results.map(x => ({
            ...x,
            price: r.rate ? price(x, r.rate) : 0,
            image_url: x.has_image ? `/images/${x.id}` : null
          })),
          rate: r
        });

      } catch {
        return json({ error: 'پایگاه داده در دسترس نیست.' }, 503);
      }
    }

    if (p.startsWith('/images/') && req.method === 'GET') {
      const pid = decodeURIComponent(p.slice(8));

      try {
        const row = await env.DB
          .prepare('SELECT mime_type,image_data FROM product_images WHERE product_id=?')
          .bind(pid)
          .first();

        if (!row) {
          return new Response('Not found', { status: 404 });
        }

        return new Response(unb64(row.image_data), {
          headers: {
            'content-type': row.mime_type,
            'cache-control': 'public, max-age=3600'
          }
        });

      } catch {
        return new Response('Image unavailable', { status: 503 });
      }
    }

    if (p === '/api/orders' && req.method === 'POST') {
      try {
        const b = await req.json();

        if (
          !b.customer_name?.trim() ||
          !b.phone?.trim() ||
          !Array.isArray(b.items) ||
          !b.items.length
        ) {
          return json({
            error: 'نام، تلفن و سبد خرید الزامی است.'
          }, 400);
        }

        const { results = [] } = await env.DB
          .prepare('SELECT * FROM products WHERE active=1')
          .all();

        const map = new Map(results.map(x => [x.id, x]));
        const r = await rateData(env);

        if (!r.rate) {
          return json({
            error: 'نرخ طلا هنوز تنظیم نشده؛ ثبت سفارش تا تعیین نرخ معتبر غیرفعال است.'
          }, 503);
        }

        let total = 0;
        const items = [];

        for (const it of b.items) {
          const x = map.get(it.id);
          if (!x) continue;

          const qty = Math.max(1, Math.min(10, Number(it.qty) || 1));
          const unit = price(x, r.rate);

          total += unit * qty;

          items.push({
            id: x.id,
            name: x.name,
            qty,
            unit_price: unit,
            weight: x.weight
          });
        }

        if (!items.length) {
          return json({ error: 'محصول معتبری در سفارش نیست.' }, 400);
        }

        const oid = uid();

        await env.DB.prepare(`
          INSERT INTO orders
          (id,customer_name,phone,address,note,items_json,total_price,status,created_at)
          VALUES (?,?,?,?,?,?,?,?,?)
        `).bind(
          oid,
          b.customer_name.trim(),
          b.phone.trim(),
          b.address || '',
          b.note || '',
          JSON.stringify(items),
          total,
          'جدید',
          now()
        ).run();

        return json({
          ok: true,
          order_id: oid,
          total_price: total
        });

      } catch {
        return json({ error: 'ثبت سفارش انجام نشد.' }, 503);
      }
    }

    if (p.startsWith('/api/admin/')) {
      if (!(await admin(req, env))) {
        return json({ error: 'رمز مدیریت نادرست است.' }, 401);
      }

      if (p === '/api/admin/login' && req.method === 'POST') {
        return json({ ok: true });
      }

      if (p === '/api/admin/products' && req.method === 'GET') {
        const { results = [] } = await env.DB
          .prepare('SELECT * FROM products ORDER BY created_at DESC')
          .all();

        return json({ products: results });
      }

      if (p === '/api/admin/products' && req.method === 'POST') {
        const b = await req.json();

        if (!b.name?.trim() || !(Number(b.weight) > 0)) {
          return json({
            error: 'نام و وزن معتبر وارد کن.'
          }, 400);
        }

        const id = uid();

        await env.DB.prepare(`
          INSERT INTO products
          (id,name,category,weight,labor_percent,profit_percent,tax_percent,image_key,description,active,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,1,?)
        `).bind(
          id,
          b.name.trim(),
          b.category || 'انگشتر',
          Number(b.weight),
          Number(b.labor_percent) || 0,
          Number(b.profit_percent) || 0,
          Number(b.tax_percent) || 0,
          null,
          b.description || '',
          now()
        ).run();

        return json({ ok: true, id });
      }

      if (p === '/api/admin/upload' && req.method === 'POST') {
        const f = await req.formData();
        const file = f.get('file');
        const pid = f.get('product_id');

        if (!file || !pid) {
          return json({ error: 'عکس یا شناسه محصول ارسال نشده.' }, 400);
        }

        const allowed = [
          'image/jpeg',
          'image/png',
          'image/webp'
        ];

        if (!allowed.includes(file.type)) {
          return json({
            error: 'فرمت عکس باید JPG، PNG یا WEBP باشد.'
          }, 400);
        }

        if (file.size > 1200 * 1024) {
          return json({
            error: 'حجم عکس باید کمتر از ۱٫۲ مگابایت باشد.'
          }, 400);
        }

        const exists = await env.DB
          .prepare('SELECT id FROM products WHERE id=?')
          .bind(pid)
          .first();

        if (!exists) {
          return json({ error: 'محصول پیدا نشد.' }, 404);
        }

        const data = b64(new Uint8Array(await file.arrayBuffer()));

        await env.DB.prepare(`
          INSERT INTO product_images
          (product_id,mime_type,image_data,created_at)
          VALUES (?,?,?,?)
          ON CONFLICT(product_id)
          DO UPDATE SET
          mime_type=excluded.mime_type,
          image_data=excluded.image_data,
          created_at=excluded.created_at
        `).bind(
          pid,
          file.type,
          data,
          now()
        ).run();

        return json({ ok: true });
      }

      if (
        p.startsWith('/api/admin/products/') &&
        req.method === 'PUT'
      ) {
        const id = decodeURIComponent(p.split('/').pop());
        const b = await req.json();

        await env.DB.prepare(`
          UPDATE products
          SET name=?,category=?,weight=?,labor_percent=?,
          profit_percent=?,tax_percent=?,description=?
          WHERE id=?
        `).bind(
          b.name,
          b.category,
          Number(b.weight),
          Number(b.labor_percent) || 0,
          Number(b.profit_percent) || 0,
          Number(b.tax_percent) || 0,
          b.description || '',
          id
        ).run();

        return json({ ok: true });
      }

      if (
        p.startsWith('/api/admin/products/') &&
        req.method === 'DELETE'
      ) {
        const id = decodeURIComponent(p.split('/').pop());

        await env.DB.prepare(
          'UPDATE products SET active=0 WHERE id=?'
        ).bind(id).run();

        return json({ ok: true });
      }

      if (p === '/api/admin/orders' && req.method === 'GET') {
        const { results = [] } = await env.DB
          .prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200')
          .all();

        return json({
          orders: results.map(o => ({
            ...o,
            items: JSON.parse(o.items_json)
          }))
        });
      }

      if (
        p.startsWith('/api/admin/orders/') &&
        req.method === 'PUT'
      ) {
        const id = decodeURIComponent(p.split('/').pop());
        const b = await req.json();

        await env.DB.prepare(
          'UPDATE orders SET status=? WHERE id=?'
        ).bind(b.status || 'درحال پیگیری', id).run();

        return json({ ok: true });
      }
    }

    return env.ASSETS.fetch(req);
  }
};
