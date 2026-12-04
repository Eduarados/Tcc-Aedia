import {readFile,writeFile} from 'node:fs/promises';
const source=await readFile(new URL('../AEDIA/src/content.js',import.meta.url),'utf8');
const {DOMAINS,MODALITIES,courseCategories}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const catalog={};
for(const {id:domain} of DOMAINS)for(let level=1;level<=3;level++)for(const c of courseCategories(level,domain)){
  for(const m of c.tasks?[{value:'PRACTICE',label:'Praticar'}]:MODALITIES){
    const activityId=`${c.id}:${m.value}`;
    catalog[`${domain}:${level}:${activityId}`]={activityId,categoryId:c.id,categoryName:c.name,activityName:c.tasks?c.name:`${c.name} — ${m.label}`,level,domain,modality:m.value,items:Math.min(5,(c.tasks||c.items).length)};
  }
}
await writeFile(new URL('./catalog.json',import.meta.url),JSON.stringify(catalog,null,2)+'\n');
console.log(`${Object.keys(catalog).length} atividades validadas no catálogo do servidor.`);
