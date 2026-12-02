import 'dotenv/config';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import bcrypt from 'bcryptjs';
import {PrismaPg} from '@prisma/adapter-pg';
import {PrismaClient} from '@prisma/client';
if(!process.env.DATABASE_URL)throw Error('Configure DATABASE_URL.');
if(!process.stdin.isTTY)throw Error('Execute em um terminal interativo confiável.');
const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
let muted=false;
const output=new Writable({write(chunk,encoding,callback){if(!muted)process.stdout.write(chunk,encoding);callback();}});
const rl=createInterface({input:process.stdin,output,terminal:true});
async function password(prompt){process.stdout.write(prompt);muted=true;try{return await rl.question('');}finally{muted=false;process.stdout.write('\n');}}
const production=process.env.NODE_ENV==='production';
const emailArg=String(process.argv[3]||'').trim().toLowerCase();
const validEmail=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)&&e.length<=254;
try{
  const action=process.argv[2];
  if(action==='create'){
    if(!validEmail(emailArg))throw Error('Uso: npm run admin -- create email@dominio');
    const name=(await rl.question('Nome do administrador: ')).trim();
    const pw=await password('Senha forte (mínimo 16 caracteres): '), confirmation=await password('Confirme a senha: ');
    if(!name||name.length>120||pw!==confirmation||pw.length<16||Buffer.byteLength(pw)>72)throw Error('Dados inválidos.');
    const birthDate=new Date((await rl.question('Data de nascimento (AAAA-MM-DD): ')).trim()+'T00:00:00Z');
    if(!Number.isFinite(+birthDate)||+birthDate>Date.now()-18*365.25*86400000||+birthDate<Date.now()-121*365.25*86400000)throw Error('Data inválida.');
    // Bootstrap restricted to an operator already holding DB credentials; no public admin registration.
    await prisma.user.create({data:{name,email:emailArg,passwordHash:await bcrypt.hash(pw,12),birthDate,role:'ADMIN',emailVerifiedAt:new Date(),privacyAcceptedAt:new Date(),privacyVersion:'1.4.0'}});
    console.log('Administrador criado.');
  }else{
    if(!['list','approve','approve-test','reject','revoke'].includes(action))throw Error('Uso: npm run admin -- list | approve EMAIL | approve-test EMAIL | reject EMAIL | revoke EMAIL');
    const email=(await rl.question('E-mail do administrador: ')).trim().toLowerCase(),pw=await password('Senha do administrador: ');
    const admin=await prisma.user.findUnique({where:{email}});
    if(!admin||admin.role!=='ADMIN'||!admin.emailVerifiedAt||(production&&admin.isTest)||Buffer.byteLength(pw)>72||!await bcrypt.compare(pw,admin.passwordHash))throw Error('Credenciais inválidas.');
    if(action==='list'){
      const rows=await prisma.professionalVerification.findMany({where:{status:'PENDING',user:{emailVerifiedAt:{not:null}}},select:{profession:true,council:true,registrationRegion:true,registrationNumber:true,user:{select:{name:true,email:true}}},take:100,orderBy:{updatedAt:'asc'}});
      console.table(rows.map(({user,...rest})=>({...user,...rest})));
    }else{
      if(!validEmail(emailArg))throw Error('Informe o e-mail do profissional.');
      const target=await prisma.user.findUnique({where:{email:emailArg},include:{verification:true}});
      if(!target||target.role!=='PROFESSIONAL'||!target.emailVerifiedAt||!target.verification||(production&&target.isTest))throw Error('Profissional não encontrado.');
      const v=target.verification;
      console.log({name:target.name,email:target.email,profession:v.profession,council:v.council,region:v.registrationRegion,registration:v.registrationNumber,status:v.status});
      const status={approve:'APPROVED','approve-test':'APPROVED',reject:'REJECTED',revoke:'REVOKED'}[action];
      if(action==='approve-test'){if(production||!target.isTest||!admin.isTest)throw Error('Permitido apenas com contas fictícias em banco de teste.');if(v.status!=='PENDING')throw Error('Registro não está pendente.');}
      else if(action==='approve'){
        if(target.isTest)throw Error('Para registro fictício, use approve-test.');
        if(v.status!=='PENDING')throw Error('Somente registros pendentes podem ser aprovados.');
        console.log('Consulte o conselho oficial e confirme registro ativo, nome e identidade por um canal independente. Não basta saber o número de registro.');
        if(await rl.question('Digite VERIFIQUEI para declarar que realizou ambas as verificações: ')!=='VERIFIQUEI')throw Error('Operação cancelada.');
      }else if(await rl.question('Digite CONFIRMAR para continuar: ')!=='CONFIRMAR')throw Error('Operação cancelada.');
      await prisma.$transaction(async tx=>{
        if(status==='APPROVED'){
          const duplicate=await tx.professionalVerification.findFirst({where:{userId:{not:target.id},council:v.council,registrationRegion:v.registrationRegion,registrationNumber:v.registrationNumber,status:'APPROVED'}});
          if(duplicate)throw Error('Já existe outro profissional aprovado com esse registro.');
        }
        const result=await tx.professionalVerification.updateMany({where:{userId:target.id,updatedAt:v.updatedAt},data:{status,verifiedBy:admin.id,verifiedAt:new Date()}});
        if(!result.count)throw Error('O registro mudou durante a análise. Revise novamente.');
        if(status!=='APPROVED')await tx.patientLink.updateMany({where:{supporterId:target.id},data:{status:'REJECTED',respondedAt:new Date()}});
      },{isolationLevel:'Serializable'});
      console.log('Situação atualizada:',status);
    }
  }
}catch(e){console.error('Operação não concluída:',e.code||e.message);process.exitCode=1;}
finally{rl.close();await prisma.$disconnect();}
