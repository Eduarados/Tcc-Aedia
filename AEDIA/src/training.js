import { courseCategories } from './content';
export function shuffle(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function domainOf(entry) {
  if (entry.domain) return entry.domain;
  const id = entry.categoryId || entry.id || '';
  return id.startsWith('motor-') ? 'motor' : id.startsWith('cognitive-') ? 'cognitive' : /^(sensory|hearing)-/.test(id) ? 'sensory' : 'communication';
}
export function courseStage(progress,domain) {
  const done=progress.filter(e=>e.completed&&domainOf(e)===domain);
  let stage=done.reduce((max,e)=>Math.min(3,Math.max(max,Number(e.level)||1)),1);
  while(stage<3&&courseCategories(stage,domain).every(c=>done.some(e=>e.categoryId===c.id&&Number(e.level)===stage)))stage++;
  return stage;
}
const dayFormat=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
export function activityStats(entries) {
  const completed=[],days=new Set(),perDomain={motor:0,cognitive:0,sensory:0,communication:0};
  let seconds=0,correct=0,errors=0;
  for(const e of entries){seconds+=e.durationSeconds||0;correct+=e.correctCount||0;errors+=e.errorCount||0;
    if(e.durationSeconds>0||e.completed){const date=new Date(e.recordedAt);if(Number.isFinite(+date))days.add(dayFormat.format(date));}
    if(e.completed){completed.push(e);const domain=domainOf(e);if(Object.hasOwn(perDomain,domain))perDomain[domain]++;}
  }
  return {completed,seconds,activeDays:days.size,correct,errors,domains:Object.values(perDomain).filter(Boolean).length,perDomain};
}
export function weeklyStats(entries,now=new Date()) {
  const monday=new Date(now);monday.setHours(0,0,0,0);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
  return activityStats(entries.filter(e=>new Date(e.recordedAt)>=monday&&new Date(e.recordedAt)<=now));
}
export const MEDAL_TIERS=[{name:'Bronze',color:'#A56839',reward:1},{name:'Prata',color:'#8293A8',reward:2},{name:'Ouro',color:'#C89A29',reward:3},{name:'Platina',color:'#608F9F',reward:5},{name:'Diamante',color:'#4B92D0',reward:8},{name:'Mestre',color:'#9474C4',reward:13}];
export function medals(entries) {
  const s=activityStats(entries);
  const specs=[
    ['primeiro','Primeiro passo',s.completed.length,[1,3,5,10,20,40],'atividades concluídas'],
    ['asas','Primeiras asas',s.completed.length,[10,25,50,100,250,500],'atividades concluídas'],
    ['horizontes','Novos horizontes',s.domains,[1,2,3,4],'domínios diferentes praticados com conclusão'],
    ['constancia','Constância',s.activeDays,[7,14,30,60,120,240],'dias diferentes de prática'],
    ['dedicacao','Dedicação',Math.floor(s.seconds/60),[60,180,360,720,1500,3000],'minutos de prática ativa'],
    ...['motor','cognitive','sensory','communication'].map((id,i)=>[id,['Coordenação','Mente ativa','Percepção','Comunicação'][i],s.perDomain[id],[10,25,50,100,250,500],'atividades concluídas neste curso'])
  ];
  return specs.map(([id,title,n,targets,unit])=>{
    const achieved=targets.filter(t=>n>=t).length, tier=MEDAL_TIERS[achieved-1];
    return {id,title,n,targets,unit,achieved,value:tier?.name||'A desbloquear',color:tier?.color,subtitle:`${n} / ${targets[Math.min(achieved,targets.length-1)]}`,reward:MEDAL_TIERS.slice(0,achieved).reduce((sum,t)=>sum+t.reward,0)};
  });
}
export function earnedStars(entries){return Math.floor(activityStats(entries).seconds/900)+medals(entries).reduce((n,m)=>n+m.reward,0);}
