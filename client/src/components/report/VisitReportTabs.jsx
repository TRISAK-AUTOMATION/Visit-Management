// components/report/VisitReportTabs.jsx - แท็บของหน้า Visit Report: รายการ Visit / สรุปตามบริษัท / สรุปตามพนักงาน
// ทั้ง 3 แท็บอยู่ที่ /report/visit (แยกด้วย ?view=) เพื่อให้ข้อมูล Visit อยู่ที่เดียว
import React from 'react';
import { Link } from 'react-router-dom';
import RIcon from './ReportIcons';
import '../../pages/report-breakdown.css';

const TABS = [
  { k: 'list', to: '/report/visit', icon: 'list', label: 'รายการ Visit' },
  { k: 'company', to: '/report/visit?view=company', icon: 'building', label: 'สรุปตามบริษัท' },
  { k: 'employee', to: '/report/visit?view=employee', icon: 'users', label: 'สรุปตามพนักงาน' }
];

export default function VisitReportTabs({ active, counts = {} }) {
  return (
    <nav className="bd-tabs rx-rise" style={{ '--i': 2 }} aria-label="มุมมอง Visit Report">
      {TABS.map(t => (
        <Link key={t.k} to={t.to} replace className={active === t.k ? 'on' : ''} aria-current={active === t.k ? 'page' : undefined}>
          <RIcon name={t.icon} size={17} /> {t.label}
          {counts[t.k] > 0 && <em>{counts[t.k]}</em>}
        </Link>
      ))}
    </nav>
  );
}
