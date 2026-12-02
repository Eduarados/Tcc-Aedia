import "dotenv/config";
import { randomInt, createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import { rateLimit } from "./security.js";
import { validateEntry, totalsFor } from "./progress.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const PORT = Number(process.env.PORT || 3333);
const JWT_SECRET = process.env.JWT_SECRET;
const production = process.env.NODE_ENV === "production";
const connectionString = process.env.DATABASE_URL;

if (!connectionString || connectionString.includes("COLE_AQUI")) {
  throw new Error("Preencha DATABASE_URL em server/.env com a connection string do projeto Neon antes de iniciar a API.");
}
if (!JWT_SECRET || Buffer.byteLength(JWT_SECRET) < 32) throw new Error("Defina JWT_SECRET aleatório de pelo menos 32 bytes.");
if (production && (!process.env.RESEND_API_KEY || !process.env.RESET_EMAIL_FROM)) throw new Error("Configure o envio de e-mail antes de iniciar em produção.");

const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 20000, idleTimeoutMillis: 10000, max: 4, enableChannelBinding: true });
const prisma = new PrismaClient({ adapter });
const app = express();

app.disable("x-powered-by");
if (process.env.TRUST_PROXY_HOPS) {
  const hops = Number(process.env.TRUST_PROXY_HOPS);
  if (!Number.isInteger(hops) || hops < 1 || hops > 5) throw new Error("TRUST_PROXY_HOPS inválido");
  app.set("trust proxy", hops);
}
app.use((req,res,next)=>{
  res.set({"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer"});
  if (production && !req.secure && req.path !== "/health") return res.status(403).json({message:"HTTPS obrigatório."});
  next();
});
app.use(rateLimit(300,60000));
app.use(express.json({ limit: "1mb" }));

const ROLES = new Set(["PATIENT", "FAMILY", "CAREGIVER", "PROFESSIONAL"]);
function ageFromDate(date){if(!date)return null;const d=new Date(date),n=new Date();return n.getUTCFullYear()-d.getUTCFullYear()-((n.getUTCMonth()<d.getUTCMonth()||(n.getUTCMonth()===d.getUTCMonth()&&n.getUTCDate()<d.getUTCDate()))?1:0);}
const safeUser = user => ({id:user.id,name:user.name,email:user.email,role:user.role,birthDate:user.birthDate,age:ageFromDate(user.birthDate),avatar:user.avatar,settings:user.settings,createdAt:user.createdAt,privacyAcceptedAt:user.privacyAcceptedAt,privacyVersion:user.privacyVersion,emailVerified:!!user.emailVerifiedAt,professionalStatus:user.verification?.status||null});
function parseBirthDate(input){
 const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(input||""));if(!m)return null;
 const d=Number(m[1]),mo=Number(m[2]),y=Number(m[3]);const date=new Date(Date.UTC(y,mo-1,d)),now=new Date();
 if(date.getUTCFullYear()!==y||date.getUTCMonth()!==mo-1||date.getUTCDate()!==d||date>now)return null;
 const age=now.getUTCFullYear()-y-((now.getUTCMonth()<mo-1||(now.getUTCMonth()===mo-1&&now.getUTCDate()<d))?1:0);
 return age>=0&&age<=120?{date,age}:null;
}
const validEmail=email=>typeof email==="string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254;
const domains=new Set(["motor","cognitive","sensory","communication"]);
const resetDigest=(id,code)=>createHmac("sha256",JWT_SECRET).update(`${id}:${code}`).digest("hex");

