# DailyGoals Pro — Mobile App (Student & Achiever Edition)

This `mobile/` folder is a **100% offline-capable Installable Mobile App (PWA)** + **Capacitor Android/iOS ready web bundle**.

## 1. Share with Students in 30 Seconds (Free Link + Installable on Android & iPhone)
1. Drag and drop the `C:\Users\DELL\DailyGoalsApp\mobile` folder onto **Netlify Drop** (`https://app.netlify.com/drop`), **Vercel**, or **GitHub Pages**.
2. Share the generated HTTPS link (or QR code) with students.
3. When students open the link:
   - **Android (Chrome)**: Tap **"Install App"** (or `⋮` → **Add to Home screen**) — it installs with the app icon and runs fullscreen offline!
   - **iPhone (Safari)**: Tap **Share** → **Add to Home Screen**.

## 2. Convert into a Google Play Store `.apk` / `.aab`
- **No-Code / Fastest Way**: Paste your hosted HTTPS link into **PWABuilder** (`https://www.pwabuilder.com`) and download a signed Android `.apk` / `.aab` package directly.
- **Local Capacitor Build** (requires Node.js + Android Studio):
  ```bash
  npm init -y
  npm install @capacitor/core @capacitor/cli @capacitor/android
  npx cap add android
  npx cap sync
  npx cap open android
  ```

## 3. Preview Live on Your Phone Over Wi-Fi
Run from `C:\Users\DELL\DailyGoalsApp`:
```powershell
python daily_goals_app.py --host 0.0.0.0 --port 8080 --no-launch
```
Then open `http://<YOUR-PC-WIFI-IP>:8080/mobile/` on your phone's browser.
