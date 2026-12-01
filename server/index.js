import "dotenv/config";
import { randomInt, createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const PORT = Number(process.env.PORT || 3333);
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? null : "aedia-development-secret-change-before-deploy");
const connectionString = process.env.DATABASE_URL;

if (!connectionString || connectionString.includes("COLE_AQUI")) {
  throw new Error("Preencha DATABASE_URL em server/.env com a connection string do projeto Neon antes de iniciar a API.");
}
if (!JWT_SECRET) throw new Error("JWT_SECRET deve ser definido no ambiente de produção.");
if (!process.env.JWT_SECRET) console.warn("AVISO: usando segredo JWT de desenvolvimento. Defina JWT_SECRET antes de publicar o servidor.");

const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 20000, idleTimeoutMillis: 10000, max: 4, enableChannelBinding: true });
const prisma = new PrismaClient({ adapter });
const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const ROLES = new Set(["PATIENT", "FAMILY", "CAREGIVER", "PROFESSIONAL"]);
function ageFromDate(date){if(!date)return null;const d=new Date(date),n=new Date();return n.getUTCFullYear()-d.getUTCFullYear()-((n.getUTCMonth()<d.getUTCMonth()||(n.getUTCMonth()===d.getUTCMonth()&&n.getUTCDate()<d.getUTCDate()))?1:0);}
const safeUser = ({passwordHash,resetHash,resetExpires,resetAttempts,resetSentAt,authVersion,...user}) => ({...user,age:user.birthDate?ageFromDate(user.birthDate):user.age});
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

function createToken(user) {
  return jwt.sign({ sub: user.id, role: user.role, ver:user.authVersion||0 }, JWT_SECRET, { expiresIn: "14d" });
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ message: "Faça login para continuar." });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const current=await prisma.user.findUnique({where:{id:payload.sub},select:{role:true,authVersion:true}});
    if(!current||current.authVersion!==(payload.ver||0))return res.status(401).json({message:"Sessão expirada. Faça login novamente."});
    req.auth = { id: payload.sub, role: current.role };
    return next();
  } catch {
    return res.status(401).json({ message: "Sua sessão expirou. Faça login novamente." });
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function getTwelveMonthsAgo(reference = new Date()) {
  const date = new Date(reference);
  const originalDay = date.getDate();
  date.setDate(1);
  date.setFullYear(date.getFullYear() - 1);
  const lastDayOfTargetMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(originalDay, lastDayOfTargetMonth));
  return date;
}

async function canSeePatient(userId, role, patientId) {
  if (role === "PATIENT" && userId === patientId) return true;
  const link = await prisma.patientLink.findFirst({
    where: { patientId, supporterId: userId, status: "APPROVED" },
    select: { id: true },
  });
  return Boolean(link);
}

async function sendExpoPush(recipientId, notification) {
  const tokens = await prisma.pushToken.findMany({ where: { userId: recipientId } });
  if (!tokens.length) return;
  const messages = tokens.map(({ expoPushToken }) => ({
    to: expoPushToken,
    sound: "default",
    title: notification.title,
    body: notification.message,
    data: { notificationId: notification.id, type: notification.type, patientId: notification.patientId },
    priority: "high",
    channelId: "aedia-updates",
  }));
  try {
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { Accept: "application/json", "Accept-encoding": "gzip, deflate", "Content-Type": "application/json" },
      body: JSON.stringify(messages),
    });
    if (!response.ok) throw new Error(`Expo Push retornou HTTP ${response.status}.`);
    const result = await response.json();
    const tickets = result?.data || [];
    const invalidTokens = [];
    tickets.forEach((ticket, index) => {
      if (ticket?.status === "error" && ticket?.details?.error === "DeviceNotRegistered") {
        invalidTokens.push(tokens[index].expoPushToken);
      }
    });
    if (invalidTokens.length) await prisma.pushToken.deleteMany({ where: { expoPushToken: { in: invalidTokens } } });
  } catch (error) {
    console.warn("Falha ao enviar push do A.E.D.I.A:", error?.message || error);
  }
}

async function createNotification(data) {
  const existing = await prisma.notification.findUnique({ where: { dedupeKey: data.dedupeKey } });
  if (existing) return existing;
  try {
    const notification = await prisma.notification.create({ data });
    await sendExpoPush(data.recipientId, notification);
    return notification;
  } catch (error) {
    if (error.code === "P2002") return prisma.notification.findUnique({ where: { dedupeKey: data.dedupeKey } });
    throw error;
  }
}

