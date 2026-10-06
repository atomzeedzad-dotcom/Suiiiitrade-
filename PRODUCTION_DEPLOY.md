# Production Deploy Notes

ระบบ user/portfolio ต้องใช้ persistent MySQL ใน production ห้ามพึ่ง `data/users.json` หรือ `data/portfolios.json` เพราะไฟล์ local ใช้ได้เฉพาะ dev และไม่ stable บน Vercel/serverless

## Required Environment Variables

ตั้งค่าใน Vercel Project Settings > Environment Variables:

```env
JWT_SECRET=use_a_long_random_secret
ALLOW_LOCAL_AUTH_FALLBACK=false
```

เลือกใส่แบบใดแบบหนึ่ง:

```env
DATABASE_URL=mysql://USER:PASSWORD@HOST:3306/DATABASE?ssl=true
```

หรือ:

```env
DB_HOST=your-cloud-mysql-host
DB_PORT=3306
DB_USER=your-user
DB_PASSWORD=your-password
DB_NAME=portfolio_auth
DB_SSL=true
DB_SSL_REJECT_UNAUTHORIZED=true
DB_CONNECTION_LIMIT=2
```

## Cloud MySQL Providers

ใช้ MySQL-compatible database เช่น:

- PlanetScale
- TiDB Cloud
- Aiven MySQL
- Railway MySQL
- DigitalOcean Managed MySQL

## Schema

เมื่อมี MySQL env vars แล้ว server จะ `CREATE TABLE IF NOT EXISTS` ให้อัตโนมัติ:

- `users`
- `portfolio_holdings`

ยังสามารถรัน `database.sql` เองได้เหมือนเดิม

## Important

ใน production ถ้าไม่ตั้งค่า MySQL ระบบจะตอบ error ชัดเจนว่า:

```text
requires persistent MySQL storage in production
```

นี่ตั้งใจไว้เพื่อกันข้อมูล user หายและกันไม่ให้หลาย user ไปใช้ไฟล์ local เดียวกัน
