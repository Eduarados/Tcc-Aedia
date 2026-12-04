const symbols = {'○':'círculo','□':'quadrado','△':'triângulo','◇':'losango','☆':'estrela','＋':'mais','+':'mais','×':'vezes','♥':'coração','←':'esquerda','↑':'cima','→':'direita','↓':'baixo'};
const units = 'zero um dois três quatro cinco seis sete oito nove dez onze doze treze quatorze quinze'.split(' ');
units.push('dezesseis','dezessete','dezoito','dezenove');
const tens = ['','','vinte','trinta','quarenta','cinquenta','sessenta','setenta','oitenta','noventa'];
const hundreds = ['','cento','duzentos','trezentos','quatrocentos','quinhentos','seiscentos','setecentos','oitocentos','novecentos'];
export function spokenNumber(value){
 const n=Number(value);
 if(!Number.isSafeInteger(n)||n<0||n>9999)return String(value);
 if(n<20)return units[n];
 if(n<100)return tens[Math.floor(n/10)]+(n%10?' e '+units[n%10]:'');
 if(n===100)return 'cem';
 if(n<1000)return hundreds[Math.floor(n/100)]+(n%100?' e '+spokenNumber(n%100):'');
 return (n<2000?'mil':spokenNumber(Math.floor(n/1000))+' mil')+(n%1000?(n%1000<100||n%100===0?' e ':' ')+spokenNumber(n%1000):'');
}
export function cleanSpeechText(value){
 let text=String(value??'');
 for(const [symbol,name] of Object.entries(symbols)){
  // Only remove a visual symbol when its own written name follows it; keep real repeated shapes.
  const escaped=symbol==='+'?'\\+':symbol;
  text=text.replace(new RegExp(escaped+'\\s*'+name+'(?![\\p{L}])','giu'),name);
 }
 return text.replace(/[○□△◇☆＋+×♥←↑→↓]/g,c=>' '+symbols[c]+' ')
  .replace(/[^\p{L}\p{N}\p{P}\p{Z}]/gu,' ')
  .replace(/[·•]/g,', ')
  .replace(/\b\d+\b/g,n=>spokenNumber(n))
  .replace(/\s+/g,' ').trim();
}
export function speechOptions(labels){
 return labels.map((value,i)=>{const label=String(value).trim();return `Opção ${spokenNumber(i+1)}, ${/^\d+$/.test(label)?'número ':''}${cleanSpeechText(label)}.`;}).join(' ');
}
export function exerciseGridLayout({width,height,count,scale=1,minWidth=100,minHeight=52,maxColumns=4}){
 const gap=5, rail=48+gap;
 const cols=w=>Math.max(1,Math.min(count||1,maxColumns,Math.floor((w+gap)/(Math.max(48,minWidth*scale)+gap))));
 const rows=Math.max(1,Math.floor((height+gap)/(Math.max(48,minHeight*scale)+gap)));
 let columns=cols(width);
 if(count>columns*rows)columns=cols(Math.max(1,width-2*rail));
 const perPage=Math.max(1,columns*rows);
 return {columns,rows,perPage,pages:Math.max(1,Math.ceil(count/perPage))};
}
export function supportLabels(role){
 if(role==='FAMILY')return {singular:'Familiar',plural:'Familiares',email:'E-mail do familiar',article:'O familiar',to:'ao familiar'};
 if(role==='CAREGIVER')return {singular:'Pessoa assistida',plural:'Pessoas assistidas',email:'E-mail da pessoa assistida',article:'A pessoa assistida',to:'à pessoa assistida'};
 return {singular:'Paciente',plural:'Pacientes',email:'E-mail do paciente',article:'O paciente',to:'ao paciente'};
}
