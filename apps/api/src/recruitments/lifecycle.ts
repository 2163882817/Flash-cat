import type {DatabaseSqlClient} from '@lumi/database';

export async function recordMembershipChange(tx:DatabaseSqlClient,recruitmentId:string,hostId:string,applicantId:string,
  applicationId:string,version:number,status:'APPROVED'|'LEFT'|'REMOVED') {
  await tx.query(`UPDATE recruitments r SET accepted_count=(SELECT count(*) FROM recruitment_applications a
    WHERE a.recruitment_id=r.id AND a.status='APPROVED') WHERE r.id=$1`,[recruitmentId]);
  if (status==='APPROVED') {
    await tx.query(`INSERT INTO recruitment_notification_events(recruitment_id,actor_id,recipient_id,kind,application_id,source_version)
      VALUES ($1,$2,$3,'RECRUITMENT_APPROVED',$4,$5) ON CONFLICT DO NOTHING`,
    [recruitmentId,hostId,applicantId,applicationId,version]);
  }
  await tx.query(`INSERT INTO recruitment_notification_events(recruitment_id,actor_id,recipient_id,kind,application_id,source_version)
    SELECT $1,$7,recipient.id,$4,$5,$6 FROM (
      SELECT $3::uuid AS id UNION ALL SELECT applicant_id FROM recruitment_applications
      WHERE recruitment_id=$1 AND status='APPROVED' AND applicant_id<>$2
    ) recipient ON CONFLICT DO NOTHING`,
  [recruitmentId,applicantId,hostId,status==='APPROVED'?'RECRUITMENT_MEMBER_JOINED':'RECRUITMENT_MEMBER_LEFT',applicationId,version,
    status==='REMOVED'?hostId:applicantId]);
}

export async function recordRecruitmentClosure(tx:DatabaseSqlClient,recruitmentId:string,hostId:string,version:number) {
  await tx.query(`INSERT INTO recruitment_notification_events(recruitment_id,actor_id,recipient_id,kind,source_version)
    SELECT $1,$2,applicant_id,'RECRUITMENT_CLOSED',$3 FROM recruitment_applications
    WHERE recruitment_id=$1 AND status='APPROVED' ON CONFLICT DO NOTHING`,[recruitmentId,hostId,version]);
}