async function createAbsenceAlertsForSupporter(supporterId) {
  const supporter = await prisma.user.findUnique({ where: { id: supporterId }, select: { role: true, settings: true } });
  if (!supporter || !["FAMILY", "CAREGIVER"].includes(supporter.role) || supporter.settings?.notifyAbsence === false) return;
  const links = await prisma.patientLink.findMany({
    where: { supporterId, status: "APPROVED" },
    include: { patient: { select: { id: true, name: true, createdAt: true } } },
  });
  const now = new Date();
  const oneDayMs = 24 * 60 * 60 * 1000;

  for (const link of links) {
    const lastCompleted = await prisma.progressEntry.findFirst({
      where: { patientId: link.patientId, completed: true, completedAt: { not: null } },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
    });
    if (!lastCompleted?.completedAt) continue;
    const baseline = lastCompleted.completedAt;
    const fullDaysWithoutExercise = Math.floor((now.getTime() - baseline.getTime()) / oneDayMs);
    if (fullDaysWithoutExercise < 1 || fullDaysWithoutExercise > 3) continue;
    const dedupeKey = `absence:${link.patientId}:${supporterId}:${baseline.getTime()}:${fullDaysWithoutExercise}`;
    await createNotification({
      dedupeKey,
      recipientId: supporterId,
      patientId: link.patientId,
      type: "ABSENCE",
      title: "Paciente sem atividade",
      message: `${link.patient.name} está há ${fullDaysWithoutExercise} dia(s) sem concluir exercícios. Este é o aviso ${fullDaysWithoutExercise} de, no máximo, 3.`,
    });
  }
}

async function generateAbsenceAlertsForAllSupporters() {
  const supporters = await prisma.user.findMany({
    where: { role: { in: ["FAMILY", "CAREGIVER"] } },
    select: { id: true },
  });
  for (const supporter of supporters) {
    await createAbsenceAlertsForSupporter(supporter.id);
  }
}

let absenceSweepRunning = false;
async function runAbsenceSweep() {
  if (absenceSweepRunning) return;
  absenceSweepRunning = true;
  try { await generateAbsenceAlertsForAllSupporters(); }
  catch (error) { console.warn("Não foi possível verificar alertas de ausência:", error?.message || error); }
  finally { absenceSweepRunning = false; }
}

app.get("/health", async (_req, res) => { try { await prisma.$queryRaw`SELECT 1`; await prisma.user.count(); res.json({ok: true, database: "connected"}); } catch { res.status(503).json({ok: false, database: "unavailable"}); } });

app.post("/api/auth/register", asyncRoute(async (req, res) => {
  const { name, birthDate, email, password, role } = req.body || {};
  if (!name?.trim() || !email?.trim() || !password || !role) return res.status(400).json({ message: "Preencha nome, e-mail, senha e perfil." });
  if (!ROLES.has(role)) return res.status(400).json({ message: "Perfil de usuário inválido." });
  if (typeof password!=="string"||password.length<8||Buffer.byteLength(password,"utf8")>72) return res.status(400).json({ message: "A senha deve ter de 8 a 72 bytes." });
  const normalizedEmail = String(email).trim().toLowerCase();
  if(!validEmail(normalizedEmail))return res.status(400).json({message:"Informe um e-mail válido."});
  const birth=parseBirthDate(birthDate);if(!birth)return res.status(400).json({message:"Informe uma data de nascimento válida (até 120 anos)."});
  if(birth.age<18)return res.status(403).json({message:"Cadastro de menores indisponível até a configuração da autorização de responsável."});

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) return res.status(409).json({ message: "Este e-mail já possui cadastro." });
  const passwordHash = await bcrypt.hash(String(password), 12);
  const user = await prisma.user.create({
    data: { name: String(name).trim(), age: birth.age, birthDate:birth.date, email: normalizedEmail, passwordHash, role },
  });
  return res.status(201).json({ token: createToken(user), user: safeUser(user) });
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const { email, password, role } = req.body || {};
  if (!email?.trim() || !password) return res.status(400).json({ message: "Informe e-mail e senha." });
  const user = await prisma.user.findUnique({ where: { email: String(email).trim().toLowerCase() } });
  if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) return res.status(401).json({ message: "E-mail ou senha incorretos." });
  if (role && !(role === "SUPPORT_GROUP" ? ["FAMILY", "CAREGIVER"].includes(user.role) : user.role === role)) return res.status(403).json({ message: "O perfil selecionado não corresponde a este cadastro." });
  return res.json({ token: createToken(user), user: safeUser(user) });
}));