async function createToken(user) {
  const session=await prisma.session.create({data:{userId:user.id,expiresAt:new Date(Date.now()+7*86400000)}});
  return jwt.sign({sub:user.id,role:user.role,ver:user.authVersion},JWT_SECRET,{expiresIn:"7d",algorithm:"HS256",issuer:"aedia-api",audience:"aedia-mobile",jwtid:session.id});
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ message: "Faça login para continuar." });
  try {
    const payload = jwt.verify(token, JWT_SECRET,{algorithms:["HS256"],issuer:"aedia-api",audience:"aedia-mobile"});
    if(typeof payload.jti!=="string"||typeof payload.sub!=="string")return res.status(401).json({message:"Sessão inválida."});
    const session=await prisma.session.findUnique({where:{id:payload.jti},select:{userId:true,expiresAt:true,user:{select:{role:true,authVersion:true,emailVerifiedAt:true,isTest:true,verification:{select:{status:true}}}}}});
    const current=session?.user;
    if(!current||session.userId!==payload.sub||session.expiresAt<=new Date()||!current.emailVerifiedAt||current.role==="ADMIN"||(production&&current.isTest)||current.authVersion!==payload.ver)return res.status(401).json({message:"Sessão expirada. Faça login novamente."});
    req.auth={id:payload.sub,role:current.role,sessionId:payload.jti};
    if(current.role==="PROFESSIONAL" && current.verification?.status!=="APPROVED" && !["/api/auth/me","/api/profile","/api/settings","/api/privacy/export","/api/privacy/delete","/api/professional/verification","/api/auth/logout"].includes(req.path)) return res.status(403).json({message:"Aguarde a verificação do registro profissional."});
    return next();
  } catch(error) {
    if(["JsonWebTokenError","TokenExpiredError","NotBeforeError"].includes(error.name))return res.status(401).json({message:"Sua sessão expirou. Faça login novamente."});
    return next(error);
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function canSeePatient(userId, role, patientId) {
  if (role === "PATIENT" && userId === patientId) return true;
  const link = await prisma.patientLink.findFirst({
    where: { patientId, supporterId: userId, status: "APPROVED" },
    select: { id: true },
  });
  return Boolean(link);
}

// Caixa de avisos temporária. A entrega push é uma tentativa, não confirmação de leitura.
async function dispatchPush(notification) {
  const tokens = await prisma.pushToken.findMany({where:{session:{userId:notification.recipientId,expiresAt:{gt:new Date()}}},take:20});
  if(!tokens.length) return true;
  const result=await fetch("https://exp.host/--/api/v2/push/send",{method:"POST",headers:{"Content-Type":"application/json",...(process.env.EXPO_ACCESS_TOKEN?{Authorization:`Bearer ${process.env.EXPO_ACCESS_TOKEN}`}:{})},body:JSON.stringify(tokens.map(t=>({to:t.expoPushToken,title:"A.E.D.I.A.",body:"Você tem uma nova atualização. Abra o aplicativo para consultar.",channelId:"aedia-updates",data:{notificationId:notification.id}}))),signal:AbortSignal.timeout(10000)});
  if(!result.ok) throw Error("Push indisponível");
  const body=await result.json();
  if(!Array.isArray(body.data)||body.data.length!==tokens.length) throw Error("Resposta push inválida");
  const invalid=body.data.flatMap((ticket,i)=>ticket?.details?.error==="DeviceNotRegistered"?[tokens[i].expoPushToken]:[]);
  if(invalid.length) await prisma.pushToken.deleteMany({where:{expoPushToken:{in:invalid}}});
  return body.data.every(t=>t.status==="ok"||t.details?.error==="DeviceNotRegistered");
}
let pushRunning=false;
async function runPushQueue(){if(pushRunning)return;pushRunning=true;try{const now=new Date();
    const jobs=await prisma.notification.findMany({where:{pushSentAt:null,pushAttempts:{lt:5},nextPushAt:{lte:now}},orderBy:{createdAt:"asc"},take:50});
    for(const job of jobs){
      const claim=await prisma.notification.updateMany({where:{id:job.id,pushAttempts:job.pushAttempts,pushSentAt:null},data:{pushAttempts:{increment:1},nextPushAt:new Date(+now+30*60000)}});
      if(!claim.count)continue;
      const allowed=await prisma.patientLink.findFirst({where:{patientId:job.patientId,supporterId:job.recipientId,status:"APPROVED"},select:{supporter:{select:{settings:true}}}});
      if(!allowed||allowed.supporter.settings?.[job.type==="ABSENCE"?"notifyAbsence":"notifyCompletion"]===false){await prisma.notification.deleteMany({where:{id:job.id}});continue;}
      try{if(await dispatchPush(job))await prisma.notification.updateMany({where:{id:job.id},data:{pushSentAt:new Date()}});}catch{console.warn("Falha temporária no envio de aviso.");}
    }
  }catch(error){console.warn("Falha no processamento de avisos:",error.code||error.name);}finally{pushRunning=false;}}
let maintenanceRunning=false;
async function runMaintenance(){
  if(maintenanceRunning)return;maintenanceRunning=true;
  try{
    const now=new Date(),day=86400000;
    await prisma.notification.deleteMany({where:{createdAt:{lt:new Date(+now-30*day)}}});
    await prisma.session.deleteMany({where:{expiresAt:{lte:now}}});
    await prisma.user.deleteMany({where:{emailVerifiedAt:null,createdAt:{lt:new Date(+now-day)},isTest:false}});
    await prisma.user.updateMany({where:{resetExpires:{lt:now}},data:{resetHash:null,resetExpires:null,resetAttempts:0}});
    const links=await prisma.patientLink.findMany({where:{status:"APPROVED",patient:{stats:{is:{lastCompletedAt:{lte:new Date(+now-day),gt:new Date(+now-4*day)}}}},supporter:{role:{in:["FAMILY","CAREGIVER"]}}},select:{patientId:true,supporterId:true,patient:{select:{name:true,stats:{select:{lastCompletedAt:true}}}},supporter:{select:{settings:true}}}});
    const alerts=links.filter(l=>l.supporter.settings?.notifyAbsence!==false).map(l=>{const baseline=l.patient.stats.lastCompletedAt,n=Math.floor((+now-+baseline)/day);return {dedupeKey:`absence:${l.patientId}:${l.supporterId}:${+baseline}:${n}`,recipientId:l.supporterId,patientId:l.patientId,type:"ABSENCE",absenceDays:n};});
    if(alerts.length)await prisma.notification.createMany({data:alerts,skipDuplicates:true});
    await runPushQueue();
  }catch(error){console.warn("Falha na manutenção:",error.code||error.name);}finally{maintenanceRunning=false;}
}

app.get("/health", async (_req, res) => { try { await prisma.$queryRaw`SELECT 1`; res.json({ok: true, database: "connected"}); } catch { res.status(503).json({ok: false, database: "unavailable"}); } });

const authLimit=rateLimit(25,15*60000);
const emailLimit=rateLimit(10,15*60000,req=>String(req.body?.email||"").trim().toLowerCase().slice(0,254));
const validPassword=p=>typeof p==="string"&&p.length>=8&&Buffer.byteLength(p,"utf8")<=72;
const validNewPassword=p=>validPassword(p)&&p.length>=12;
const DUMMY_HASH="$2b$12$mqPdf/aKi7qSoKKKE3pFbegq7yHzc9j95JheD4wvmYbiN.KUp1uOy";
const emailReady=()=>!!(process.env.RESEND_API_KEY&&process.env.RESET_EMAIL_FROM);
async function sendEmail(email,subject,text){
  const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,"Content-Type":"application/json"},body:JSON.stringify({from:process.env.RESET_EMAIL_FROM,to:[email],subject,text}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error("Falha de envio");
}
const verifyDigest=(id,code)=>createHmac("sha256",JWT_SECRET).update(`verify:${id}:${code}`).digest("hex");
async function sendVerification(user){
  const code=String(randomInt(0,1000000)).padStart(6,"0"),hash=verifyDigest(user.id,code),now=new Date();
  const claimed=await prisma.user.updateMany({where:{id:user.id,emailVerifiedAt:null,OR:[{verifySentAt:null},{verifySentAt:{lt:new Date(+now-60000)}}]},data:{verifyHash:hash,verifyExpires:new Date(+now+15*60000),verifyAttempts:0,verifySentAt:now}});
  if(!claimed.count)return;
  try{await sendEmail(user.email,"Confirmação de e-mail A.E.D.I.A.",`Seu código é ${code}. Expira em 15 minutos. Se não solicitou, ignore.`);}catch{await prisma.user.updateMany({where:{id:user.id,verifyHash:hash},data:{verifyHash:null,verifyExpires:null,verifySentAt:null}});throw Error("Falha de envio");}
}
const professions={"Medicina":"CRM","Fonoaudiologia":"CRFa","Fisioterapia":"CREFITO","Terapia ocupacional":"CREFITO","Psicologia":"CRP","Enfermagem":"COREN"};
function professionalData(body){
  const profession=body?.profession,registrationNumber=String(body?.registrationNumber||"").trim().toUpperCase(),registrationRegion=String(body?.registrationRegion||"").trim().toUpperCase();
  if(!Object.hasOwn(professions,profession)||!(/^[A-Z0-9-]{1,24}$/).test(registrationNumber)||!(/^[A-Z0-9-]{1,12}$/).test(registrationRegion))return null;
  return {profession,council:professions[profession],registrationNumber,registrationRegion};
}
app.post("/api/auth/register",authLimit,emailLimit,asyncRoute(async(req,res)=>{
  const {name,birthDate,email,password,role,privacyAccepted}=req.body||{};
  const normalizedEmail=typeof email==="string"?email.trim().toLowerCase():"";
  const birth=parseBirthDate(birthDate);
  if(typeof name!=="string"||!name.trim()||name.length>120||!validEmail(normalizedEmail)||!validNewPassword(password)||!ROLES.has(role)||!birth||birth.age<18||privacyAccepted!==true)return res.status(400).json({message:"Confira os dados. Cadastro apenas para maiores de 18 anos; senha com pelo menos 12 caracteres e até 72 bytes; aceite o aviso de privacidade."});
  const professional=role==="PROFESSIONAL"?professionalData(req.body):null;
  if(role==="PROFESSIONAL"&&!professional)return res.status(400).json({message:"Informe profissão, registro e região do conselho."});
  if(!emailReady())return res.status(503).json({message:"Confirmação de e-mail indisponível. Contate o responsável pelo aplicativo."});
  let user=await prisma.user.findUnique({where:{email:normalizedEmail}});
  if(!user){user=await prisma.user.create({data:{name:name.trim(),birthDate:birth.date,email:normalizedEmail,passwordHash:await bcrypt.hash(password,12),role,privacyAcceptedAt:new Date(),privacyVersion:"1.4.0",...(professional?{verification:{create:professional}}:{})}});}
  else if(user.emailVerifiedAt||!await bcrypt.compare(password,user.passwordHash))return res.status(409).json({message:"Não foi possível criar a conta. Se já cadastrou, entre ou recupere a senha."});
  try{await sendVerification(user);}catch{return res.status(503).json({message:"Não foi possível enviar o código. Tente novamente."});}
  return res.status(202).json({verificationRequired:true});
}));
app.post("/api/auth/verify",authLimit,emailLimit,asyncRoute(async(req,res)=>{
  const email=String(req.body?.email||"").trim().toLowerCase(),code=String(req.body?.code||""),password=req.body?.password;
  const invalid=()=>res.status(400).json({message:"Código inválido ou expirado."});
  if(!validEmail(email)||!validPassword(password)||!/^\d{6}$/.test(code))return invalid();
  const user=await prisma.user.findUnique({where:{email}});
  if(!user||user.emailVerifiedAt||!user.verifyHash||user.verifyAttempts>=5||!user.verifyExpires||user.verifyExpires<new Date()||!await bcrypt.compare(password,user.passwordHash))return invalid();
  const digest=verifyDigest(user.id,code);
  if(!timingSafeEqual(Buffer.from(user.verifyHash,"hex"),Buffer.from(digest,"hex"))){await prisma.user.updateMany({where:{id:user.id,verifyHash:user.verifyHash},data:{verifyAttempts:{increment:1}}});return invalid();}
  const result=await prisma.user.updateMany({where:{id:user.id,verifyHash:digest,verifyAttempts:{lt:5},verifyExpires:{gt:new Date()},emailVerifiedAt:null},data:{emailVerifiedAt:new Date(),verifyHash:null,verifyExpires:null,verifyAttempts:0}});
  if(!result.count)return invalid();return res.json({message:"E-mail confirmado. Faça login."});
}));
app.post("/api/auth/login",authLimit,emailLimit,asyncRoute(async(req,res)=>{
  const {email,password,role}=req.body||{};
  if(typeof email!=="string"||!validPassword(password))return res.status(400).json({message:"Informe e-mail e senha."});
  const user=await prisma.user.findUnique({where:{email:email.trim().toLowerCase()},include:{verification:true}});
  const passwordMatches=await bcrypt.compare(password,user?.passwordHash||DUMMY_HASH);
  if(!user||!passwordMatches||user.role==="ADMIN"||(production&&user.isTest))return res.status(401).json({message:"E-mail ou senha incorretos."});
  if(role&&!(role==="SUPPORT_GROUP"?["FAMILY","CAREGIVER"].includes(user.role):user.role===role))return res.status(403).json({message:"O perfil selecionado não corresponde a este cadastro."});
  if(!user.emailVerifiedAt){if(!emailReady())return res.status(503).json({message:"Confirmação de e-mail indisponível."});try{await sendVerification(user);}catch{return res.status(503).json({message:"Não foi possível enviar o código."});}return res.json({verificationRequired:true});}
  return res.json({token:await createToken(user),user:safeUser(user)});
}));

app.post("/api/auth/forgot",authLimit,emailLimit,asyncRoute(async(req,res)=>{
 if(!process.env.RESEND_API_KEY||!process.env.RESET_EMAIL_FROM)return res.status(503).json({message:"Recuperação por e-mail indisponível."});
 const email=String(req.body?.email||"").trim().toLowerCase();
 const user=validEmail(email)?await prisma.user.findUnique({where:{email}}):null;
 const generic={message:"Se o e-mail estiver cadastrado, você receberá um código de recuperação."};
 if(!user?.emailVerifiedAt||user.role==="ADMIN"||(production&&user.isTest)||user.resetSentAt&&Date.now()-user.resetSentAt.getTime()<60000)return res.json(generic);
 const code=String(randomInt(0,1000000)).padStart(6,"0");const hash=resetDigest(user.id,code);
 const claimed=await prisma.user.updateMany({where:{id:user.id,OR:[{resetSentAt:null},{resetSentAt:{lt:new Date(Date.now()-60000)}}]},data:{resetHash:hash,resetExpires:new Date(Date.now()+15*60000),resetAttempts:0,resetSentAt:new Date()}});if(!claimed.count)return res.json(generic);
 try{const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,"Content-Type":"application/json"},body:JSON.stringify({from:process.env.RESET_EMAIL_FROM,to:[email],subject:"Recuperação de senha A.E.D.I.A.",text:`Seu código é ${code}. Expira em 15 minutos. Se não solicitou a recuperação, ignore esta mensagem.`}),signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error("Falha de envio");}catch{await prisma.user.updateMany({where:{id:user.id,resetHash:hash},data:{resetHash:null,resetExpires:null,resetSentAt:null}});console.warn("Falha ao enviar e-mail de recuperação.");}
 return res.json(generic);
}));
app.post("/api/auth/reset",authLimit,emailLimit,asyncRoute(async(req,res)=>{
 const email=String(req.body?.email||"").trim().toLowerCase(),code=String(req.body?.code||""),password=req.body?.password;
 if(!validEmail(email)||!/^\d{6}$/.test(code)||!validNewPassword(password))return res.status(400).json({message:"Confira o e-mail, código e senha (mínimo 12 caracteres, máximo 72 bytes)."});
 const user=await prisma.user.findUnique({where:{email}});const invalid=()=>res.status(400).json({message:"Código inválido ou expirado."});
 if(!user?.emailVerifiedAt||user.role==="ADMIN"||(production&&user.isTest)||!user.resetHash||!user.resetExpires||user.resetExpires<new Date()||user.resetAttempts>=5)return invalid();
 const digest=resetDigest(user.id,code);
 if(!timingSafeEqual(Buffer.from(user.resetHash,"hex"),Buffer.from(digest,"hex"))){await prisma.user.updateMany({where:{id:user.id,resetHash:user.resetHash},data:{resetAttempts:{increment:1}}});return invalid();}
 const passwordHash=await bcrypt.hash(password,12);const result=await prisma.$transaction(async tx=>{const r=await tx.user.updateMany({where:{id:user.id,resetHash:digest,resetAttempts:{lt:5},resetExpires:{gt:new Date()}},data:{passwordHash,authVersion:{increment:1},resetHash:null,resetExpires:null,resetAttempts:0}});if(r.count)await tx.session.deleteMany({where:{userId:user.id}});return r;});if(result.count!==1)return invalid();return res.json({message:"Senha alterada. Faça login novamente."});
}));
app.get("/api/auth/me", authenticate, asyncRoute(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth.id },include:{verification:true} });
  if (!user) return res.status(404).json({ message: "Usuário não encontrado." });
  return res.json({ user: safeUser(user) });
}));

