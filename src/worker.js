const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "Content-Type,Authorization"
  }
});

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const money = n => Math.round(Number(n) || 0);

async function isAdmin(req, env) {
  const h = req.headers.get("Authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";

  if (!env.ADMIN_PASSWORD || !token) return false;

  const a = new TextEncoder().encode(token);
  const b = new TextEncoder().encode(env.ADMIN_PASSWORD);

  if (a.length !== b.length) return false;

  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i];

  return x === 0;
}

async function priceData(env) {
  let row = null;

  try {
    row = await env.DB.prepare(
      "SELECT value FROM settings WHERE key='gold18_rate'"
    ).first();
  } catch {}

  return {
    rate: row ? Number(row.value) : 0,
    source: "manual_fallback",
    verified: false,
    updatedAt: now()
  };
}

function calc(p, rate) {
  const raw = Number(p.weight || 0) * rate;
  const labor = raw * Number(p.labor_percent || 0) / 100;
  const profit = (raw + labor) * Number(p.profit_percent || 0) / 100;
  const tax = (labor + profit) * Number(p.tax_percent || 0) / 100;

  return money(raw + labor + profit + tax);
}

export default {
  async fetch(req, env) {

    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
          "access-control-allow-headers": "Content-Type,Authorization"
        }
      });
    }

    const u = new URL(req.url);
    const path = u.pathname;

    if (path === "/api/health") {
      return json({ ok: true, service: "DELSA GOLD" });
    }

    if (path === "/api/rate" && req.method === "GET") {
      return json(await priceData(env));
    }

    if (path === "/api/products" && req.method === "GET") {
      try {
        const { results } = await env.DB.prepare(
          "SELECT * FROM products WHERE active=1 ORDER BY created_at DESC"
        ).all();

        const r = await priceData(env);

        return json({
          products: results.map(p => ({
            ...p,
            price: calc(p, r.rate),
            image_url: p.image_key
              ? `/images/${encodeURIComponent(p.image_key)}`
              : null
          })),
          rate: r
        });

      } catch (e) {
        return json({ error: "پایگاه داده هنوز راه‌اندازی نشده است." }, 503);
      }
    }

    if (path === "/api/orders" && req.method === "POST") {
      try {
        const b = await req.json();

        if (!b.customer_name || !b.phone ||
            !Array.isArray(b.items) || !b.items.length) {
          return json({
            error: "نام، تلفن و سبد خرید الزامی است."
          }, 400);
        }

        const rate = await priceData(env);

        const { results } = await env.DB.prepare(
          "SELECT * FROM products WHERE active=1"
        ).all();

        const map = new Map(results.map(p => [p.id, p]));

        let total = 0;
        let items = [];

        for (const it of b.items) {
          const p = map.get(it.id);
          if (!p) continue;

          const q = Math.max(1, Math.min(20, Number(it.qty) || 1));
          const price = calc(p, rate.rate);

          total += price * q;

          items.push({
            id: p.id,
            name: p.name,
            qty: q,
            unit_price: price,
            weight: p.weight
          });
        }

        if (!items.length) {
          return json({ error: "محصول معتبری در سفارش نیست." }, 400);
        }

        const oid = id();

        await env.DB.prepare(
          "INSERT INTO orders (id,customer_name,phone,address,note,items_json,total_price,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)"
        ).bind(
          oid,
          b.customer_name,
          b.phone,
          b.address || "",
          b.note || "",
          JSON.stringify(items),
          total,
          "جدید",
          now()
        ).run();

        return json({
          ok: true,
          order_id: oid,
          total_price: total,
          message: "سفارش ثبت شد؛ پرداخت در سایت انجام نمی‌شود."
        });

      } catch (e) {
        return json({
          error: "ثبت سفارش انجام نشد. تنظیمات پایگاه داده را بررسی کنید."
        }, 503);
      }
    }

    if (path.startsWith("/images/") && req.method === "GET") {
      try {
        const key = decodeURIComponent(path.slice(8));
        const obj = await env.IMAGES.get(key);

        if (!obj) {
          return new Response("Not found", { status: 404 });
        }

        return new Response(obj.body, {
          headers: {
            "content-type": obj.httpMetadata?.contentType || "image/jpeg",
            "cache-control": "public, max-age=86400"
          }
        });

      } catch (e) {
        return new Response("Image storage unavailable", { status: 503 });
      }
    }

    if (path.startsWith("/api/admin/")) {

      if (!(await isAdmin(req, env))) {
        return json({ error: "رمز مدیریت نادرست است." }, 401);
      }

      if (path === "/api/admin/login" && req.method === "POST") {
        return json({ ok: true });
      }

      if (path === "/api/admin/products" && req.method === "POST") {
        try {
          const p = await req.json();

          if (!p.name || !(Number(p.weight) > 0)) {
            return json({
              error: "نام و وزن معتبر لازم است."
            }, 400);
          }

          const pid = id();

          await env.DB.prepare(
            "INSERT INTO products (id,name,category,weight,labor_percent,profit_percent,tax_percent,image_key,description,active,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)"
          ).bind(
            pid,
            p.name,
            p.category || "انگشتر",
            Number(p.weight),
            Number(p.labor_percent) || 0,
            Number(p.profit_percent) || 0,
            Number(p.tax_percent) || 0,
            p.image_key || null,
            p.description || "",
            now()
          ).run();

          return json({ ok: true, id: pid });

        } catch (e) {
          return json({
            error: "ذخیره محصول انجام نشد."
          }, 503);
        }
      }

      if (path === "/api/admin/upload" && req.method === "POST") {
        try {
          const form = await req.formData();
          const file = form.get("file");

          if (!file || !file.type?.startsWith("image/")) {
            return json({ error: "فقط فایل عکس مجاز است." }, 400);
          }

          if (file.size > 5 * 1024 * 1024) {
            return json({ error: "حداکثر حجم عکس ۵ مگابایت است." }, 400);
          }

          const key = `${id()}-${String(file.name).replace(/[^a-zA-Z0-9._-]/g, "_")}`;

          await env.IMAGES.put(key, file.stream(), {
            httpMetadata: {
              contentType: file.type
            }
          });

          return json({ ok: true, key });

        } catch (e) {
          return json({ error: "آپلود عکس انجام نشد." }, 503);
        }
      }

      if (path === "/api/admin/orders" && req.method === "GET") {
        try {
          const { results } = await env.DB.prepare(
            "SELECT * FROM orders ORDER BY created_at DESC LIMIT 200"
          ).all();

          return json({
            orders: results.map(o => ({
              ...o,
              items: JSON.parse(o.items_json)
            }))
          });

        } catch (e) {
          return json({ error: "دریافت سفارش‌ها ناموفق بود." }, 503);
        }
      }

      if (path.startsWith("/api/admin/orders/") && req.method === "PUT") {
        try {
          const oid = path.split("/").pop();
          const b = await req.json();

          await env.DB.prepare(
            "UPDATE orders SET status=? WHERE id=?"
          ).bind(
            b.status || "درحال‌پیگیری",
            oid
          ).run();

          return json({ ok: true });

        } catch (e) {
          return json({ error: "تغییر وضعیت سفارش ناموفق بود." }, 503);
        }
      }

      if (path.startsWith("/api/admin/products/") && req.method === "DELETE") {
        try {
          const pid = path.split("/").pop();

          await env.DB.prepare(
            "UPDATE products SET active=0 WHERE id=?"
          ).bind(pid).run();

          return json({ ok: true });

        } catch (e) {
          return json({ error: "حذف محصول ناموفق بود." }, 503);
        }
      }
    }

    return env.ASSETS.fetch(req);
  }
};
