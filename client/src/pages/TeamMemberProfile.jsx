// client/src/pages/TeamMemberProfile.jsx - ดู/ประเมิน KPI ของพนักงานคนอื่น
import React from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import KpiEvaluation from '../components/KpiEvaluation';
import BackButton from '../components/BackButton';
import EmployeeInfoCard from '../components/EmployeeInfoCard';

export default function TeamMemberProfile() {
  const { id } = useParams();
  const [params] = useSearchParams();
  return (
    <Layout title="โปรไฟล์พนักงาน">
      <BackButton fallback="/my-team" label="ย้อนกลับ (ทีมของฉัน)" />
      <div style={{ marginBottom: 16 }}><EmployeeInfoCard userId={id} /></div>
      <KpiEvaluation userId={id} initialRoundId={params.get('round') || ''} />
    </Layout>
  );
}