app.post("/api/auth/logout",authenticate,asyncRoute(async(req,res)=>{
  await prisma.session.deleteMany({where:{id:req.auth.sessionId,userId:req.auth.id}});return res.json({ok:true});
}));
app.get("/api/professional/verification",authenticate,asyncRoute(async(req,res)=>{
  if(req.auth.role!=="PROFESSIONAL")return res.status(403).json({message:"Perfil inválido."});
  const v=await prisma.professionalVerification.findUnique({where:{userId:req.auth.id},select:{profession:true,council:true,registrationNumber:true,registrationRegion:true,status:true,verifiedAt:true}});res.json({verification:v});
}));
app.patch("/api/professional/verification",authenticate,asyncRoute(async(req,res)=>{
  if(req.auth.role!=="PROFESSIONAL")return res.status(403).json({message:"Perfil inválido."});
  const data=professionalData(req.body);if(!data)return res.status(400).json({message:"Confira o registro profissional."});
  await prisma.$transaction(async tx=>{await tx.professionalVerification.upsert({where:{userId:req.auth.id},create:{userId:req.auth.id,...data},update:{...data,status:"PENDING",verifiedAt:null,verifiedBy:null}});await tx.patientLink.updateMany({where:{supporterId:req.auth.id},data:{status:"REJECTED",respondedAt:new Date()}});});res.json({message:"Registro enviado para análise."});
}));
app.post("/api/privacy/export",authenticate,authLimit,asyncRoute(async(req,res)=>{
  const user=await prisma.user.findUnique({where:{id:req.auth.id},include:{verification:true}});
  if(!validPassword(req.body?.password)||!await bcrypt.compare(req.body.password,user.passwordHash))return res.status(403).json({message:"Senha incorreta."});
  const id=user.id;const [progress,links,notifications,recommendations,verification]=await Promise.all([prisma.progressEntry.findMany({where:{patientId:id},omit:{sequence:true}}),prisma.patientLink.findMany({where:{OR:[{patientId:id},{supporterId:id}]},select:{id:true,patientId:true,supporterId:true,status:true,createdAt:true,respondedAt:true}}),prisma.notification.findMany({where:{recipientId:id},select:{type:true,activityName:true,absenceDays:true,createdAt:true,readAt:true}}),prisma.recommendation.findMany({where:{OR:[{patientId:id},{professionalId:id}]}}),prisma.professionalVerification.findUnique({where:{userId:id},select:{profession:true,council:true,registrationNumber:true,registrationRegion:true,status:true,verifiedAt:true}})]);
  const stats=await prisma.patientStats.findUnique({where:{patientId:id}});res.json({exportedAt:new Date(),profile:safeUser(user),progress,links,notifications,recommendations,verification,stats:stats?{...stats,durationSeconds:Number(stats.durationSeconds)}:null});
}));
app.post("/api/privacy/delete",authenticate,authLimit,asyncRoute(async(req,res)=>{
  const user=await prisma.user.findUnique({where:{id:req.auth.id}});
  if(req.body?.confirm!==true||!validPassword(req.body?.password)||!await bcrypt.compare(req.body.password,user.passwordHash))return res.status(403).json({message:"Confirme a exclusão e a senha."});
  await prisma.user.delete({where:{id:user.id}});res.json({deleted:true});
}));
app.patch("/api/profile", authenticate, asyncRoute(async (req,res) => {
  const {name, avatar} = req.body || {};
  if(typeof name!=="string"||!name.trim()||name.length>120)return res.status(400).json({message:"Informe um nome válido."});
  const data={name:name.trim()};
  if(avatar!==undefined){if(avatar!==null&&(typeof avatar!=="string"||avatar.length>160000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(avatar)))return res.status(400).json({message:"Foto inválida ou muito grande."});data.avatar=avatar;}
  const user=await prisma.$transaction(async tx=>{
    const previous=await tx.user.findUnique({where:{id:req.auth.id},select:{name:true,role:true}});
    if(previous.role==="PROFESSIONAL"&&previous.name!==data.name){await tx.professionalVerification.updateMany({where:{userId:req.auth.id},data:{status:"PENDING",verifiedAt:null,verifiedBy:null}});await tx.patientLink.updateMany({where:{supporterId:req.auth.id},data:{status:"REJECTED",respondedAt:new Date()}});}
    return tx.user.update({where:{id:req.auth.id},data,include:{verification:true}});
  });
  res.json({user: safeUser(user)});
}));

