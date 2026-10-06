# Login/Register API

Backend นี้ใช้ Node.js + Express + MySQL สำหรับระบบสมัครสมาชิกและเข้าสู่ระบบแบบพื้นฐาน

## 1. Install packages

```bash
npm install
```

## 2. Create MySQL database

รันไฟล์ `database.sql` ใน MySQL:

```bash
mysql -u root -p < database.sql
```

## 3. Create .env

คัดลอกจาก `.env.example` แล้วแก้ค่าตามเครื่อง:

```env
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=
DB_NAME=portfolio_auth
JWT_SECRET=change_this_to_a_long_random_secret
```

## 4. Run server

```bash
npm start
```

Server จะรันที่:

```text
http://localhost:3002
```

## Production / Vercel

สำหรับให้ user คนอื่นใช้งานจริง ต้องตั้งค่า cloud MySQL ใน Vercel ไม่ใช้ local JSON fallback

ดูรายละเอียดที่ `PRODUCTION_DEPLOY.md`

## API

### Register

```http
POST /api/auth/register
Content-Type: application/json
```

```json
{
  "name": "Atom",
  "email": "atom@example.com",
  "password": "secret123"
}
```

### Login

```http
POST /api/auth/login
Content-Type: application/json
```

```json
{
  "email": "atom@example.com",
  "password": "secret123"
}
```

### Profile

ต้องส่ง JWT token ที่ได้จาก login/register:

```http
GET /profile
Authorization: Bearer YOUR_TOKEN_HERE
```

หรือใช้:

```http
GET /api/profile
Authorization: Bearer YOUR_TOKEN_HERE
```

### User Portfolio

โหลด portfolio ของ user:

```http
GET /api/portfolio
Authorization: Bearer YOUR_TOKEN_HERE
```

บันทึก portfolio ทั้งชุด:

```http
PUT /api/portfolio
Authorization: Bearer YOUR_TOKEN_HERE
Content-Type: application/json
```

```json
{
  "holdings": [
    {
      "symbol": "NVDA",
      "name": "NVIDIA Corporation",
      "qty": 10,
      "price": 228.87,
      "avgBuyPrice": 150,
      "origCurrency": "USD",
      "sector": "Technology"
    }
  ]
}
```
