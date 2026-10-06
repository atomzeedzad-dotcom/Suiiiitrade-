# Cursor + Antigravity Setup

โปรเจกต์นี้ใช้โฟลเดอร์เดียวกันทั้ง Cursor และ Antigravity เพื่อไม่ต้อง sync ไฟล์เอง

## Path หลัก

```
C:\Users\atomt\.gemini\antigravity\scratch\portfolio-app
```

## เปิดใน Cursor

1. **File → Open Folder**
2. เลือก path ด้านบน
3. หรือรันใน terminal:
   ```powershell
   cursor "C:\Users\atomt\.gemini\antigravity\scratch\portfolio-app"
   ```

## ติดตั้งครั้งแรก

```powershell
cd C:\Users\atomt\.gemini\antigravity\scratch\portfolio-app
npm install
copy .env.example .env
# แก้ DB_* และ JWT_SECRET ใน .env ตามเครื่อง
```

## MySQL (ถ้าใช้ login/portfolio จริง)

```powershell
mysql -u root -p < database.sql
```

## รัน dev server

```powershell
npm start
```

เปิดเบราว์เซอร์: http://localhost:3002/dashboard

## ไฟล์ที่ Cursor อ่านอัตโนมัติ

| ไฟล์ | 用途 |
|------|------|
| `.cursor/rules/portfolio-app.mdc` | กฎโปรเจกต์สำหรับ AI ใน Cursor |
| `ai-context.md` | สรุป architecture สั้นๆ |
| `knowledge-base/` | เอกสารละเอียด |
| `SKILL.md` | Investment/valuation skill สำหรับ Antigravity |

## ทำงานคู่กับ Antigravity

- แก้ไฟล์ใน Cursor → Antigravity เห็นทันที (โฟลเดอร์เดียวกัน)
- แก้ใน Antigravity → Cursor เห็นทันที
- หลีกเลี่ยงเปิดโฟลเดอร์ซ้ำในสอง path ต่างกัน

## Production (Vercel — Antigravity deploy)

| URL | ไฟล์ |
|-----|------|
| https://portfolio-app-nine-pi.vercel.app/login | `index.html` |
| https://portfolio-app-nine-pi.vercel.app/dashboard | `dashboard.html` |
| https://portfolio-app-nine-pi.vercel.app/api/* | `server.js` (serverless) |

## Local dev

| URL | ไฟล์ |
|-----|------|
| http://localhost:3002/login | `index.html` |
| http://localhost:3002/dashboard | `dashboard.html` (ตรงกับ production) |
| http://localhost:3002/valuation | `valuation-dashboard.html` (UI ใหม่ — ยังไม่ขึ้น production) |
| http://localhost:3002/api/* | `server.js` |

## Deploy ขึ้น Vercel (ให้ตรงกับ Antigravity)

```powershell
cd C:\Users\atomt\.gemini\antigravity\scratch\portfolio-app
vercel --prod
```

หรือรัน `.\portfolio-deploy.ps1`

**กฎสำคัญ:** แก้ไฟล์ในโฟลเดอร์นี้ → deploy → production อัปเดตทันที (ไม่ต้อง copy ไฟล์)

## Feature map (dashboard.html)

| Tab | ฟีเจอร์ | API หลัก |
|-----|---------|----------|
| Dashboard | ค้นหาหุ้น, TradingView chart, VI Valuation (DCF/DDM/P/E), Buy/Target/Stop, ข่าว+AI | `/api/yahoo`, `/api/valuation`, `/api/news` |
| Portfolio | เพิ่มหุ้น, sync ราคา, allocation charts, save ตาม user | `/api/portfolio`, `/api/quote` |
| Financials | งบการเงิน Annual/Quarterly/TTM | `/api/financials` (StockAnalysis / SEC) |

Auth: Login/Register/Google/QR → `/api/auth/*` + MySQL (production ต้องตั้ง env ใน Vercel)

## ทำงานคู่ Antigravity + Cursor

```
Antigravity แก้โค้ด ──┐
                      ├──► scratch/portfolio-app/ ──► vercel --prod ──► portfolio-app-nine-pi.vercel.app
Cursor แก้โค้ด ───────┘
```

1. **ใช้โฟลเดอร์เดียวกัน** — อย่า copy ไปที่อื่น
2. **แก้ `dashboard.html` + `server.js`** ถ้าต้องการให้ production เปลี่ยน
3. **ทดสอบ local ก่อน** — `npm start` แล้วเทียบกับ production
4. **UI ใหม่ (`valuation-dashboard.html`)** — ต้อง merge เข้า dashboard หรือเพิ่ม route ใน `vercel.json` ก่อน deploy