app.patch("/api/settings", authenticate, asyncRoute(async (req, res) => {
  const incoming = req.body?.settings;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return res.status(400).json({ message: "Configurações inválidas." });
  const allowed = ["highContrast", "darkMode", "speechEnabled", "remindersEnabled", "notifyAbsence", "notifyCompletion", "readInstructions", "voiceFeedback", "showAudioText", "motorGrid", "leftHand", "preventRepeat", "reducedMotion", "readAnswers"];
  const settings = Object.fromEntries(allowed.filter((key) => typeof incoming[key] === "boolean").map((key) => [key, incoming[key]]));
  if (typeof incoming.textScale === "number" && Number.isFinite(incoming.textScale)) settings.textScale = Math.max(1, Math.min(2, incoming.textScale));
  if(typeof incoming.speechRate==="number")settings.speechRate=Math.max(0.6,Math.min(1,incoming.speechRate));
  for(const [key,options] of Object.entries({weeklyGoal:[0,15,30,45,60,90,120,180],weeklyActivities:[0,2,5,10,15,20,30],weeklyDays:[0,1,2,3,4,5,6,7]}))if(options.includes(incoming[key]))settings[key]=incoming[key];
  const current = await prisma.user.findUnique({where: {id: req.auth.id}, select: {settings: true}});
  const user = await prisma.user.update({ where: { id: req.auth.id }, data: { settings: {...(current?.settings || {}), ...settings} } });
  return res.json({ settings: user.settings });
}));

