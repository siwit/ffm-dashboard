# 4min-er-dashboard — PHP / HTML / Nginx

แดชบอร์ด ER 14 การ์ด ใช้ PHP สร้างหน้า HTML และเรียก BMS Session API แบบอ่านอย่างเดียว พร้อม CSS responsive ภาษาไทย UTF-8 และวันที่ พ.ศ. ไม่มี Node.js, Python, Composer หรือขั้นตอน build หน้าเว็บ

## Docker และการ deploy

```sh
docker compose up -d --build
```

เปิด `http://localhost` ใช้พอร์ต **80** หยุดด้วย `docker compose down`

หน้า deploy ตั้ง Branch `main`, Dockerfile `Dockerfile`, พอร์ต **80**, จำนวน Pod **1** แล้ว rebuild image จาก commit ล่าสุด Docker image เดียวรวม Nginx และ PHP-FPM มี healthcheck ที่ `/health`

หากพอร์ต 80 บนเครื่องถูกใช้งาน ให้ตั้ง `APP_PORT=8080` ใน `.env` สำหรับ Compose แล้วเปิด `http://localhost:8080` พอร์ตภายใน container ยังคงเป็น 80

## โครงสร้าง

```text
public/index.php           # Front controller; Nginx document root ต้องเป็น public/
public/assets/style.css    # รูปแบบการ์ด
index.html                 # HTML template ที่ PHP เรนเดอร์ ไม่เสิร์ฟเป็น source
src/                       # BMS client, SQL, Session flow, วันที่ และ controller
docker/nginx.conf          # Nginx -> PHP-FPM ภายใน image เดียว
docker/php-fpm.conf
docker/php.ini
docker/start-dashboard.sh  # เริ่มและหยุดทั้งสอง process ผ่าน tini
tests/run.php              # PHP tests
tests/http.php             # HTTP smoke test สำหรับ Nginx/PHP ที่เปิดอยู่
```

Nginx รับ HTTP ที่ 80 และเรียก PHP-FPM ผ่าน `127.0.0.1:9000` ภายใน container เฉพาะ entrypoint `public/index.php` ไฟล์ `src/`, `.env`, `index.html`, Docker configs และ tests ไม่อยู่ใน document root

## ทดสอบแบบ local

ต้องมี PHP 8.3 ขึ้นไป พร้อม extensions `curl`, `json`, `session`, `openssl` ชุดทดสอบ SQL ใช้ `pdo_sqlite` เพิ่มเติม

```sh
php tests/run.php
```

เมื่อ Nginx/PHP เปิดอยู่ที่พอร์ต 80:

```sh
php tests/http.php http://127.0.0.1
```

ทดสอบหน้าเว็บด้วย PHP development server ได้เช่นกัน:

```sh
php -S 127.0.0.1:8080 -t public public/index.php
```

PHP development server ใช้สำหรับทดสอบเท่านั้น ใน production ใช้ Nginx/PHP-FPM ตาม Dockerfile สำหรับการทดสอบใน Laragon ที่ไม่มี `php` ใน PATH ใช้ path ไปยัง `php.exe` ของ Laragon แทนได้

## การตั้งค่า

คัดลอก `.env.example` เป็น `.env` หรือตั้ง environment variables:

- `APP_PORT=80`: พอร์ตบนเครื่องสำหรับ Docker Compose
- `COOKIE_SECURE=false`: ตั้ง `true` เมื่อให้บริการผ่าน HTTPS ใน production
- `BMS_ALLOWED_HOSTS=.tunnel.hosxp.net`: อนุญาต HTTPS hosts ของ BMS เพิ่ม exact hostname โดยคั่นด้วย comma
- `BMS_CONNECT_TIMEOUT=10`: เวลารอเชื่อมต่อเป็นวินาที
- `BMS_READ_TIMEOUT=65`: งบเวลารอ response; cURL จำกัดเวลารวมเป็น connect + read timeout
- `SESSION_SAVE_PATH`: ตำแหน่ง session ฝั่ง server; Docker กำหนด `/dev/shm/er-dashboard-sessions` ใน RAM ให้แล้ว

## BMS Session และข้อมูล

กรอกรหัส Session ในหน้าเว็บ หรือเปิด `/?bms-session-id=...` PHP เรียก PasteJSON เพื่อหา endpoint และ Bearer token แล้ว redirect ลบรหัสออกจาก URL จากนั้นส่ง fixed aggregate SQL พร้อม named date parameters ไป `/api/sql` ไม่รับ SQL อิสระจาก browser และไม่เชื่อมฐานข้อมูลโดยตรง

Token เก็บใน native PHP session ฝั่ง server เท่านั้น browser เก็บ opaque cookie แบบ HttpOnly/SameSite=Lax ใน Docker session files อยู่ใน `/dev/shm` ซึ่งเป็น RAM ที่ FPM workers ใช้ร่วมกัน พัฒนาแบบ local ใช้ temp directory ของเครื่องนอก document root ต้องเชื่อมต่อใหม่เมื่อ session หมดอายุหรือ container ถูกสร้างใหม่ หากเพิ่มหลาย Pod ต้องมี shared session store ที่เหมาะสมก่อน

ใช้ HTTPS reverse proxy ใน production และตั้ง secure cookie หลีกเลี่ยงการบันทึก query string ที่มี Session ID ใน proxy/access logs Nginx config ที่ให้มาปิด access log ส่วน PHP ไม่บันทึก upstream token หรือ SQL

API ที่รองรับ: `GET/POST/DELETE /api/session`, `GET /api/dashboard?start=2026-10-01&end=2026-10-31`, `GET /health` หน้าเว็บใช้ฟอร์ม POST พร้อม CSRF token และโหลดหน้าใหม่เมื่อเรียกดูข้อมูล

## ความหมายตัวเลข

- หน้าจอใช้ `วว/ดด/พ.ศ.` เช่น `01/10/2569` รองรับเลขไทย และเวลาอัปเดตใช้ Asia/Bangkok
- ส่งวันที่ให้ BMS เป็น `YYYY-MM-DD` ค.ศ. ค่าเริ่มต้นคือ 1–31 ตุลาคม 2569
- จำนวนรวมเป็นรายการเข้ารับบริการ ER ไม่ใช่จำนวนผู้ป่วยไม่ซ้ำ
- 4 นาทีใช้ `d2d <= 240`, ไม่เกิน 2 ชม. ใช้ `los <= 7200`, มากกว่า 4 ชม. ใช้ `los > 14400`
- ค่าเฉลี่ยไม่รวม NULL และแสดง `—` หากไม่มีค่าให้นำมาเฉลี่ย; ไม่มีรายการแสดงจำนวน 0
- คงเวลาติดลบตาม SQL ต้นฉบับ ไม่กรองทิ้งเอง
- รองรับ MySQL/MariaDB และ PostgreSQL ต้องยืนยันชนิด field, `vstdate` เป็น DATE และรหัส level/dch ในฐานจริงก่อนใช้
- API ผิดพลาดจะไม่แสดงข้อมูลจำลองแทน หากโหลดใหม่ไม่สำเร็จจะระบุว่าข้อมูลเดิมยังไม่อัปเดต

ยังต้องตรวจเลขทั้ง 14 การ์ดกับ BMS Session จริง และตรวจ Docker build/run บนเครื่องที่มี Docker