const resetLimits=new Map();
function resetAllowed(req,res,next){const key=req.ip;const now=Date.now();for(const [k,v] of resetLimits)if(v.until<now)resetLimits.delete(k);const entry=resetLimits.get(key)||{count:0,until:now+15*60000};if(entry.count>=12)return res.status(429).json({message:"Muitas tentativas. Aguarde alguns minutos."});entry.count++;resetLimits.set(key,entry);next();}
app.post("/api/auth/forgot",resetAllowed,asyncRoute(async(req,res)=>{
 if(!process.env.RESEND_API_KEY||!process.env.RESET_EMAIL_FROM)return res.status(503).json({message:"Recuperação por e-mail indisponível."});
 const email=String(req.body?.email||"").trim().toLowerCase();
 const user=validEmail(email)?await prisma.user.findUnique({where:{email}}):null;
 const generic={message:"Se o e-mail estiver cadastrado, você receberá um código de recuperação."};
 if(!user||user.resetSentAt&&Date.now()-user.resetSentAt.getTime()<60000)return res.json(generic);
 const code=String(randomInt(0,1000000)).padStart(6,"0");const hash=resetDigest(user.id,code);
 await prisma.user.update({where:{id:user.id},data:{resetHash:hash,resetExpires:new Date(Date.now()+15*60000),resetAttempts:0,resetSentAt:new Date()}});
 try{const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,"Content-Type":"application/json"},body:JSON.stringify({from:process.env.RESET_EMAIL_FROM,to:[email],subject:"Recuperação de senha A.E.D.I.A.",text:`Seu código é ${code}. Expira em 15 minutos. Se não solicitou a recuperação, ignore esta mensagem.`}),signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error("Falha de envio");}catch{await prisma.user.updateMany({where:{id:user.id,resetHash:hash},data:{resetHash:null,resetExpires:null}});console.warn("Falha ao enviar e-mail de recuperação.");}
 return res.json(generic);
}));
app.post("/api/auth/reset",resetAllowed,asyncRoute(async(req,res)=>{
 const email=String(req.body?.email||"").trim().toLowerCase(),code=String(req.body?.code||""),password=req.body?.password;
 if(!validEmail(email)||!/^\d{6}$/.test(code)||typeof password!=="string"||password.length<8||Buffer.byteLength(password,"utf8")>72)return res.status(400).json({message:"Confira o e-mail, código e senha (8 a 72 caracteres)."});
 const user=await prisma.user.findUnique({where:{email}});const invalid=()=>res.status(400).json({message:"Código inválido ou expirado."});
 if(!user?.resetHash||!user.resetExpires||user.resetExpires<new Date()||user.resetAttempts>=5)return invalid();
 const digest=resetDigest(user.id,code);
 if(!timingSafeEqual(Buffer.from(user.resetHash,"hex"),Buffer.from(digest,"hex"))){await prisma.user.updateMany({where:{id:user.id,resetHash:user.resetHash},data:{resetAttempts:{increment:1}}});return invalid();}
 const passwordHash=await bcrypt.hash(password,12);const result=await prisma.user.updateMany({where:{id:user.id,resetHash:digest,resetAttempts:{lt:5},resetExpires:{gt:new Date()}},data:{passwordHash,authVersion:{increment:1},resetHash:null,resetExpires:null,resetAttempts:0}});if(result.count!==1)return invalid();return res.json({message:"Senha alterada. Faça login novamente."});
}));
app.get("/api/auth/me", authenticate, asyncRoute(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth.id } });
  if (!user) return res.status(404).json({ message: "Usuário não encontrado." });
  return res.json({ user: safeUser(user) });
}));

