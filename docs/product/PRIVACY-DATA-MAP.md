# PRIVACY-DATA-MAP (تثبیت مرحلهٔ ۱)

| داده | کجا می رود | ذخیره می شود؟ | رضایت | حذف |
|---|---|---|---|---|
| موقعیت برای «مسیر را پیدا کن» | Besrah ← نشان (فقط برای محاسبهٔ همان مسیر) | خیر، نه در سرور و نه در لاگ (POST، `access_log off`) | لمس دکمهٔ جست وجو | — |
| موقعیت برای پیشنهاد خانه | Besrah (همان درخواست) | خیر | لمس «ایستگاه نزدیک من…» یا سوئیچ پروفایل (پیش فرض خاموش، فقط روی دستگاه) | سوئیچ خاموش |
| موقعیت برای بسفود | Besrah، گرد شده حدود ۱۰۰ متر | خیر | لمس «نزدیک من» | — |
| ترجیحات (پیاده روی، اولویت، سقف قیمت) | فقط دستگاه (localStorage) | دستگاه | — | پاک کردن داده های دستگاه |
| «به دردم نخورد» روی پیشنهاد خانه | فقط دستگاه (localStorage، کلید `besrah:dismissed-suggestions:v1`) | بله: شناسهٔ کوتاه کارت (مثلاً `food.lunch`) و زمان انقضا (۷ روز)؛ نه مکان، نه عبارت جست وجو | لمس دکمه | «نمایش دوباره» یا «پاک کردن داده های این دستگاه» |
| همین ترجیحات روی حساب | سرور (SQLite) | بله، فقط اگر `sync_preferences` روشن باشد | جداگانه، قابل لغو | لغو رضایت = حذف سروری؛ حذف حساب |
| شناسه عددی تلگرام | سرور | بله (برای پیدا کردن حساب) | با ورود | حذف حساب |
| کد تیپ بسراه (مثلاً `2ACB`، چهار نویسه) | سرور (جدول `profile`) | بله، **فقط خود کد**؛ نه ترجیحاتی که از آن ساخته شده | رضایت جدای `profile_code` | لغو رضایت = حذف؛ حذف حساب |
| محاسبهٔ کد برای مهمان (`/app/api/profile/describe`) | Besrah (همان درخواست) | خیر | — | — |
| نام و شمارهٔ ثبت‌نام با رمز | سرور بسراه | نام در person، شماره در identity، وضعیت تأیید جدا | ثبت‌نام | حذف حساب |
| نشانی و برنامه، خلاصه سفر و تاریخچه اعتبار | دستگاه | ذخیره محلی | انتخاب نشانی، شروع سفر یا اتصال سرویس | پاک کردن پروفایل محلی |
| نشست اسنپ، تپسی و اسنپ‌پی | حافظه صفحه، در بعضی مسیرها درخواست از طریق سرور | رمزشده در IndexedDB، کلید در Android Keystore در نسخه ۰٫۱۳ یا Web Crypto با کلید غیرقابل‌خروج در وب | ورود به سرویس | قطع اتصال، خروج موفق، حذف حساب یا پاک‌سازی محلی |
| یادآور | دستگاه و سرور | شناسه لغو مستقل از پروفایل | ساخت یادآور | لغو مستقل |
| نشست ورود | کوکی HttpOnly + هش در سرور، ۱۴ روز | بله | با ورود | خروج / حذف حساب |

Telegram initData با کلید عمومی Ed25519 خود تلگرام اعتبارسنجی می شود و عمر مجاز آن ۲۴ ساعت است؛ هیچ توکن بات روی سرور لازم نیست.

### Besrah phone verification and trial preview

Core reads the private environment described in [sms.env.example](../../packages/core/sms.env.example). Keep the existing persistent account database. Configure the approved single-code template ID, web service credentials and independent random OTP secret, set BESRAH_SMS_ENABLED=1 and restart Core. Leave the preview off for production. To stop sending, set BESRAH_SMS_ENABLED=0 and restart. No credentials belong in the web client, APK, logs or Git.

Two explicit actions can share the registered phone and a code with MeliPayamak. A signed-in person may request verification. A signed-out person may request password recovery for a previously verified number. Recovery sends a generic response and does not sign the person in. Its random challenge is held in the login form and bound to the code digest on the server. Password replacement invalidates Besrah sessions and open codes. Remote session controls use derived handles scoped to the signed-in account. API acceptance is not proof of delivery. No automatic retries. A session-bound HMAC is valid for 120 seconds and five attempts. Resend cooldown is 60 seconds with five sends per account per hour. Expired challenges are cleaned on subsequent sends. Verification records the phone flag. Recovery and verification share the send budget and use distinct digest contexts. Provider logins are independent.

BESRAH_TRIAL_PREVIEW=1 enables staging activation only. A verified phone identity has a unique account in the current schema. A single start timestamp per account is exported and cascades on deletion. Resolve deletion and re-registration policy, subscription provisioning and enforcement before public launch. No wallet ledger, balances or payments are created here.

### Optional V2 assistant

[The V2 operating guide](INTELLIGENCE-V2.md) describes the separate field-level opt-in, per-conversation use, revision checks, revocation, export and account deletion. Account memory contains only explicitly selected preferences. Its deletion does not change ordinary profile sync or device settings. Dialogue handles expire after 30 minutes of inactivity. Only the current query state and candidate references live in the worker. Meal plans and prompt consent stay on the device. Precise location and provider credentials are excluded from the memory schema. An optional model can process a single ambiguous question only after explicit permission. The aggregate daily reservation counter has no account identifier.
