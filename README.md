# rush-4minute — ER Pulse

แดชบอร์ด ER 4 นาที พัฒนาด้วย TypeScript, React และ Vite รองรับ desktop และมือถือ แสดงสถิติ 14 รายการจาก BMS Session API แบบอ่านอย่างเดียว

## เริ่มพัฒนา

ต้องใช้ Node.js 22.12 ขึ้นไป

```sh
npm ci
npm run dev
```

## ตรวจสอบและ build

```sh
npm test
npm run build
npm run preview
```

ไฟล์ production อยู่ใน `dist/` ต้องเสิร์ฟโฟลเดอร์นี้ ไม่ใช่โฟลเดอร์ source ของ repository

## Docker / BMS Cloud

```sh
docker compose up -d --build
```

ตั้ง deployment เป็น branch `main`, Dockerfile `Dockerfile`, พอร์ต `80` แล้ว rebuild/redeploy จาก commit ล่าสุด หากใช้ static hosting ให้ใช้ build command `npm ci && npm run build` และ output directory `dist` สำหรับ Nginx Docker มี `/health` ตอบ JSON

## เชื่อมต่อ BMS

กรอกรหัส BMS Session บนหน้าเว็บ หรือเปิด `/?bms-session-id=...` ระบบนำรหัสออกจาก address bar ทันทีหลังอ่าน แล้วเรียก PasteJSON เพื่อรับ endpoint และ token รองรับ HTTPS endpoint ในโดเมน `.tunnel.hosxp.net` และฐานข้อมูล MySQL/MariaDB/PostgreSQL

แอปเรียก BMS จาก browser โดยตรง เช่นเดียวกับสถาปัตยกรรม TypeScript เดิม ดังนั้น PasteJSON และ BMS endpoint ต้องอนุญาต CORS สำหรับ origin ที่ deploy หากไม่อนุญาตต้องตั้งค่า CORS ฝั่ง BMS หรือเพิ่ม backend proxy ไม่มีการปิดการตรวจ certificate หรือข้ามนโยบาย browser

Token อยู่ในหน่วยความจำ React เท่านั้น ไม่บันทึกลง localStorage/sessionStorage/cookie การรีโหลดหน้าต้องเชื่อมต่อใหม่ นำ Session ID ออกจาก query string และปิด access log ของ Nginx ที่ให้มา ควรตั้ง reverse proxy ไม่ให้บันทึก query string ที่มีรหัส Session ด้วย

## ความหมายของข้อมูล

- จำนวนนับเป็นรายการ ER ไม่ใช่ผู้ป่วยไม่ซ้ำ
- Resuscitation = level 1, Emergency = level 2
- รักษาภายใน 4 นาทีใช้ `doctor_tx_time - enter_er_time <= 240` วินาที
- อยู่ ER ไม่เกิน 2 ชม. ใช้ `los <= 7200` และมากกว่า 4 ชม. ใช้ `los > 14400`
- Admit = dch 3, Refer = dch 2, Discharge = dch 1
- ช่วงวันที่รวมวันเริ่มและวันสิ้นสุด ส่งเป็น named parameters
- ค่าเฉลี่ยไม่รวม NULL คงค่าระยะเวลาติดลบตามต้นฉบับ SQL; ไม่มีค่าแสดงขีด ไม่มีข้อมูลจำลอง
- แสดงวันที่ช่วงข้อมูลจากการโหลดสำเร็จครั้งล่าสุด หาก refresh ล้มเหลวจะระบุว่าข้อมูลเก่ายังไม่อัปเดต
- สัดส่วนการจำหน่ายแต่ละแบบหารด้วย ER ทั้งหมด ไม่ถือว่าสามกลุ่มครอบคลุมผู้ป่วยทุกราย

ต้องตรวจตัวเลขกับฐานข้อมูลจริงและ BMS Session ของโรงพยาบาลก่อนนำไปใช้งานจริง ฟอนต์โหลดจาก Google Fonts มี system font เป็น fallback
