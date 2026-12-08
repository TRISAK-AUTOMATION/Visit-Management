// client/src/components/EmployeeInfoCard.jsx - ข้อมูลพนักงาน (หน้าโปรไฟล์ของฉัน + หน้าโปรไฟล์สมาชิกทีม)
// ดึงจาก /api/users/:id/employee-info ทุกครั้งที่เปิดหน้า -> Admin แก้ที่หน้าจัดการพนักงานแล้วเห็นผลทันที (ไม่มีข้อมูลซ้ำสองที่)
// อายุงาน / อายุ / สถานะ N-Y คำนวณจากวันที่จริงที่ server ทุกครั้ง ไม่ต้องมีใครมาแก้เอง
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { thaiDate, startDateText, tenureTextApprox } from '../lib/employee';
import Loading from './Loading';
import './profile/profile.css';
import './employee-info.css';

const Row = ({ label, children, hint }) => (
  <div className="emp-row">
    <dt>{label}</dt>
    <dd>{children}{hint && <small className="emp-hint">{hint}</small>}</dd>
  </div>
);

export default function EmployeeInfoCard({ userId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    api.get(`/api/users/${userId}/employee-info`)
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setError(e.message || 'โหลดข้อมูลพนักงานไม่สำเร็จ'); });
    return () => { alive = false; };
  }, [userId]);

  if (error) return <section className="pd-card emp-card"><div className="pd-empty">{error}</div></section>;
  if (!data) return <section className="pd-card emp-card"><Loading /></section>;

  const e = data.employee;
  const pos = data.position;
  const depts = (e.departments && e.departments.length ? e.departments : (e.department ? [e.department] : [])).join(', ');
  const missing = <span className="muted">ยังไม่ได้ระบุ</span>;

  return (
    <section className="pd-card emp-card" aria-label="ข้อมูลพนักงาน">
      <div className="pd-card-head"><h3>ข้อมูลพนักงาน</h3></div>
      <div className="emp-grid">
        <div className="emp-sec">
          <h4>ข้อมูลส่วนตัว <span>Personal Information</span></h4>
          <dl>
            <Row label="ชื่อ-นามสกุล">{e.full_name}{e.full_name_en && <small className="emp-hint" lang="en">{e.full_name_en}</small>}</Row>
            <Row label="วันเกิด">{e.birth_date ? thaiDate(e.birth_date) : missing}</Row>
            <Row label="อายุ">{e.age !== null && e.age !== undefined ? `${e.age} ปี` : '-'}</Row>
            <Row label="ที่อยู่ปัจจุบัน">{e.address ? <span className="emp-addr">{e.address}</span> : missing}</Row>
            <Row label="สถานะอายุ (N/Y)" hint={`N = อายุยังไม่ถึง ${data.retire_age} ปี · Y = ${data.retire_age} ปีขึ้นไป`}>
              {e.age_flag ? <span className={`emp-flag ${e.age_flag === 'Y' ? 'y' : 'n'}`}>{e.age_flag}</span> : '-'}
            </Row>
          </dl>
        </div>

        <div className="emp-sec">
          <h4>ข้อมูลการทำงาน <span>Employment Information</span></h4>
          <dl>
            <Row label="แผนก">{depts || missing}</Row>
            <Row label="ตำแหน่งงาน">{e.position || missing}</Row>
            <Row label="วันที่เริ่มงาน">{e.start_date ? startDateText(e.start_date, e.start_date_approx) : missing}</Row>
            <Row label="อายุงาน">{e.start_date ? (e.tenure ? tenureTextApprox(e.tenure, e.start_date_approx) : 'ยังไม่ถึงวันเริ่มงาน') : '-'}</Row>
          </dl>
        </div>

        <div className="emp-sec">
          <h4>สถานะพนักงาน <span>Employment Status</span></h4>
          <div className={`emp-status ${e.is_active ? 'on' : 'off'}`}>
            <b>{e.is_active ? 'Active' : 'Inactive'}</b>
            <span>{e.is_active ? 'ปฏิบัติงานอยู่ในบริษัท' : 'ลาออก / ไม่ได้ปฏิบัติงานแล้ว'}</span>
          </div>
        </div>

        <div className="emp-sec emp-jd">
          <h4>หน้าที่และความรับผิดชอบ <span>Job Description</span></h4>
          {pos && pos.job_description
            ? <p className="emp-jd-text">{pos.job_description}</p>
            : <p className="muted emp-jd-text">{e.position ? `ยังไม่ได้กำหนด Job Description ของตำแหน่ง "${e.position}"` : 'ยังไม่ได้กำหนดตำแหน่งงาน'}</p>}
          {e.job_description && (
            <>
              <div className="emp-jd-sub">หน้าที่เพิ่มเติมเฉพาะบุคคล</div>
              <p className="emp-jd-text">{e.job_description}</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