app.post("/api/push-token", authenticate, asyncRoute(async (req, res) => {
  const expoPushToken = String(req.body?.expoPushToken || "").trim();
  if (expoPushToken.length>200 || !/^Expo(nent)?PushToken\[[^\]]+\]$/.test(expoPushToken)) return res.status(400).json({ message: "Token de notificação inválido." });
  if (!["FAMILY", "CAREGIVER"].includes(req.auth.role)) return res.status(403).json({ message: "Somente familiares e cuidadores recebem notificações de acompanhamento." });
  const pushToken = await prisma.pushToken.upsert({
    where: { expoPushToken },
    update: { sessionId:req.auth.sessionId },
    create: { expoPushToken,sessionId:req.auth.sessionId },
  });
  return res.status(201).json({ registered: true, id: pushToken.id });
}));

app.delete("/api/push-token", authenticate, asyncRoute(async (req, res) => {
  const expoPushToken = String(req.body?.expoPushToken || "").trim();
  if (!expoPushToken) return res.status(400).json({ message: "Informe o token do dispositivo." });
  await prisma.pushToken.deleteMany({ where: { expoPushToken,sessionId:req.auth.sessionId } });
  return res.json({ removed: true });
}));

app.get("/api/links", authenticate, asyncRoute(async (req, res) => {
  const where = req.auth.role === "PATIENT" ? { patientId: req.auth.id } : { supporterId: req.auth.id };
  const links = await prisma.patientLink.findMany({
    where,
    include: {
      patient: { select: { id: true, name: true, avatar: true, role: true } },
      supporter: { select: { id: true, name: true, avatar: true, role: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json({links:links.map(link=>req.auth.role!=="PATIENT"&&link.status!=="APPROVED"?{...link,patient:{id:link.patientId,name:"Paciente",role:"PATIENT",avatar:null}}:link)});
}));

app.post("/api/links", authenticate, rateLimit(20,60*60000,req=>req.auth.id), asyncRoute(async (req, res) => {
  if (req.auth.role === "PATIENT") return res.status(403).json({ message: "Somente familiares, cuidadores e profissionais podem solicitar acompanhamento." });
  const email = String(req.body?.patientEmail || "").trim().toLowerCase();
  if (!email) return res.status(400).json({ message: "Informe o e-mail do paciente." });
  const patient = await prisma.user.findUnique({ where: { email } });
  if (!patient || !patient.emailVerifiedAt || patient.role !== "PATIENT") return res.status(201).json({ message: "Se houver uma conta elegível, a solicitação será registrada." });
  if (patient.id === req.auth.id) return res.status(400).json({ message: "Não é possível solicitar acompanhamento da própria conta." });
  const link = await prisma.patientLink.upsert({
    where: { patientId_supporterId: { patientId: patient.id, supporterId: req.auth.id } },
    update: {},
    create: { patientId: patient.id, supporterId: req.auth.id, status: "PENDING" },
  });
  if(link.status==="REJECTED"&&link.respondedAt&&Date.now()-+link.respondedAt>=86400000){const reopened=await prisma.patientLink.update({where:{id:link.id},data:{status:"PENDING",respondedAt:null}});return res.status(201).json({link:reopened});}
  return res.status(201).json({ link });
}));

app.patch("/api/links/:id", authenticate, asyncRoute(async (req, res) => {
  if (req.auth.role !== "PATIENT") return res.status(403).json({ message: "Somente o paciente pode autorizar ou recusar o acompanhamento." });
  const approved = req.body?.approved;
  if (typeof approved !== "boolean") return res.status(400).json({ message: "Informe se a solicitação será autorizada." });
  const link = await prisma.patientLink.findFirst({ where: { id: req.params.id, patientId: req.auth.id } });
  if (!link) return res.status(404).json({ message: "Solicitação não encontrada." });
  if(approved){const supporter=await prisma.user.findUnique({where:{id:link.supporterId},select:{role:true,emailVerifiedAt:true,verification:{select:{status:true}}}});if(!supporter?.emailVerifiedAt||(supporter.role==="PROFESSIONAL"&&supporter.verification?.status!=="APPROVED"))return res.status(403).json({message:"Responsável não autorizado."});}
  const updated = await prisma.patientLink.update({
    where: { id: link.id },
    data: { status: approved ? "APPROVED" : "REJECTED", respondedAt: new Date() },
  });
  if(!approved)await prisma.notification.deleteMany({where:{patientId:req.auth.id,recipientId:link.supporterId}});
  return res.json({ link: updated });
}));

app.post("/api/progress/sync",authenticate,asyncRoute(async(req,res)=>{
  if(req.auth.role!=="PATIENT")return res.status(403).json({message:"Somente pacientes podem sincronizar."});
  const entries=req.body?.entries;
  if(!Array.isArray(entries)||entries.length>100)return res.status(400).json({message:"Envie até 100 registros."});
  const clean=entries.map(e=>validateEntry(e,req.auth.id));
  if(clean.some(e=>!e))return res.status(400).json({message:"Registro de atividade inválido."});
  await prisma.$transaction(async tx=>{
    // Serializa a contabilização por paciente. Não depende de dados de outros usuários.
    await tx.patientStats.upsert({where:{patientId:req.auth.id},create:{patientId:req.auth.id},update:{}});
    await tx.$queryRaw`SELECT "patientId" FROM "PatientStats" WHERE "patientId"=${req.auth.id} FOR UPDATE`;
    const inserted=await tx.progressEntry.createManyAndReturn({data:clean,skipDuplicates:true});
    if(!inserted.length)return;
    const totals=totalsFor(inserted);
    const days=totals.days.length?await tx.patientPracticeDay.createMany({data:totals.days.map(day=>({patientId:req.auth.id,day})),skipDuplicates:true}):{count:0};
    const previous=await tx.patientStats.findUnique({where:{patientId:req.auth.id},select:{lastCompletedAt:true}});
    const increments=Object.fromEntries(Object.entries(totals.counts).map(([k,v])=>[k,{increment:k==="durationSeconds"?BigInt(v):v}]));
    await tx.patientStats.update({where:{patientId:req.auth.id},data:{...increments,activeDays:{increment:days.count},...(totals.lastCompletedAt&&(!previous.lastCompletedAt||totals.lastCompletedAt>previous.lastCompletedAt)?{lastCompletedAt:totals.lastCompletedAt}:{})}});
    const completed=inserted.filter(e=>e.completed && +new Date()-+e.recordedAt<30*86400000);
    if(completed.length){
      const supporters=await tx.patientLink.findMany({where:{patientId:req.auth.id,status:"APPROVED",supporter:{role:{in:["FAMILY","CAREGIVER"]}}},select:{supporterId:true,supporter:{select:{settings:true}}}});
      const alerts=completed.flatMap(e=>supporters.filter(l=>l.supporter.settings?.notifyCompletion!==false).map(l=>({dedupeKey:`completed:${e.id}:${l.supporterId}`,recipientId:l.supporterId,patientId:req.auth.id,type:"COMPLETED",activityName:e.activityName})));
      if(alerts.length)await tx.notification.createMany({data:alerts,skipDuplicates:true});
    }
  },{timeout:20000});
  if(clean.some(e=>e.completed))void runPushQueue();
  return res.json({acceptedClientIds:clean.map(e=>e.clientId)});
}));
app.get("/api/progress/:patientId",authenticate,asyncRoute(async(req,res)=>{
  const patientId=req.params.patientId;
  if(!await canSeePatient(req.auth.id,req.auth.role,patientId))return res.status(403).json({message:"Sem autorização."});
  const cursor=typeof req.query.cursor==="string"?req.query.cursor:null;
  if(cursor){const owner=await prisma.progressEntry.findFirst({where:{id:cursor,patientId},select:{id:true}});if(!owner)return res.status(400).json({message:"Cursor inválido."});}
  const [rows,stats]=await Promise.all([prisma.progressEntry.findMany({where:{patientId},orderBy:{sequence:"asc"},omit:{sequence:true},take:501,...(cursor?{cursor:{id:cursor},skip:1}:{})}),prisma.patientStats.findUnique({where:{patientId}})]);
  const progress=rows.slice(0,500);res.json({progress,nextCursor:rows.length>500?progress.at(-1).id:null,stats:stats?{...stats,durationSeconds:Number(stats.durationSeconds)}:null});
}));

app.get("/api/recommendations/:patientId",authenticate,asyncRoute(async(req,res)=>{
 const patientId=req.params.patientId;if(!await canSeePatient(req.auth.id,req.auth.role,patientId))return res.status(403).json({message:"Sem autorização."});
 const rows=await prisma.recommendation.findMany({where:{patientId},orderBy:{createdAt:"desc"},take:50});
 const authorized=await prisma.patientLink.findMany({where:{patientId,status:"APPROVED",supporter:{role:"PROFESSIONAL"}},select:{supporterId:true,supporter:{select:{name:true}}}});
 const names=new Map(authorized.map(x=>[x.supporterId,x.supporter.name]));res.json({recommendations:rows.filter(r=>names.has(r.professionalId)).map(r=>({...r,professionalName:names.get(r.professionalId)}))});
}));
app.post("/api/recommendations/:patientId",authenticate,asyncRoute(async(req,res)=>{
 const patientId=req.params.patientId;if(req.auth.role!=="PROFESSIONAL"||!await canSeePatient(req.auth.id,req.auth.role,patientId))return res.status(403).json({message:"Sem autorização."});
 const {domain,level}=req.body||{};if(!domains.has(domain)||![1,2,3].includes(level))return res.status(400).json({message:"Selecione curso e nível."});
 const row=await prisma.recommendation.create({data:{patientId,professionalId:req.auth.id,domain,level}});res.status(201).json({recommendation:row});
}));
app.get("/api/notifications", authenticate, asyncRoute(async (req, res) => {
  if (!["FAMILY", "CAREGIVER"].includes(req.auth.role)) return res.status(403).json({ message: "Notificações de acompanhamento são destinadas a familiares e cuidadores." });
  const notifications = await prisma.notification.findMany({
    where: { recipientId: req.auth.id, createdAt:{gte:new Date(Date.now()-30*86400000)} },
    include:{patient:{select:{name:true}}},
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return res.json({notifications:notifications.map(n=>({id:n.id,type:n.type,createdAt:n.createdAt,readAt:n.readAt,title:n.type==="ABSENCE"?"Paciente sem atividade":"Exercício concluído",message:n.type==="ABSENCE"?`${n.patient.name} está há ${n.absenceDays} dia(s) sem concluir exercícios. Aviso ${n.absenceDays} de 3.`:`O paciente concluiu: ${n.activityName}.`}))});
}));

app.patch("/api/notifications/:id/read", authenticate, asyncRoute(async (req, res) => {
  const notification = await prisma.notification.findFirst({ where: { id: req.params.id, recipientId: req.auth.id } });
  if (!notification) return res.status(404).json({ message: "Notificação não encontrada." });
  const updated = await prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } });
  return res.json({ notification: updated });
}));

app.use((error, _req, res, _next) => {
  console.error("Erro da API:",error.code||error.name);
  if(error.status===400||error.status===413)return res.status(error.status).json({message:"Requisição inválida ou muito grande."});
  if (error.code === "P2002") return res.status(409).json({ message: "Este registro já existe." });
  return res.status(500).json({ message: "Ocorreu um erro no servidor. Tente novamente." });
});

try {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  await prisma.patientStats.count();
  if(production&&await prisma.user.count({where:{isTest:true}}))throw Error("Contas de teste presentes: use um banco de produção separado.");
  console.log("Neon conectado. Tabelas acessíveis.");
} catch (error) {
  console.error("Falha na conexão com o Neon ou nas tabelas. Execute npm run db:check.", error.code || error.name);
  await prisma.$disconnect();
  process.exit(1);
}
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`A.E.D.I.A API disponível na porta ${PORT}.`);
  runMaintenance();
});
const absenceTimer = setInterval(runMaintenance, 30 * 60 * 1000);

async function shutdown() {
  clearInterval(absenceTimer);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
