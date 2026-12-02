// client/src/components/ProtectedRoute.jsx
import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/AuthContext';
import Loading from './Loading';
import Layout from './Layout';

// roles: array ของ role ที่อนุญาต ถ้าไม่ระบุ = ทุก role ที่ login แล้วเข้าได้
// check: ฟังก์ชันตรวจสิทธิ์แบบกำหนดเอง รับ me แล้วคืน true/false (ใช้กรณีเงื่อนไขซับซ้อนกว่าแค่ role เช่น ต้องดูแผนกด้วย)
export default function ProtectedRoute({ children, roles, check, message }) {
  const { me } = useAuth();
  const location = useLocation();

  if (me === undefined) {
    return <Loading full />;
  }
  if (me === null) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if ((roles && !roles.includes(me.role)) || (check && !check(me))) {
    return <Denied message={message} />;
  }
  return children;
}

// หน้าไม่มีสิทธิ์: แสดงในกรอบเมนูปกติ พร้อมปุ่มกลับ (เดิมเป็นข้อความบนหน้าว่าง ไม่มีทางไปต่อ)
function Denied({ message }) {
  return (
    <Layout title="ไม่มีสิทธิ์เข้าถึง">
      <div className="card" style={{ maxWidth: 520, margin: '40px auto', padding: '32px 28px', textAlign: 'center' }}>
        <div style={{ fontSize: 40, lineHeight: 1, marginBottom: 12 }} aria-hidden="true">🔒</div>
        <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>คุณไม่มีสิทธิ์เข้าถึงหน้านี้</h2>
        <p className="muted" style={{ margin: '0 0 20px' }}>{message || 'หน้านี้สำหรับผู้ที่ได้รับสิทธิ์เท่านั้น หากต้องใช้งาน กรุณาติดต่อผู้ดูแลระบบ'}</p>
        <Link className="btn btn-primary" to="/dashboard">กลับหน้าหลัก</Link>
      </div>
    </Layout>
  );
}
