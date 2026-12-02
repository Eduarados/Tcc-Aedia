import {readFileSync} from 'node:fs';
const catalog=JSON.parse(readFileSync(new URL('./catalog.json',import.meta.url),'utf8'));
export function validateEntry(e,patientId,now=new Date()){
  if(!e||typeof e!=='object'||typeof e.clientId!=='string'||!/^[-a-zA-Z0-9_]{1,120}$/.test(e.clientId)||!Number.isInteger(e.level)||typeof e.activityId!=='string'||typeof e.domain!=='string')return null;
  const item=catalog[`${e.domain}:${e.level}:${e.activityId}`];
  if(!item||typeof e.completed!=='boolean'||!Number.isInteger(e.durationSeconds)||e.durationSeconds<0||e.durationSeconds>86400||!Number.isInteger(e.correctCount)||e.correctCount<0||e.correctCount>item.items||!Number.isInteger(e.errorCount)||e.errorCount<0||e.errorCount>10000)return null;
  if(e.completed&&e.correctCount!==item.items)return null;
  if(typeof e.recordedAt!=='string')return null;
  const recordedAt=new Date(e.recordedAt);
  if(!Number.isFinite(+recordedAt)||+recordedAt>+now+300000||+recordedAt<Date.UTC(2020,0,1))return null;
  const {items,...fields}=item;
  return {...fields,patientId,clientId:e.clientId,durationSeconds:e.durationSeconds,correctCount:e.correctCount,errorCount:e.errorCount,completed:e.completed,recordedAt};
}
export function totalsFor(entries){
  const counts={durationSeconds:0,completed:0,interrupted:0,correct:0,errors:0,motor:0,cognitive:0,sensory:0,communication:0};
  const days=new Set();let lastCompletedAt=null;
  for(const e of entries){counts.durationSeconds+=e.durationSeconds;counts.correct+=e.correctCount||0;counts.errors+=e.errorCount||0;
    if(e.durationSeconds>0||e.completed)days.add(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(e.recordedAt));
    if(e.completed){counts.completed++;counts[e.domain]++;if(!lastCompletedAt||e.recordedAt>lastCompletedAt)lastCompletedAt=e.recordedAt;}else counts.interrupted++;
  }
  return {counts,days:[...days],lastCompletedAt};
}
