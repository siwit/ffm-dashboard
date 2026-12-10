# Plan to do: ER Dashboard — PHP / HTML / Nginx พอร์ต 80

แผนปัจจุบันตามคำขอเปลี่ยนเป็น PHP และ Nginx ใช้คู่มือ `BMS-SESSION-FOR-DEV.md` และเงื่อนไข SQL เดิม

## สิ่งที่ทำแล้ว

- [x] ย้าย controller, BMS client, SQL และการจัดรูปแบบวันที่เป็น PHP
- [x] ใช้ `public/index.php` เป็น entrypoint และให้ PHP สร้างหน้า `index.html` พร้อม 14 การ์ด
- [x] คงข้อความภาษาไทย UTF-8 และวันที่ วว/ดด/พ.ศ.
- [x] รับ Session ผ่าน URL, native session cookie และการกรอกเอง พร้อม redirect ลบรหัสจาก URL
- [x] เก็บ Bearer token ฝั่ง server และใช้ HttpOnly/SameSite cookie
- [x] กำหนด session ใน Docker ให้ใช้ `/dev/shm` นอก document root และใช้ร่วมกันระหว่าง FPM workers
- [x] ใช้ PHP cURL แบบ HTTPS ตรวจ certificate ไม่ตาม redirect และจำกัดปลายทาง BMS
- [x] ส่ง SQL aggregate คงที่พร้อม named date parameters และรองรับ MySQL/MariaDB/PostgreSQL
- [x] แยกกรณี session หมดอายุ, network error, malformed response และ SQL error
- [x] ใช้ POST form พร้อม CSRF และ escape ข้อความก่อนแสดง HTML
- [x] ปรับ Docker image เป็น PHP-FPM + Nginx, EXPOSE 80, healthcheck และการจัดการ process ด้วย tini
- [x] อัปเดต Compose เป็น 80:80 และคู่มือการใช้งาน PHP
- [x] ย้ายชุดทดสอบเป็น PHP รวม threshold/null/วันที่ และ SQL aggregates

## การ์ด 14 รายการ

1. ผู้ป่วยทั้งหมด (ER): COUNT(*) ของรายการใน er_regist
2. Resuscitation: level = 1
3. Emergency: level = 2
4. Resus ได้รับการรักษาภายใน 4 นาที: level = 1 และ d2d <= 240
5. Resus อยู่ ER ไม่เกิน 2 ชม.: level = 1 และ los <= 7200
6. Resus อยู่ ER มากกว่า 4 ชม.: level = 1 และ los > 14400
7. Resus ระยะเวลาเฉลี่ย (ชม.): AVG(los) เฉพาะ level = 1 / 3600
8. Emergency อยู่ ER ไม่เกิน 2 ชม.: level = 2 และ los <= 7200
9. Emergency อยู่ ER มากกว่า 4 ชม.: level = 2 และ los > 14400
10. Emergency ระยะเวลาเฉลี่ย (ชม.): AVG(los) เฉพาะ level = 2 / 3600
11. Admit: dch = 3
12. Refer: dch = 2
13. D/C: dch = 1
14. ระยะเวลาอยู่ ER เฉลี่ยรวม (ชม.): AVG(los) / 3600

คงการไม่รวม NULL ในค่าเฉลี่ยและคงค่าติดลบตาม SQL ต้นฉบับ ส่งวันที่เป็น ค.ศ. กรองด้วย vstdate รวมวันเริ่มและวันสิ้นสุด

## ตรวจรับในสภาพแวดล้อมจริง

- [ ] ยืนยัน schema/ชนิดข้อมูล er_regist และความหมายรหัส level/dch
- [ ] เปรียบเทียบทั้ง 14 การ์ดกับ SQL จริงช่วง 2026-10-01 ถึง 2026-10-31
- [ ] ตรวจเวลาติดลบ/เวลาว่างก่อนพิจารณาเปลี่ยนเงื่อนไขนับ
- [ ] Build/run Docker image บนเครื่องที่มี Docker
- [ ] ตั้ง deployment เป็นพอร์ต 80 และหนึ่ง Pod แล้วตรวจ healthcheck
- [ ] ตรวจ HTTPS/secure cookie และการปิด log query string ที่ reverse proxy