app.patch("/api/profile", authenticate, asyncRoute(async (req,res) => {
  const {name, avatar} = req.body || {};
  if(typeof name!=="string"||!name.trim()||name.length>120)return res.status(400).json({message:"Informe um nome válido."});
  const data={name:name.trim()};
  if(avatar!==undefined){if(avatar!==null&&(typeof avatar!=="string"||avatar.length>160000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(avatar)))return res.status(400).json({message:"Foto inválida ou muito grande."});data.avatar=avatar;}
  const user = await prisma.user.update({where:{id:req.auth.id},data});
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
  const platform = String(req.body?.platform || "unknown").slice(0, 20);
  if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(expoPushToken)) return res.status(400).json({ message: "Token de notificação inválido." });
  if (!["FAMILY", "CAREGIVER"].includes(req.auth.role)) return res.status(403).json({ message: "Somente familiares e cuidadores recebem notificações de acompanhamento." });
  const pushToken = await prisma.pushToken.upsert({
    where: { expoPushToken },
    update: { userId: req.auth.id, platform },
    create: { expoPushToken, platform, userId: req.auth.id },
  });
  return res.status(201).json({ registered: true, id: pushToken.id });
}));

app.delete("/api/push-token", authenticate, asyncRoute(async (req, res) => {
  const expoPushToken = String(req.body?.expoPushToken || "").trim();
  if (!expoPushToken) return res.status(400).json({ message: "Informe o token do dispositivo." });
  await prisma.pushToken.deleteMany({ where: { expoPushToken, userId: req.auth.id } });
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

app.post("/api/links", authenticate, asyncRoute(async (req, res) => {
  if (req.auth.role === "PATIENT") return res.status(403).json({ message: "Somente familiares, cuidadores e profissionais podem solicitar acompanhamento." });
  const email = String(req.body?.patientEmail || "").trim().toLowerCase();
  if (!email) return res.status(400).json({ message: "Informe o e-mail do paciente." });
  const patient = await prisma.user.findUnique({ where: { email } });
  if (!patient || patient.role !== "PATIENT") return res.status(404).json({ message: "Não foi encontrado um paciente com esse e-mail." });
  if (patient.id === req.auth.id) return res.status(400).json({ message: "Não é possível solicitar acompanhamento da própria conta." });
  const link = await prisma.patientLink.upsert({
    where: { patientId_supporterId: { patientId: patient.id, supporterId: req.auth.id } },
    update: {},
    create: { patientId: patient.id, supporterId: req.auth.id, status: "PENDING" },
  });
  return res.status(201).json({ link });
}));

app.patch("/api/links/:id", authenticate, asyncRoute(async (req, res) => {
  if (req.auth.role !== "PATIENT") return res.status(403).json({ message: "Somente o paciente pode autorizar ou recusar o acompanhamento." });
  const approved = req.body?.approved;
  if (typeof approved !== "boolean") return res.status(400).json({ message: "Informe se a solicitação será autorizada." });
  const link = await prisma.patientLink.findFirst({ where: { id: req.params.id, patientId: req.auth.id } });
  if (!link) return res.status(404).json({ message: "Solicitação não encontrada." });
  const updated = await prisma.patientLink.update({
    where: { id: link.id },
    data: { status: approved ? "APPROVED" : "REJECTED", respondedAt: new Date() },
  });
  return res.json({ link: updated });
}));

app.post("/api/progress/sync", authenticate, asyncRoute(async (req, res) => {
  if (req.auth.role !== "PATIENT") return res.status(403).json({ message: "Somente a conta do paciente pode sincronizar seu progresso." });
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  if (entries.length > 250) return res.status(400).json({ message: "Envie no máximo 250 registros por sincronização." });
  const acceptedClientIds = [];
  const retentionStart = getTwelveMonthsAgo();
  await prisma.progressEntry.deleteMany({ where: { patientId: req.auth.id, recordedAt: { lt: retentionStart } } });

  for (const entry of entries) {
    if (!entry?.clientId || !entry.activityId || !entry.activityName) continue;
    const durationSeconds = Math.max(0, Math.min(86400, Math.floor(Number(entry.durationSeconds) || 0)));
    const completed = Boolean(entry.completed);
    const recordedAt = entry.recordedAt ? new Date(entry.recordedAt) : new Date();
    const completedAt = completed && entry.completedAt ? new Date(entry.completedAt) : null;
    const clientId = String(entry.clientId).slice(0, 120);
    const existing = await prisma.progressEntry.findUnique({ where: { clientId }, select: { id: true, patientId: true, completed: true, activityName: true } });
    if (existing && existing.patientId !== req.auth.id) return res.status(409).json({ message: "Um registro de progresso possui um identificador inválido." });
    const saved = await prisma.progressEntry.upsert({
      where: { clientId },
      update: {},
      create: {
        clientId,
        patientId: req.auth.id,
        activityId: String(entry.activityId).slice(0, 100),
        activityName: String(entry.activityName).slice(0, 180),
        categoryId: String(entry.categoryId || "").slice(0, 80),
        categoryName: String(entry.categoryName || "").slice(0, 100),
        level: Math.max(1, Math.min(3, Number(entry.level) || 1)),
        modality: String(entry.modality || "").slice(0, 40),
        durationSeconds,
        correctCount: Number.isInteger(entry.correctCount)?Math.max(0,Math.min(10000,entry.correctCount)):null,
        errorCount: Number.isInteger(entry.errorCount)?Math.max(0,Math.min(10000,entry.errorCount)):null,
        domain: domains.has(entry.domain)?entry.domain:null,
        completed,
        recordedAt: Number.isNaN(recordedAt.getTime()) ? new Date() : recordedAt,
        completedAt: completedAt && !Number.isNaN(completedAt.getTime()) ? completedAt : null,
      },
    });
    acceptedClientIds.push(String(entry.clientId));

    if (saved.completed && !existing) {
      const supporters = await prisma.patientLink.findMany({
        where: {
          patientId: req.auth.id,
          status: "APPROVED",
          supporter: { role: { in: ["FAMILY", "CAREGIVER"] } },
        },
        select: { supporterId: true, supporter: { select: { settings: true } } },
      });
      await Promise.all(supporters.filter(({ supporter }) => supporter.settings?.notifyCompletion !== false).map(({ supporterId }) => createNotification({
        dedupeKey: `completed:${saved.clientId}:${supporterId}`,
        recipientId: supporterId,
        patientId: req.auth.id,
        type: "COMPLETED",
        title: "Exercício concluído",
        message: `O paciente concluiu: ${saved.activityName}.`,
      })));
    }
  }

  return res.json({ acceptedClientIds });
}));

app.get("/api/progress/:patientId", authenticate, asyncRoute(async (req, res) => {
  const patientId = req.params.patientId;
  if (!(await canSeePatient(req.auth.id, req.auth.role, patientId))) return res.status(403).json({ message: "Você não tem autorização para consultar este progresso." });
  const retentionStart = getTwelveMonthsAgo();
  await prisma.progressEntry.deleteMany({ where: { patientId, recordedAt: { lt: retentionStart } } });
  const progress = await prisma.progressEntry.findMany({
    where: { patientId, recordedAt: { gte: retentionStart } },
    orderBy: { recordedAt: "desc" },
    select: {
      id: true,
      clientId: true,
      activityId: true,
      activityName: true,
      categoryId: true,
      categoryName: true,
      level: true,
      modality: true,
      durationSeconds: true,
      correctCount:true,errorCount:true,domain:true,
      completed: true,
      recordedAt: true,
      completedAt: true,
    },
  });
  return res.json({ progress });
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
  await createAbsenceAlertsForSupporter(req.auth.id);
  const notifications = await prisma.notification.findMany({
    where: { recipientId: req.auth.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return res.json({ notifications });
}));

app.patch("/api/notifications/:id/read", authenticate, asyncRoute(async (req, res) => {
  const notification = await prisma.notification.findFirst({ where: { id: req.params.id, recipientId: req.auth.id } });
  if (!notification) return res.status(404).json({ message: "Notificação não encontrada." });
  const updated = await prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } });
  return res.json({ notification: updated });
}));

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error.code === "P2002") return res.status(409).json({ message: "Este registro já existe." });
  return res.status(500).json({ message: "Ocorreu um erro no servidor. Tente novamente." });
});

try {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  await prisma.user.count();
  console.log("Neon conectado. Tabelas acessíveis.");
} catch (error) {
  console.error("Falha na conexão com o Neon ou nas tabelas. Execute DIAGNOSTICAR-BANCO.bat.", error.code || error.name, error.message);
  await prisma.$disconnect();
  process.exit(1);
}
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`A.E.D.I.A API disponível na porta ${PORT}.`);
  runAbsenceSweep();
});
const absenceTimer = setInterval(runAbsenceSweep, 30 * 60 * 1000);

async function shutdown() {
  clearInterval(absenceTimer);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
