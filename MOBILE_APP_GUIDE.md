# Alta Capital — Mobile PWA, Cloudflare Pages & App Store / Google Play Guide

## 1. התקנה מהדפדפן כאפליקציה (PWA — כמו Lamdaa.org)
האפליקציה פרוסה ב-**Cloudflare Pages** (עם Pages Functions תחת `/api/*`), כוללת `manifest.webmanifest`, `sw.js`, ואייקונים מלאים ל-iOS ו-Android:
* **באנדרואיד (Chrome / Edge):** פותחים את האתר ולוחצים על כפתור **`📲 התקן אפליקציה`** בראש המסך (או בתפריט ⋮ ← "התקן אפליקציה").
* **באייפון (Safari):** פותחים את האתר, לוחצים על **`📲 התקן אפליקציה`** (או ישירות על כפתור השיתוף `⎋` בתחתית Safari ← **"הוסף למסך הבית"**). האפליקציה נפתחת במסך מלא (Standalone) ללא סרגל כתובת ועם תמיכה מלאה ב-Safe Area / Notch.

## 2. אריזה ל-App Store (אייפון) ול-Google Play (אנדרואיד) עם Capacitor
הפרויקט כולל כבר [`capacitor.config.json`](./capacitor.config.json) וסקריפט אריזה אוטומטי `npm run mobile:prepare`.

```bash
# 1. בניית חבילת ה-Web הנקייה למובייל (dist-mobile/)
npm run mobile:prepare

# 2. התקנת Capacitor (חד-פעמי)
npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android

# 3. יצירת פרויקט Xcode (iOS) ו-Android Studio (Google Play)
npx cap add ios
npx cap add android
npx cap sync

# 4. פתיחה לבניית IPA (App Store) או AAB (Google Play)
npx cap open ios
npx cap open android
```

## 3. פריסה ידנית ל-Cloudflare Pages
```bash
npm run cf:pages:deploy
```
ב-Cloudflare Dashboard → **Workers & Pages** → **`alta-capital`** ניתן לחבר דומיין מותאם אישית (Custom Domain) בדיוק כמו `Lamdaa.org`.
