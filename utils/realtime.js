// utils/realtime.js - แจ้งเตือนแบบทันที (real-time) ด้วย Server-Sent Events (SSE)
//
// หลักการ: หน้าเว็บเปิดการเชื่อมต่อค้างไว้ที่ GET /api/events แล้วเซิร์ฟเวอร์ "ส่งสัญญาณ" ไปเมื่อมีแจ้งเตือนใหม่ของผู้ใช้คนนั้น
//   หน้าเว็บได้สัญญาณแล้วค่อยไปดึงตัวเลข/รายการแจ้งเตือนตามปกติ (สัญญาณไม่มีข้อมูลลับ มีแค่ "มีของใหม่")
//
// ตรวจจับแจ้งเตือนใหม่จากตาราง notifications โดยตรง (ดู id ล่าสุดทุก 1.5 วินาที — query เดียว ใช้ primary key เร็วมาก)
//   ข้อดี: ไม่ต้องไปแก้ทุกจุดที่สร้างแจ้งเตือน (Visit/OT/ลา/เตือนใบค้าง/อนุมัติผ่านลิงก์อีเมล และที่จะเพิ่มในอนาคต) ได้ real-time หมด
//   และถ้าวันหน้ารันหลาย process (pm2 cluster) ที่ใช้ไฟล์ SQLite เดียวกัน ก็ยังทำงานได้ เพราะทุก process อ่านจากฐานข้อมูลเดียวกัน
//
// ถ้าการเชื่อมต่อหลุด เบราว์เซอร์ต่อใหม่เอง และหน้าเว็บยังเช็กทุก 30 วินาทีเป็นตัวสำรอง (lib/AuthContext.jsx) แจ้งเตือนจึงไม่หาย
// หมายเหตุ: ถ้ามี Nginx คั่นหน้า ระบบส่ง header X-Accel-Buffering: no ให้แล้ว (ไม่ต้องตั้งเพิ่ม) / ngrok, Cloudflare ใช้ได้เลย
const db = require('../db/database');

const POLL_MS = 1500;          // รอบตรวจแจ้งเตือนใหม่ในฐานข้อมูล (ทำงานเฉพาะตอนมีคนเชื่อมต่ออยู่)
const HEARTBEAT_MS = 25000;    // ส่งข้อความว่างกันการเชื่อมต่อถูก proxy ตัดทิ้งเพราะเงียบนาน
const MAX_PER_USER = 10;       // กันเปิดการเชื่อมต่อค้างไว้มากเกินไปต่อผู้ใช้หนึ่งคน

const clients = new Map();     // userId -> Set<res>
let lastId = null;
let pollTimer = null;
let beatTimer = null;

const maxIdStmt = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM notifications');
const newRowsStmt = db.prepare('SELECT DISTINCT user_id FROM notifications WHERE id > ?');

function send(res, event, data) {
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { /* การเชื่อมต่อปิดไปแล้ว */ }
}

// ส่งสัญญาณถึงผู้ใช้ (ทุกแท็บที่เปิดอยู่) — เรียกตรงได้จากโค้ดส่วนอื่นถ้าต้องการให้หน้าเว็บรีเฟรชทันที
function pushToUser(userId, event = 'notify', data = {}) {
  const set = clients.get(Number(userId));
  if (!set) return;
  for (const res of set) send(res, event, data);
}

function checkNew() {
  try {
    const max = maxIdStmt.get().m;
    if (lastId === null || max < lastId) { lastId = max; return; } // เริ่มต้น / มีการลบแจ้งเตือนชุดล่าสุดออก -> ตั้งจุดเริ่มใหม่
    if (max === lastId) return;
    const users = newRowsStmt.all(lastId).map(r => r.user_id);
    lastId = max;
    users.forEach(uid => pushToUser(uid, 'notify', {}));
  } catch (e) {
    console.error('[realtime] ตรวจแจ้งเตือนใหม่ไม่สำเร็จ:', e.message);
  }
}

function startTimers() {
  if (pollTimer) return;
  lastId = null; checkNew(); // ตั้งจุดเริ่มเป็น id ล่าสุดตอนนี้
  pollTimer = setInterval(checkNew, POLL_MS);
  beatTimer = setInterval(() => {
    for (const set of clients.values()) for (const res of set) { try { res.write(': ping\n\n'); } catch (e) { /* ignore */ } }
  }, HEARTBEAT_MS);
}
function stopTimersIfIdle() {
  if (clients.size) return;
  clearInterval(pollTimer); clearInterval(beatTimer);
  pollTimer = null; beatTimer = null;
}

// Express handler ของ GET /api/events (ต้องผ่าน requireAuth มาก่อน)
function subscribe(req, res) {
  const userId = Number(req.session.userId);
  let set = clients.get(userId);
  if (set && set.size >= MAX_PER_USER) return res.status(429).json({ error: 'เปิดหน้าต่างระบบไว้มากเกินไป' });

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no' // ให้ Nginx ส่งต่อทันที ไม่เก็บไว้รอ
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n'); // หลุดแล้วให้เบราว์เซอร์ต่อใหม่ภายใน 5 วินาที
  send(res, 'hello', {});

  if (!set) { set = new Set(); clients.set(userId, set); }
  set.add(res);
  startTimers();

  req.on('close', () => {
    set.delete(res);
    if (!set.size) clients.delete(userId);
    stopTimersIfIdle();
  });
}

function stats() {
  let conns = 0; for (const s of clients.values()) conns += s.size;
  return { users: clients.size, connections: conns };
}

module.exports = { subscribe, pushToUser, stats };
