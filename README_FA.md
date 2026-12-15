# فروشگاه DELSA GOLD

این پروژه یک پایه قابل‌استقرار برای Cloudflare Workers است: فروشگاه فارسی، سبد خرید، ثبت سفارش بدون درگاه، پنل مدیریت، API محصولات و سفارش‌ها، ذخیره عکس روی R2 و اطلاعات روی D1.

## نکته مهم پیش از انتشار
- این نسخه هنوز به API واقعی طلاسنج وصل نشده است. آدرس و ساختار API باید با کلید واقعی شما در تنظیمات Worker تکمیل و آزمایش شود.
- قبل از استفاده تجاری، نرخ‌گذاری و فرمول نهایی قیمت طلا را با قواعد واقعی فروشگاه بررسی کنید.
- رمز مدیر را در Cloudflare Secret با نام `ADMIN_PASSWORD` تنظیم کنید؛ آن را داخل فایل‌ها یا GitHub ننویسید.
- برای عکس‌ها باید یک R2 bucket و برای داده‌ها یک D1 database بسازید و Bindingهای `DB` و `IMAGES` تعریف کنید.

## فایل‌ها
- `public/index.html`: فروشگاه و پنل مدیریت ساده
- `src/worker.js`: API و منطق سمت سرور
- `schema.sql`: ساخت جداول D1
- `wrangler.toml`: تنظیمات اولیه Worker

## انتشار در Cloudflare
1. در GitHub مخزن `delsagold-store` را باز کنید.
2. Add file > Upload files را بزنید و محتویات این پوشه را آپلود کنید (خود پوشه را باز کنید و همه فایل‌ها را انتخاب کنید).
3. Commit changes را بزنید.
4. در Cloudflare، Worker متصل به GitHub را روی همین مخزن تنظیم کنید. Build command خالی و خروجی لازم نیست؛ این پروژه Worker است.
5. در تنظیمات Worker، متغیرهای Binding را بسازید:
   - D1 database binding: `DB`
   - R2 bucket binding: `IMAGES`
   - Secret: `ADMIN_PASSWORD`
   - Variable: `GOLD_API_URL` (فعلاً خالی تا منبع دقیق API تعیین شود)
6. فایل `schema.sql` را روی D1 اجرا کنید.
7. در Worker settings > Variables and Secrets، رمز مدیر را به عنوان Secret اضافه کنید.

## وضعیت
این یک نسخه پایه فنی است، نه فروشگاه آماده دریافت سفارش واقعی تا وقتی D1/R2، رمز مدیر و منبع نرخ طلا تنظیم و تست نشده‌اند.
