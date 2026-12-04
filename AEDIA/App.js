import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as ScreenOrientation from "expo-screen-orientation";
import * as Speech from "expo-speech";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { useAudioPlayer } from "expo-audio";
import * as Notifications from "expo-notifications";
import {File,Paths} from "expo-file-system";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  BackHandler,
  useWindowDimensions,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  TextInput,
  View,
} from "react-native";

import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS } from "./styles/colors";
import { styles } from "./styles/styles";
import { api } from "./src/api";
import { LEVELS, MODALITIES, ROLES, matchesSpokenWord, normalizeSpeech, DOMAINS, courseCategories, TASK_MODALITY } from "./src/content";
import { shuffle, activityStats, medals, domainOf, courseStage, weeklyStats, earnedStars } from "./src/training";
import { createId, localStore } from "./src/storage";
import { cleanSpeechText, speechOptions, exerciseGridLayout, supportLabels } from "./src/exercise-ui";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function getEasProjectId() {
  return process.env.EXPO_PUBLIC_EAS_PROJECT_ID
    || Constants.easConfig?.projectId
    || Constants.expoConfig?.extra?.eas?.projectId
    || null;
}

async function registerSupportPushToken(activeSession) {
  const role = activeSession?.user?.role;
  if (!activeSession?.token || !["FAMILY", "CAREGIVER"].includes(role)) return;
  const projectId = getEasProjectId();
  if (!projectId) return;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("aedia-updates", {
        name: "Atualizações do A.E.D.I.A.",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        sound: "default",
      });
    }
    const permission = await Notifications.getPermissionsAsync();
    const allowed = permission.granted ? permission : await Notifications.requestPermissionsAsync();
    if (!allowed.granted) return;
    const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
    if (pushToken?.data) await api.registerPushToken(activeSession.token, pushToken.data);
  } catch (error) {
    console.warn("Não foi possível registrar as notificações neste dispositivo:", error?.message || error);
  }
}

const DEFAULT_SETTINGS = {
  highContrast: false,
  textScale: 1,
  darkMode: false,
  readInstructions: true,
  voiceFeedback: true,
  showAudioText: false,
  motorGrid: false,
  speechRate: 0.82,
  leftHand: false,
  preventRepeat: true,
  reducedMotion: true,
  weeklyGoal: 0,
  weeklyActivities: 0,
  weeklyDays: 0,
  readAnswers: false,
  speechEnabled: true,
  remindersEnabled: true,
  notifyAbsence: true,
  notifyCompletion: true,
};


export default function App() {
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
  }, []);
  const [screen, setScreen] = useState("profiles");
  const [boot,setBoot]=useState("loading");
  const [selectedRole, setSelectedRole] = useState("PATIENT");
  const [session, setSession] = useState(null);
  const [progress, setProgress] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const settingsRef = useRef(DEFAULT_SETTINGS);
  const [links, setLinks] = useState([]);
  const [recommendations,setRecommendations]=useState([]);
  const [notifications, setNotifications] = useState([]);
  const [selectedLevel, setSelectedLevel] = useState(1);
  const [course, setCourse] = useState("communication");
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [selectedModality, setSelectedModality] = useState(null);
  const [activePatient, setActivePatient] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  settingsRef.current = settings;
  const theme = settings.darkMode ? (settings.highContrast ? DARK_CONTRAST : DARK_THEME) : (settings.highContrast ? HIGH_CONTRAST : NORMAL_THEME);
  const { fontScale: systemFontScale } = useWindowDimensions();
  const fontScale = Math.max(1, Math.min(2, Math.max(Number(settings.textScale) || 1, systemFontScale || 1)));
  const currentUser = session?.user || null;
  const sessionRef = useRef(session);
  const progressRef = useRef(progress);
  sessionRef.current = session;
  progressRef.current = progress;

  useEffect(() => {
    let alive = true;
    (async () => {
      await localStore.clearLegacy();
      try{const previous=new File(Paths.cache,"aedia-export.json");if(previous.exists)previous.delete();}catch{}
      const savedSession = await localStore.loadSession();
      const userId = savedSession?.user?.id;
      const [savedProgress, savedSettings] = await Promise.all([
        localStore.loadProgress(userId),
        localStore.loadSettings(userId),
      ]);
      if (!alive) return;
      const recentProgress = savedProgress;
      progressRef.current=recentProgress;setProgress(recentProgress);
      setSettings({ ...DEFAULT_SETTINGS, ...savedSettings, textScale: savedSettings.textScale ?? (savedSettings.largeText ? 1.2 : 1) });
      if (savedSession?.user) {
        sessionRef.current=savedSession;setSession(savedSession);
        setSelectedRole(savedSession.user.role || "PATIENT");
        setScreen(savedSession.user.role === "PATIENT" ? "patientHome" : "supportHome");

      }
      if(alive)setBoot("ready");
    })().catch(()=>{if(alive)setBoot("error");});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (session?.token) registerSupportPushToken(session);
  }, [session?.token, session?.user?.role]);

  const updateSettings = useCallback(async (next) => {
    const merged = { ...settingsRef.current, ...next };
    settingsRef.current = merged;
    setSettings(merged);
    await localStore.saveSettings(merged, session?.user?.id);
    if (session?.token) {
      try {
        await api.updateSettings(session.token, merged);
      } catch (error) {
        setNotice("Configuração salva no aparelho.");
      }
    }
  }, [settings, session]);

  const invalidateSession=useCallback(async active=>{
    if(sessionRef.current?.token!==active?.token)return;
    sessionRef.current=null;setSession(null);setLinks([]);setNotifications([]);setRecommendations([]);setActivePatient(null);setProgress([]);progressRef.current=[];setSettings(DEFAULT_SETTINGS);setScreen("profiles");
    await localStore.clearSession().catch(()=>{});Alert.alert("Sessão encerrada","Entre novamente. O progresso local do paciente permanece protegido no aparelho.");
  },[]);
  const syncRunning=useRef(false);
  const syncPending = useCallback(async (activeSession = session, currentProgress = progressRef.current) => {
    if (!activeSession?.token || activeSession.user?.role !== "PATIENT" || syncRunning.current) return;
    syncRunning.current=true;
    try {
      const id=activeSession.user.id;
      const pending=currentProgress.filter(e=>!e.synced);
      for(let i=0;i<pending.length;i+=100){
        const batch=pending.slice(i,i+100);
        const result=await api.syncProgress(activeSession.token,batch.map(({synced,...entry})=>entry));
        const accepted=new Set(result.acceptedClientIds||[]);
        if(sessionRef.current?.token!==activeSession.token)return;
        const latest=progressRef.current.map(e=>accepted.has(e.clientId)?{...e,synced:true}:e);
        progressRef.current=latest;setProgress(latest);await localStore.saveProgress(latest,id);
      }
      const cursor=await localStore.loadCursor(id);
      const remote=await api.getProgress(activeSession.token,id,cursor);
      if(sessionRef.current?.token!==activeSession.token)return;
      const latest=mergeProgress(progressRef.current,remote.progress||[]);
      progressRef.current=latest;setProgress(latest);await localStore.saveProgress(latest,id);await localStore.saveCursor(remote.lastCursor,id);
      return true;
    }catch(error){if(error.status===401&&sessionRef.current?.user?.id===activeSession.user.id){await invalidateSession(activeSession);}return false;}
    finally{syncRunning.current=false;}
  }, [session,invalidateSession]);

  const refreshSupportData = useCallback(async (activeSession = session) => {
    if (!activeSession?.token) return;
    try {
      if(activeSession.user.role==="PROFESSIONAL"){
        const {user}=await api.me(activeSession.token);
        if(sessionRef.current?.token!==activeSession.token)return;
        const next={...activeSession,user};sessionRef.current=next;setSession(next);await localStore.saveSession(next);
        if(user.professionalStatus!=="APPROVED"){setLinks([]);setActivePatient(null);setScreen(old=>old==="patientProgress"?"supportHome":old);return;}
      }
      const linkResult = await api.getLinks(activeSession.token);
      if(sessionRef.current?.token!==activeSession.token)return;
      setLinks(linkResult.links || []);
      if(activeSession.user.role!=="PATIENT")setActivePatient(old=>{if(old&&!(linkResult.links||[]).some(l=>l.patientId===old.id&&l.status==="APPROVED")){return null;}return old;});
      if(activeSession.user?.role==="PATIENT"){try{const result=await api.recommendations(activeSession.token,activeSession.user.id);if(sessionRef.current?.token===activeSession.token)setRecommendations(result.recommendations||[]);}catch{}}
      if (activeSession.user?.role !== "PATIENT") {
        if (["FAMILY", "CAREGIVER"].includes(activeSession.user?.role)) {
          const notificationResult = await api.getNotifications(activeSession.token);
          if(sessionRef.current?.token===activeSession.token)setNotifications(notificationResult.notifications || []);
        } else {
          setNotifications([]);
        }
      }
    } catch (error) {
      if(error.status===401){await invalidateSession(activeSession);return;}
      setNotice("Sem conexão para atualizar os dados.");
    }
  }, [session]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        const reminders = scheduled.filter((item) => item.content?.data?.aediaDailyReminder === true);
        await Promise.all(reminders.map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)));
        if (currentUser?.role !== "PATIENT" || !settings.remindersEnabled || cancelled) return;
        const permission = await Notifications.getPermissionsAsync();
        const allowed = permission.granted ? permission : await Notifications.requestPermissionsAsync();
        if (!allowed.granted || cancelled) return;
        await Notifications.scheduleNotificationAsync({
          content: {
            title: "Hora de praticar",
            body: "Que tal realizar uma atividade no A.E.D.I.A. hoje?",
            data: { aediaDailyReminder: true },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DAILY,
            hour: 18,
            minute: 0,
          },
        });
      } catch (error) {
        console.warn("Não foi possível configurar o lembrete diário:", error);
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id, currentUser?.role, settings.remindersEnabled]);

  useEffect(() => {
    if (!session) return undefined;
    const refresh = () => {
      const activeSession = sessionRef.current;
      const currentProgress = progressRef.current;
      if (!activeSession) return;
      if (activeSession.user?.role === "PATIENT") syncPending(activeSession, currentProgress);
      localStore.loadSettings(activeSession.user.id).then(saved => api.updateSettings(activeSession.token, {...DEFAULT_SETTINGS, ...saved})).catch(() => {});
      refreshSupportData(activeSession);
    };
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    const retry=setInterval(()=>{if(AppState.currentState==="active"&&progressRef.current.some(e=>!e.synced))syncPending(sessionRef.current,progressRef.current);},60000);
    return () => {subscription.remove();clearInterval(retry);};
  }, [session?.token, session?.user?.role]);

  const saveProgressEntry = useCallback(async (entry) => {
    const fullEntry = { ...entry, clientId: entry.clientId || createId(), synced: false };
    const updated = [...progressRef.current, fullEntry];
    progressRef.current = updated;
    setProgress(updated);
    try{await localStore.saveProgress(updated,session?.user?.id);}catch{Alert.alert("Armazenamento","Não foi possível guardar o progresso no aparelho. Não feche o aplicativo antes de sincronizar.");}
    syncPending(session, updated);
    return fullEntry;
  }, [progress, session, syncPending]);

  const handleAuth = async (form, isRegister) => {
    setBusy(true);
    setNotice("");
    try {
      const result = isRegister
        ? await api.register({ ...form, role: form.role || selectedRole })
        : await api.login({ email: form.email, password: form.password, role: selectedRole });
      if(result.verificationRequired)return result;
      const nextSession = { token: result.token, user: result.user };
      setSelectedRole(result.user.role);
      const [savedUserProgress, savedUserSettings] = await Promise.all([
        localStore.loadProgress(result.user.id),
        localStore.loadSettings(result.user.id),
      ]);
      let recentUserProgress = savedUserProgress;
      if (result.user.role === "PATIENT") {
        try {
          const cursor=await localStore.loadCursor(result.user.id);
          const remote = await api.getProgress(nextSession.token, result.user.id,cursor);
          recentUserProgress = mergeProgress(recentUserProgress, remote.progress || []);
          await localStore.saveProgress(recentUserProgress,result.user.id);await localStore.saveCursor(remote.lastCursor,result.user.id);
        } catch {
        }
      }
      progressRef.current=recentUserProgress;setProgress(recentUserProgress);
      await localStore.saveProgress(recentUserProgress, result.user.id);
      const anonymousSettings = await localStore.loadSettings();
      const mergedSettings = { ...DEFAULT_SETTINGS, ...anonymousSettings, ...(result.user.settings || {}), ...savedUserSettings };
      setSettings(mergedSettings);
      await localStore.saveSettings(mergedSettings, result.user.id);
      await localStore.saveSession(nextSession);sessionRef.current=nextSession;setSession(nextSession);
      try { await api.updateSettings(nextSession.token, mergedSettings); } catch {  }
      setScreen(result.user.role === "PATIENT" ? "patientHome" : "supportHome");
      if (result.user.role !== "PATIENT") refreshSupportData(nextSession);
      else {
        syncPending(nextSession, recentUserProgress);
        refreshSupportData(nextSession);
      }
    } catch (error) {
      setNotice(error.message || "Não foi possível entrar. Verifique seus dados e a conexão.");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    const activeSession = sessionRef.current;
    if (activeSession?.token && ["FAMILY", "CAREGIVER"].includes(activeSession.user?.role)) {
      const projectId = getEasProjectId();
      if (projectId) {
        try {
          const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
          if (pushToken?.data) await api.unregisterPushToken(activeSession.token, pushToken.data);
        } catch {  }
      }
    }
    if(activeSession?.token){try{await api.logout(activeSession.token);}catch{Alert.alert("Sessão local encerrada","Sem confirmação do servidor. A sessão remota expira automaticamente.");}}
    await localStore.clearSession();
    sessionRef.current=null;progressRef.current=[];setActivePatient(null);setSession(null);
    setProgress([]);
    setSettings({...DEFAULT_SETTINGS, ...await localStore.loadSettings()});
    setLinks([]);
    setRecommendations([]);
    setNotifications([]);
    setScreen("profiles");
  };

  const handleRequestLink = async (patientEmail) => {
    if (!session?.token) return;
    setBusy(true);
    try {
      const result = await api.requestLink(session.token, patientEmail.trim().toLowerCase());
      if (result.link?.status === "APPROVED") setNotice("O acompanhamento já está autorizado.");
      else if (result.link?.status === "REJECTED") setNotice("A solicitação foi recusada ou revogada. Aguarde 24 horas para solicitar novamente.");
      else if (result.link?.status === "PENDING") setNotice("Solicitação pendente. Aguarde a autorização.");
      else setNotice(result.message || "Se houver uma conta elegível, a solicitação será registrada.");
      await refreshSupportData(session);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRespondLink = async (id, approved) => {
    if (!session?.token) return;
    setBusy(true);
    try {
      await api.respondLink(session.token, id, approved);
      await refreshSupportData(session);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const openPatientProgress = async (patient) => {
    setActivePatient(patient);
    setBusy(true);
    try {
      const result = await api.getProgress(session.token, patient.id);
      if(sessionRef.current?.token!==session.token)return;
      setActivePatient({ ...patient, progress: result.progress || [],stats:result.stats });
      setScreen("patientProgress");
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const startCategory = (level, category) => {
    setSelectedLevel(level.id);
    setSelectedCategory(category);
    if (category.tasks) { setSelectedModality(TASK_MODALITY); setScreen("exercise"); } else setScreen("categoryHome");
  };

  const startExercise = (modality) => {
    setSelectedModality(modality);
    setScreen("exercise");
  };

  const backToCategory = () => setScreen(selectedCategory?.tasks ? "categories" : "categoryHome");
  const sessionCategory = useMemo(() => {
    if (!selectedCategory) return null;
    const key = selectedCategory.tasks ? "tasks" : "items";
    return {...selectedCategory, pool: selectedCategory[key], [key]: shuffle(selectedCategory[key]).slice(0,5)};
  }, [selectedCategory, selectedModality, screen === "exercise"]);

  const {seconds:totalSeconds,completed:completedEntries}=useMemo(()=>activityStats(progress),[progress]);
  const completedCount=completedEntries.length;

  const sharedProps = { theme, fontScale, settings, updateSettings, notice, clearNotice: () => setNotice("") };

  if(boot!=="ready")return <AccessibilityScaleContext.Provider value={fontScale}><Page theme={theme}><View style={{flex:1,justifyContent:"center",alignItems:"center",gap:12}}><Image source={theme.dark?require("./assets/logo-branca.png"):require("./assets/logo.png")} resizeMode="contain" style={{width:160,height:80}}/>{boot==="loading"?<ActivityIndicator color={theme.primary}/>:<Text style={{color:theme.text,textAlign:"center"}}>Não foi possível abrir o armazenamento seguro. Instale uma compilação 1.4.0 com SQLCipher. Não há fallback sem criptografia.</Text>}</View></Page></AccessibilityScaleContext.Provider>;
  if (screen === "auth") {
    return <AccessibilityScaleContext.Provider value={fontScale}><AuthScreen {...sharedProps} role={selectedRole} busy={busy} onBack={() => setScreen(selectedRole === "PATIENT" ? "profiles" : "supportProfiles")} onSubmit={handleAuth} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "editProfile" && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><EditProfileScreen {...sharedProps} user={currentUser} onBack={() => setScreen("settings")} onSave={async (data) => { try { const result = await api.updateProfile(session.token, data); const next = {...session, user: result.user}; await localStore.saveSession(next); setSession(next); setNotice("Perfil atualizado."); setScreen("settings"); } catch (error) { setNotice(error.message); } }} /></AccessibilityScaleContext.Provider>;
  }
  if(screen==="privacy"&&currentUser)return <AccessibilityScaleContext.Provider value={fontScale}><PrivacyScreen theme={theme} token={session.token} onBack={()=>setScreen("settings")} onDeleted={async()=>{await localStore.clearAccount(currentUser.id);sessionRef.current=null;progressRef.current=[];setSession(null);setProgress([]);setLinks([]);setNotifications([]);setRecommendations([]);setActivePatient(null);setSettings(DEFAULT_SETTINGS);setScreen("profiles");}}/></AccessibilityScaleContext.Provider>;
  if(screen==="verification"&&currentUser?.role==="PROFESSIONAL")return <AccessibilityScaleContext.Provider value={fontScale}><VerificationScreen theme={theme} token={session.token} onBack={()=>{setScreen("settings");refreshSupportData(session);}}/></AccessibilityScaleContext.Provider>;
  if(screen==="supportHome"&&currentUser?.role==="PROFESSIONAL"&&currentUser.professionalStatus!=="APPROVED")return <AccessibilityScaleContext.Provider value={fontScale}><MenuFrame theme={theme} title="Verificação profissional" onBack={handleLogout}><Text style={{color:theme.text}}>O acesso ao acompanhamento depende da análise do registro e da confirmação de identidade.</Text><MenuGrid items={[{id:"check",title:"Consultar ou atualizar registro",action:()=>setScreen("verification")},{id:"refresh",title:"Atualizar situação",action:()=>refreshSupportData(session)},{id:"settings",title:"Configurações",action:()=>setScreen("settings")}]} theme={theme} minWidth={180} minHeight={80} renderItem={i=><MenuCard title={i.title} theme={theme} onPress={i.action}/>}/></MenuFrame></AccessibilityScaleContext.Provider>;
  if (screen === "settings") {
    return <AccessibilityScaleContext.Provider value={fontScale}><SettingsScreen {...sharedProps} user={currentUser} links={links} busy={busy} onRefresh={() => refreshSupportData(sessionRef.current)} onRespond={handleRespondLink} onEdit={() => setScreen("editProfile")} onPrivacy={()=>setScreen("privacy")} onVerification={()=>setScreen("verification")} onBack={() => setScreen(currentUser ? (currentUser.role === "PATIENT" ? "patientHome" : "supportHome") : "profiles")} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "patientHome" && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><PatientHomeScreen {...sharedProps} user={currentUser} totalSeconds={totalSeconds} completedCount={completedCount} progress={progress} recommendations={recommendations} onRecommendation={r=>{setCourse(r.domain);setSelectedLevel(Math.min(courseStage(progress,r.domain),Number(r.level)||1));setScreen("categories");}} onBack={handleLogout} onSettings={() => setScreen("settings")} onCourse={(id) => { setCourse(id); setSelectedLevel(courseStage(progress,id)); setScreen("categories"); }} onAchievements={() => setScreen("achievements")} links={links} onRespond={handleRespondLink} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "categories" && currentUser) {
    const level = LEVELS.find((item) => item.id === selectedLevel) || LEVELS[0];
    return <AccessibilityScaleContext.Provider value={fontScale}><CourseScreen {...sharedProps} course={course} level={level} progress={progress} onLevel={setSelectedLevel} onBack={() => setScreen("patientHome")} onSelect={startCategory} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "categoryHome" && currentUser && selectedCategory) {
    const level = LEVELS.find((item) => item.id === selectedLevel) || LEVELS[0];
    return <AccessibilityScaleContext.Provider value={fontScale}><CategoryHomeScreen {...sharedProps} level={level} category={selectedCategory} progress={progress} onBack={() => setScreen("categories")} onVocabulary={() => setScreen("vocabulary")} onStart={startExercise} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "vocabulary" && selectedCategory) {
    return <AccessibilityScaleContext.Provider value={fontScale}><VocabularyScreen {...sharedProps} category={selectedCategory} onBack={backToCategory} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "exercise" && selectedCategory?.tasks && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><TaskScreen key={selectedCategory.id} {...sharedProps} category={sessionCategory} level={selectedLevel} onBack={backToCategory} onSave={saveProgressEntry} /></AccessibilityScaleContext.Provider>;
  }
  if (screen === "exercise" && selectedCategory && selectedModality && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><ExerciseScreen key={`${selectedCategory.id}-${selectedModality.value}`} {...sharedProps} level={selectedLevel} category={sessionCategory} modality={selectedModality} onBack={backToCategory} onSave={saveProgressEntry} onNext={() => {
      const available = selectedCategory.tasks ? [TASK_MODALITY] : MODALITIES;
      const nextIndex = available.findIndex((item) => item.value === selectedModality.value) + 1;
      if (nextIndex > 0 && nextIndex < available.length) {
        setSelectedModality(available[nextIndex]);
        setScreen("exercise");
      } else {
        setScreen("categoryHome");
      }
    }} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "achievements" && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><AchievementsScreen {...sharedProps} totalSeconds={totalSeconds} completedCount={completedCount} progress={progress} onBack={() => setScreen("patientHome")} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "supportHome" && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><SupportHomeScreen {...sharedProps} user={currentUser} links={links} notifications={notifications} busy={busy} onBack={handleLogout} onSettings={() => setScreen("settings")} onRequest={handleRequestLink} onRespond={handleRespondLink} onOpenPatient={openPatientProgress} onMarkRead={async (id) => { try { await api.markNotificationRead(session.token, id); await refreshSupportData(session); } catch (error) { setNotice(error.message); } }} onRefresh={() => refreshSupportData(session)} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "patientProgress" && activePatient) {
    return <AccessibilityScaleContext.Provider value={fontScale}><PatientProgressScreen {...sharedProps} patient={activePatient} role={currentUser?.role} token={session?.token} onBack={() => setScreen("supportHome")} /></AccessibilityScaleContext.Provider>;
  }

  return (
    <AccessibilityScaleContext.Provider value={fontScale}>
      <ProfileScreen
        {...sharedProps}
        secondary={screen === "supportProfiles"}
        onBack={() => setScreen("profiles")}
        onChoose={(role) => { if (role === "SUPPORT") setScreen("supportProfiles"); else { setSelectedRole(role); setScreen("auth"); } }}
        onSettings={() => setScreen("settings")}
      />
    </AccessibilityScaleContext.Provider>
  );
}

function mergeProgress(localEntries = [], remoteEntries = []) {
  const merged = new Map();
  for (const entry of localEntries) {
    const key = entry.clientId || entry.id;
    if (key) merged.set(key, entry);
  }
  for (const entry of remoteEntries) {
    const key = entry.clientId || entry.id;
    if (key) merged.set(key, { ...entry, synced: true });
  }
  return [...merged.values()].sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt));
}

const AccessibilityScaleContext = createContext(1);

const Text = memo(function Text({ style, ...props }) {
  const scale = useContext(AccessibilityScaleContext);
  const flattened = StyleSheet.flatten(style) || {};
  const baseSize = typeof flattened.fontSize === "number" ? flattened.fontSize : 14;
  const scaledStyle = {
    ...flattened,
    fontSize: Math.max(12, baseSize) * scale,
    ...(typeof flattened.lineHeight === "number" ? { lineHeight: Math.max(flattened.lineHeight, Math.max(12, baseSize) * 1.25) * scale } : {}),
  };
  return <NativeText {...props} allowFontScaling={false} style={scaledStyle} />;
});

const NORMAL_THEME = { background: COLORS.background, surface: COLORS.surface, text: COLORS.text, muted: COLORS.muted, border: COLORS.border, primary: COLORS.blue, navy: COLORS.navy, success: COLORS.green, danger: "#B42318" };
const DARK_THEME = { dark: true, background: "#101923", surface: "#192735", text: "#F2F6FA", muted: "#C2D3E1", border: "#526B80", primary: "#2366A6", navy: "#F1F6FB", success: "#83DEAD", danger: "#FFB2A9" };
const DARK_CONTRAST = { ...DARK_THEME, contrast: true, background: "#000000", surface: "#101010", text: "#FFFFFF", muted: "#FFFFFF", border: "#FFFFFF", primary: "#2369BD", navy: "#FFFFFF", success: "#9DFFAF", danger: "#FFB4B4" };
const DARK_COURSES = ["#203C54", "#20463C", "#514023", "#383252"];
const courseColor=(theme,i)=>theme.contrast?theme.surface:theme.dark?DARK_COURSES[i%4]:[COLORS.blueSoft,COLORS.greenSoft,COLORS.goldSoft,COLORS.blueSoft][i%4];
const HIGH_CONTRAST = { contrast: true, background: "#FFFFFF", surface: "#FFFFFF", text: "#000000", muted: "#252525", border: "#111111", primary: "#003B8E", navy: "#000000", success: "#006B32", danger: "#A00000" };
const COURSE_ICONS = {
  motor: require("./assets/course-motor.png"),
  cognitive: require("./assets/course-cognitive.png"),
  sensory: require("./assets/course-sensory.png"),
  communication: require("./assets/course-communication.png"),
};
const courseIconSource = (id) => COURSE_ICONS[id] || null;

function useWideLayout(minWidth = 700) {
  const { width } = useWindowDimensions();
  const scale = useContext(AccessibilityScaleContext);
  return width >= Math.min(minWidth, 560) * Math.max(1, scale * 0.7);
}

function Page({ children, theme, fontScale = 1, scroll = true }) {
  const { width, height } = useWindowDimensions();
  const compact = height < 440;
  const content = <View style={[styles.pageContent, compact && {gap: 6}]}>{children}</View>;
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]}>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      {scroll ? <ScrollView contentContainerStyle={[styles.pageScroll, {paddingHorizontal: width < 600 ? 12 : 24, paddingVertical: compact ? 6 : 16}]} keyboardShouldPersistTaps="handled">{content}</ScrollView> : content}
    </SafeAreaView>
  );
}

function Header({ title, subtitle, onBack, theme }) {
  const wide = useWideLayout(560);
  return (
    <View style={[styles.pageHeader, !wide && styles.stackedHeader]}>
      {onBack ? <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={onBack} style={styles.backButton}><Text style={[styles.backArrow, { color: theme.dark ? theme.text : theme.primary }]}>‹</Text><Text style={[styles.backLabel, { color: theme.dark ? theme.text : theme.primary }]}>Voltar</Text></Pressable> : <View style={styles.headerSpacer} />}
      <View style={[styles.pageHeaderText, !wide && {flex: 0, width: "100%"}]}>
        <Text style={[styles.pageTitle, { color: theme.navy }]}>{title}</Text>
        {!!subtitle && <Text style={[styles.pageSubtitle, { color: theme.muted }]}>{subtitle}</Text>}
      </View>
    </View>
  );
}

function Notice({ message, theme, onClose }) {
  if (!message) return null;
  return <Pressable onPress={onClose} style={[styles.notice, { borderColor: theme.border, backgroundColor: theme.surface }]}><Text style={[styles.noticeText, { color: theme.text }]}>{message}</Text><Text style={[styles.noticeClose, { color: theme.dark ? theme.text : theme.primary }]}>×</Text></Pressable>;
}

function useMenuSize() {
  const {width, height} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scale = useContext(AccessibilityScaleContext);
  return {width: Math.max(1, width - insets.left - insets.right), height: Math.max(1, height - insets.top - insets.bottom), scale};
}

function MenuFrame({theme, title, subtitle, onBack, actions, children, exercise=false, exerciseFooter=null, exerciseStatus=null}) {
  const {height, scale} = useMenuSize();
  const compact = height < 440 || scale > 1.4;
  return <SafeAreaView style={[styles.safeArea, {backgroundColor: theme.background}]}>
    <StatusBar hidden style={theme.dark ? "light" : "dark"}/>
    <View style={[fit.frame, compact && fit.frameCompact]}>
      {(title || onBack || actions) && <View style={fit.header}>
        {onBack && <Pressable accessibilityRole="button" onPress={onBack} style={[styles.backButton,{minHeight:48,padding:4}]}><Text style={[styles.backArrow,{color:theme.dark?theme.text:theme.primary}]}>‹</Text><Text style={[styles.backLabel,{color:theme.dark?theme.text:theme.primary}]}>Voltar</Text></Pressable>}
        <View style={fit.headerTitle}><Text numberOfLines={exercise?1:undefined} style={{fontSize: compact ? 16 : 25, fontWeight: "800", color: theme.navy}}>{title}</Text>{!!subtitle && !compact && <Text style={{color: theme.muted, fontSize: 13}}>{subtitle}</Text>}{exercise&&compact&&exerciseStatus}</View>
        {actions}
      </View>}
      <View style={fit.body}>{exercise&&!compact&&exerciseStatus}{children}</View>
      {exercise && exerciseFooter}
    </View>
  </SafeAreaView>;
}

function MenuGrid({items, renderItem, theme, minWidth = 220, minHeight = 86, maxColumns = 3, resetKey, centered=false}) {
  const {width, height, scale} = useMenuSize();
  const [area, setArea] = useState(null);
  const [page, setPage] = useState(0);
  const w = area?.width || width - 24;
  const h = area?.height || height - 100;
  const columns = Math.max(1, Math.min(maxColumns, Math.floor((w + 8) / (minWidth * Math.max(1, scale) + 8))));
  const rowHeight = Math.max(minHeight, 52) * Math.max(1, scale);
  const fullRows = Math.max(1, Math.floor((h + 8) / (rowHeight + 8)));
  const paged = items.length > columns * fullRows;
  const navHeight = Math.max(48, Math.ceil(22 * scale + 16)) + 8;
  const rows = paged ? Math.max(1, Math.floor((h - navHeight + 8) / (rowHeight + 8))) : fullRows;
  const perPage = columns * rows;
  const total = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(page, total - 1);
  useEffect(() => setPage(0), [resetKey, perPage]);
  const visible = items.slice(current * perPage, (current + 1) * perPage);
  return <View style={fit.body} onLayout={({nativeEvent: {layout}}) => setArea(old => old && Math.abs(old.width-layout.width)<1 && Math.abs(old.height-layout.height)<1 ? old : {width: layout.width, height: layout.height})}>
    <View style={fit.grid}>
      {Array.from({length: Math.ceil(visible.length / columns)}, (_, row) => <View key={row} style={[fit.gridRow,centered&&{justifyContent:"center"}]}>
        {visible.slice(row * columns, (row + 1) * columns).map((item, i) => <View key={item.id || item.clientId || item.value || item.key || row * columns + i} style={[fit.cell,centered&&{flex:0,width:Math.max(1,(w-8*(columns-1))/columns)}]}>{renderItem(item)}</View>)}
        {!centered&&Array.from({length: Math.max(0, columns - visible.slice(row * columns, (row + 1) * columns).length)}, (_, i) => <View key={`empty-${i}`} style={fit.cell}/>)}
      </View>)}
    </View>
    {total > 1 && <View style={fit.pager}><SmallButton label="‹ Anterior" theme={theme} disabled={current === 0} onPress={() => setPage(current-1)}/><Text accessibilityLiveRegion="polite" style={{color: theme.text, fontWeight: "700", fontSize: 14}}>{current+1} / {total}</Text><SmallButton label="Próxima ›" theme={theme} disabled={current === total-1} onPress={() => setPage(current+1)}/></View>}
  </View>;
}

function MenuCard({title, subtitle, theme, onPress, icon, iconSource, background, hideSubtitle = false}) {
  const {height, scale} = useMenuSize();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle} onPress={onPress} style={({pressed}) => [styles.profileCard, {flex:1,minHeight:0,minWidth:0,padding:height<440?8:16,marginBottom:0,gap:8,backgroundColor: background || theme.surface, borderColor: theme.border}, pressed && styles.pressed]}>
    {!!iconSource && <View style={[styles.modalityIcon,{backgroundColor:theme.dark||theme.contrast?theme.background:"rgba(255,255,255,0.18)"}]}><Image source={iconSource} resizeMode="contain" style={{width:Math.max(20,Math.min(32,26/Math.max(1,scale*0.85))),height:Math.max(20,Math.min(32,26/Math.max(1,scale*0.85))),tintColor:theme.navy}} accessible={false} /></View>}
    {!iconSource && !!icon && scale <= 1.5 && <View style={[styles.modalityIcon,{backgroundColor:theme.dark||theme.contrast?theme.background:COLORS.blueSoft}]}><Text style={[styles.modalityIconText,{color:theme.dark?theme.text:theme.primary}]}>{icon}</Text></View>}
    <View style={styles.cardText}><Text style={[styles.cardTitle,{color:theme.text}]}>{title}</Text>{!!subtitle && !hideSubtitle && (height >= 440 || scale <= 1.3) && <Text style={[styles.cardDescription,{color:theme.muted}]}>{subtitle}</Text>}</View>
    <Text style={[styles.chevron,{color:theme.muted}]}>›</Text>
  </Pressable>;
}

const fit = StyleSheet.create({
  frame: {flex: 1, width: "100%", maxWidth: 1200, alignSelf: "center", paddingHorizontal: 24, paddingVertical: 12, gap: 10},
  frameCompact: {paddingHorizontal: 12, paddingVertical: 6, gap: 6},
  header: {flexDirection: "row", alignItems: "center", gap: 8},
  headerTitle: {flex: 1, minWidth: 0},
  body: {flex: 1, minHeight: 0, gap: 6},
  grid: {flex: 1, minHeight: 0, gap: 8},
  gridRow: {flex: 1, minHeight: 0, flexDirection: "row", gap: 8},
  cell: {flex: 1, minWidth: 0, minHeight: 0},
  pager: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8},
  homeRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8},
  settingsCard: {flex: 1, minHeight: 0, padding: 8, gap: 5, borderWidth: 1, borderRadius: 14, justifyContent: "center"},
});

function ProfileScreen({ theme, secondary, onChoose, onSettings, onBack }) {
  const {height, width, scale} = useMenuSize();
  const compact = height < 460 || scale > 1.25;
  const tight = height < 340 || scale > 1.35;
  const padding = Math.max(12, Math.min(54, width * 0.05));
  const gap = compact ? Math.max(10, Math.min(30, width * 0.035)) : 70;
  const logoWidth = Math.min(220, (Math.min(width, 1120) - 2 * padding - gap) * 0.9 / 2.15);
  const options = secondary ? [
    { value: "SUPPORT_GROUP", label: "Familiar/Cuidador", description: "Acompanhe as atividades de quem você cuida.", icon: "●●", color: COLORS.greenSoft },
    { value: "PROFESSIONAL", label: "Profissional de saúde", description: "Acompanhe o progresso dos pacientes.", icon: "+", color: COLORS.blueSoft },
  ] : [
    { value: "PATIENT", label: "Paciente", description: "Acesse seus exercícios, níveis e conquistas.", icon: "●", color: COLORS.blueSoft },
    { value: "SUPPORT", label: "Familiar, cuidador ou profissional da saúde", description: "Acompanhe o progresso de pessoas vinculadas.", icon: "●●", color: COLORS.greenSoft },
  ];
  return <SafeAreaView style={[styles.safeArea, {backgroundColor: theme.background}]}>
    <StatusBar hidden style={theme.dark ? "light" : "dark"}/>
    <View style={[styles.profileLayout, {paddingHorizontal: padding, paddingVertical: compact ? 4 : 18, gap, maxWidth: 1120, minHeight: 0}]}>
      <View style={styles.profileIntro}>
        {secondary && <Pressable accessibilityRole="button" onPress={onBack} style={[styles.backButton, {padding: 4}]}><Text style={[styles.backLabel, {color:theme.dark ? theme.text : theme.primary}]}>‹ Voltar</Text></Pressable>}
        <Image source={theme.dark ? require("./assets/logo-branca.png") : require("./assets/logo.png")} accessibilityLabel="A.E.D.I.A., pássaro em voo" resizeMode="contain" style={{width: logoWidth, height: Math.min(logoWidth / 2, height * (tight ? 0.16 : 0.26)), alignSelf: "flex-start"}}/>
        {!tight && <Text style={[styles.brandSubtitle, {color: theme.muted}]}>Apoio, estímulo e desenvolvimento</Text>}
        <Text style={[styles.welcome, {color: theme.navy, marginTop: compact ? 8 : 25, fontSize: tight ? 18 : 25}]}>{secondary ? "Escolha seu perfil" : "Como você deseja acessar?"}</Text>
      </View>
      <View style={[styles.profileOptions, {flexShrink: 1, minHeight: 0, justifyContent:"center"}]}>
        <Text style={[styles.sectionLabel, {color: theme.dark ? theme.text : theme.primary, marginBottom: compact ? 5 : 12}]}>SELECIONE O PERFIL</Text>
        {options.map((role, index) => <Pressable key={role.value} accessibilityRole="button" accessibilityLabel={role.label} accessibilityHint={role.description} onPress={() => onChoose(role.value)} style={({pressed}) => [styles.profileCard, {minHeight: compact ? 48 : 96, padding: compact ? 8 : 16, marginBottom: index === options.length - 1 ? 0 : compact ? 8 : 14, gap: compact ? 4 : 8, backgroundColor: theme.surface, borderColor: theme.border}, pressed && styles.pressed]}>
          {(!tight || width >= 750) && <View style={[styles.profileIcon, {width:compact ? 40 : 55, minHeight:compact ? 40 : 55, backgroundColor:theme.contrast?theme.background:theme.dark?(role.value==="PATIENT"?DARK_COURSES[0]:DARK_COURSES[1]):role.color}]}><Text style={[styles.profileIconText, {color: theme.dark ? theme.text : theme.primary}]}>{role.icon}</Text></View>}
          <View style={[styles.cardText, {marginHorizontal: compact ? 4 : 14}]}><Text style={[styles.cardTitle, {color: theme.text}]}>{role.label}</Text>{!tight && <Text style={[styles.cardDescription, {color: theme.muted, marginTop: compact ? 2 : 5}]}>{role.description}</Text>}</View>
          <Text style={[styles.chevron, {color: theme.muted}]}>›</Text>
        </Pressable>)}
      </View>
    </View>
    <View style={{width:"100%", borderTopWidth:1, borderTopColor:theme.border, backgroundColor:theme.dark || theme.contrast ? theme.surface : "rgba(255,255,255,0.52)"}}>
      <View style={{width:"100%", maxWidth:1120, alignSelf:"center", paddingHorizontal:padding, paddingVertical:compact ? 2 : 8, alignItems:"center", justifyContent:"center"}}>
        <Pressable accessibilityRole="button" onPress={onSettings} style={[styles.bottomAction, {width:Math.max(logoWidth, Math.min(width - 2*padding, 100*scale)), minHeight:48, paddingHorizontal:0}]}><Text style={[styles.bottomIcon, {color: theme.dark ? theme.text : theme.primary}]}>⚙</Text><Text style={[styles.bottomLabel, {color: theme.muted}]}>Configurações</Text></Pressable>
      </View>
    </View>
  </SafeAreaView>;
}

function AuthScreen({ role, theme, fontScale, busy, onBack, onSubmit, notice, clearNotice }) {
  const [mode, setMode] = useState("login");
  const [privacyAccepted,setPrivacyAccepted]=useState(false);
  const [profession,setProfession]=useState("Medicina"),[registrationNumber,setRegistrationNumber]=useState(""),[registrationRegion,setRegistrationRegion]=useState("");
  const [supportRole, setSupportRole] = useState("FAMILY");
  const [name, setName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetStage,setResetStage]=useState(0),[code,setCode]=useState(""),[resetBusy,setResetBusy]=useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const roleName = role === "SUPPORT_GROUP" ? "Familiar/Cuidador" : ROLES.find((item) => item.value === role)?.label || "Paciente";
  const submit = async () => {
    if (!email.trim() || !password) return Alert.alert("Dados incompletos", "Informe e-mail e senha.");
    if (mode === "register") {
      if (!name.trim() || !birthDate.trim()) return Alert.alert("Dados incompletos", "Informe seu nome e data de nascimento.");
      if (password.length < 12) return Alert.alert("Senha curta", "Use uma senha com pelo menos 12 caracteres.");
      if(!privacyAccepted)return Alert.alert("Privacidade","Leia e aceite o aviso para cadastrar a conta.");
      if (password !== confirmPassword) return Alert.alert("Senhas diferentes", "Confira a confirmação da senha.");
    }
    const result=await onSubmit({ name: name.trim(), birthDate: birthDate.trim(), email: email.trim().toLowerCase(), password, role: role === "SUPPORT_GROUP" ? supportRole : role,profession,registrationNumber,registrationRegion,privacyAccepted }, mode === "register");
    if(result?.verificationRequired){setCode("");setMode("verify");}
  };
  if(mode==="verify")return <Page theme={theme}><Header title="Confirmar e-mail" theme={theme} onBack={()=>setMode("login")}/><Text style={{color:theme.text}}>Informe o código de seis dígitos enviado ao e-mail cadastrado. O código expira em 15 minutos.</Text><Field label="E-mail" value={email} editable={false} theme={theme}/><Field label="Código" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} theme={theme}/><PrimaryButton label="Confirmar" loading={resetBusy} disabled={code.length!==6||resetBusy} theme={theme} onPress={async()=>{setResetBusy(true);try{await api.verify(email.trim().toLowerCase(),password,code);setCode("");setMode("login");Alert.alert("E-mail confirmado","Entre com sua conta.");}catch(e){Alert.alert("Confirmação",e.message);}finally{setResetBusy(false);}}}/><SmallButton label="Voltar e solicitar novo código pelo login" theme={theme} onPress={()=>setMode("login")}/></Page>;
  if(mode==="reset")return <Page theme={theme}><Header title="Recuperar senha" onBack={()=>{setMode("login");setResetStage(0);setCode("");setPassword("");setConfirmPassword("");}} theme={theme}/><Field label="E-mail" value={email} onChangeText={setEmail} editable={resetStage===0&&!resetBusy} autoCapitalize="none" keyboardType="email-address" theme={theme}/>{resetStage===1&&<><Text style={{color:theme.muted}}>Confira a caixa de entrada e o spam. Código de seis dígitos, válido por 15 minutos.</Text><Field label="Código recebido por e-mail" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} theme={theme}/><Field label="Nova senha" value={password} onChangeText={setPassword} secureTextEntry={!showPassword} theme={theme}/><Field label="Confirmar nova senha" value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry={!showPassword} theme={theme}/><SmallButton label={showPassword?"Ocultar senha":"Ver senha"} theme={theme} onPress={()=>setShowPassword(v=>!v)}/></>}<PrimaryButton label={resetStage===0?"Enviar código":"Alterar senha"} disabled={resetBusy||!email.trim()||(resetStage===1&&(!/^\d{6}$/.test(code)||!password||!confirmPassword))} loading={resetBusy} theme={theme} onPress={async()=>{setResetBusy(true);try{if(resetStage===0){if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw Error("Informe um e-mail válido.");const result=await api.forgot(email.trim().toLowerCase());Alert.alert("Recuperação",result.message);setResetStage(1);setPassword("");setConfirmPassword("");}else{if(password!==confirmPassword)throw Error("As senhas são diferentes.");if(password.length<12)throw Error("Use pelo menos 12 caracteres.");const result=await api.reset(email,code,password);Alert.alert("Recuperação",result.message);setPassword("");setConfirmPassword("");setCode("");setResetStage(0);setMode("login");}}catch(e){Alert.alert("Recuperação",e.message);}finally{setResetBusy(false);}}}/>{resetStage===1&&<SmallButton label="Solicitar novo código / alterar e-mail" theme={theme} disabled={resetBusy} onPress={()=>{setResetStage(0);setCode("");setPassword("");setConfirmPassword("");}}/>}</Page>;
  return (
    <Page theme={theme}>
      <Header title={mode === "login" ? "Entrar" : "Criar conta"} subtitle={`Perfil: ${roleName}`} onBack={onBack} theme={theme} />
      <Notice message={notice} theme={theme} onClose={clearNotice} />
      <View style={[styles.formCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.formTitle, { color: theme.navy, fontSize: 20 }]}>{mode === "login" ? "Bem-vindo de volta" : "Preencha seus dados"}</Text>
        {mode === "register" && role === "SUPPORT_GROUP" && <View style={styles.tabRow}>{["FAMILY", "CAREGIVER"].map(value => <TabButton key={value} label={value === "FAMILY" ? "Familiar" : "Cuidador"} active={supportRole === value} onPress={() => setSupportRole(value)} theme={theme} />)}</View>}
        {mode === "register" && <><Field label="Nome completo" value={name} onChangeText={setName} placeholder="Seu nome" theme={theme} fontScale={fontScale} /><Field label="Data de nascimento (DD/MM/AAAA)" value={birthDate} onChangeText={setBirthDate} placeholder="DD/MM/AAAA" maxLength={10} theme={theme} fontScale={fontScale} /></>}
        <Field label="E-mail" value={email} onChangeText={setEmail} placeholder="seuemail@exemplo.com" keyboardType="email-address" autoCapitalize="none" theme={theme} fontScale={fontScale} />
        <Field label="Senha" value={password} onChangeText={setPassword} placeholder="Sua senha" secureTextEntry={!showPassword} theme={theme} fontScale={fontScale} />
        {mode==="register"&&role==="PROFESSIONAL"&&<ProfessionalFields {...{profession,setProfession,registrationNumber,setRegistrationNumber,registrationRegion,setRegistrationRegion,theme}}/>}
        {mode === "register" && <Field label="Confirmar senha" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repita a senha" secureTextEntry={!showPassword} theme={theme} fontScale={fontScale} />}
        {mode==="register"&&<><Text style={{color:theme.text}}>O A.E.D.I.A. é uma ferramenta educativa, não um diagnóstico. Os dados cadastrais e de prática são usados para a conta e o acompanhamento autorizado. O histórico é mantido enquanto necessário à conta; avisos por 30 dias. É possível excluir a conta em Configurações. Não armazenamos a gravação de fala ou respostas individuais. O envio online de fala depende de autorização separada.</Text><SettingRow title="Li e aceito o aviso de privacidade" value={privacyAccepted} onPress={()=>setPrivacyAccepted(v=>!v)} theme={theme}/></>}
        <SmallButton label={showPassword ? "Ocultar senha" : "Ver senha"} theme={theme} onPress={() => setShowPassword(v=>!v)}/><PrimaryButton label={mode === "login" ? "Entrar" : "Criar cadastro"} onPress={submit} loading={busy} theme={theme} />
        {mode==="login"&&<SmallButton label="Esqueci minha senha" theme={theme} onPress={()=>{setMode("reset");setResetStage(0);setCode("");setPassword("");setConfirmPassword("");}}/>}<Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={styles.formSwitch}><Text style={[styles.formSwitchText, { color: theme.dark ? theme.text : theme.primary }]}>{mode === "login" ? "Ainda não tem conta? Criar cadastro" : "Já possui conta? Fazer login"}</Text></Pressable>

      </View>
    </Page>
  );
}

function Field({ label, theme, ...props }) {
  const fontScale = useContext(AccessibilityScaleContext);
  delete props.fontScale;
  return <View style={styles.fieldGroup}><Text style={[styles.fieldLabel, { color: theme.text, fontSize: 13 }]}>{label}</Text><TextInput allowFontScaling={false} accessibilityLabel={props.accessibilityLabel || label} {...props} placeholderTextColor={theme.muted} style={[styles.textInput, { borderColor: theme.border, color: theme.text, backgroundColor: theme.surface, fontSize: 15 * fontScale }]} /></View>;
}

function PrimaryButton({ label, onPress, theme, loading = false, disabled = false }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: disabled || loading, busy: loading }} disabled={disabled || loading} onPress={onPress} style={({ pressed }) => [styles.primaryButton, { backgroundColor: theme.primary, opacity: disabled ? 0.5 : 1 }, pressed && styles.pressed]}>{loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>{label}</Text>}</Pressable>;
}

function PatientHomeScreen({ user, totalSeconds, completedCount, progress=[], recommendations=[],onRecommendation, theme, onBack, onSettings, onCourse, onAchievements, notice, clearNotice }) {
  const {height, width, scale} = useMenuSize();
  
  const [recommendationsOpen,setRecommendationsOpen]=useState(false);

  const compact = height < 440 || scale > 1.3;
  const stars = useMemo(()=>earnedStars(progress),[progress]);
    useEffect(() => {if (notice) { Alert.alert("A.E.D.I.A.", notice); clearNotice(); }}, [notice]);
  if(recommendationsOpen)return <MenuFrame title="Recomendações" theme={theme} onBack={()=>setRecommendationsOpen(false)}><MenuGrid theme={theme} items={recommendations} centered minWidth={200} minHeight={90} renderItem={r=><MenuCard theme={theme} title={`${DOMAINS.find(d=>d.id===r.domain)?.name||r.domain} · Nível ${r.level}`} subtitle={r.professionalName} onPress={()=>onRecommendation(r)}/>}/></MenuFrame>;

  const tight = height < 340 || scale > 1.35;
  const levelPadding = compact ? 8 : 15;
  return <SafeAreaView style={[styles.safeArea,{backgroundColor:theme.background}]}>
    <StatusBar hidden style={theme.dark ? "light" : "dark"}/>
    <View style={[styles.patientScreen,{paddingHorizontal:Math.max(12,Math.min(42,width*0.04)), paddingTop:compact?2:18,paddingBottom:compact?4:20, width:"100%", maxWidth:1144, alignSelf:"center", minHeight:0}]}>
      <View style={[styles.patientHeader,{marginBottom:compact?0:8, flexWrap:"nowrap"}]}>
        <View style={{flex:1,minWidth:0,alignItems:"flex-start"}}><Pressable accessibilityRole="button" onPress={onBack} style={[styles.backButton,{minHeight:48,padding:4}]}><Text style={[styles.backArrow,{color:theme.dark?theme.text:theme.primary}]}>‹</Text><Text style={[styles.backLabel,{color:theme.dark?theme.text:theme.primary}]}>Sair</Text></Pressable></View>
        {recommendations.length>0&&<View style={{alignItems:"center",flexShrink:1,maxWidth:"42%"}}><SmallButton label="Recomendações" theme={theme} onPress={()=>setRecommendationsOpen(true)}/></View>}
        <View style={{flex:1,minWidth:0,alignItems:"flex-end"}}><Pressable accessibilityRole="button" onPress={onSettings} style={[styles.settingsButton,{paddingVertical:5,paddingHorizontal:8,minHeight:48,borderWidth:1,borderRadius:12,borderColor:theme.border,maxWidth:"100%"}]}><Text style={[styles.settingsIcon,{color:theme.dark?theme.text:theme.primary}]}>⚙</Text><Text style={[styles.settingsLabel,{color:theme.dark?theme.text:theme.primary,fontWeight:"700"}]}>Configurações</Text></Pressable></View>
      </View>
      <View style={[styles.patientContent,{flex:1,minHeight:0,paddingBottom:0,gap:compact?4:10}]}>
        <View style={[styles.patientOverview,{gap:8}]}>
          <View style={[styles.patientGreeting,{marginTop:0}]}>{!tight && <Text style={[styles.eyebrow,{color:theme.dark?theme.text:theme.primary}]}>ÁREA DO PACIENTE</Text>}<Text style={[styles.patientTitle,{color:theme.navy,fontSize:tight?20:29,marginTop:compact?0:5}]}>Olá, {user.name?.split(" ")[0] || "Paciente"}!</Text></View>

        </View>
        <View style={[styles.levelArea,{flex:1,minHeight:0,marginTop:compact?0:10}]}>
          <View style={fit.homeRow}><Text style={[styles.sectionTitle,{color:theme.text,marginBottom:compact?3:12}]}>Cursos</Text></View>
          {width<700||scale>1.35?<MenuGrid items={DOMAINS} theme={theme} maxColumns={2} minHeight={65} minWidth={160} renderItem={d=><MenuCard title={d.name.split(" — ")[0]} theme={theme} onPress={()=>onCourse(d.id)} background={courseColor(theme,DOMAINS.indexOf(d))} iconSource={courseIconSource(d.id)}/>}/>:<View style={[styles.levelRow,{flex:1,minHeight:0,gap:compact?8:15,maxHeight:210}]}>{DOMAINS.map((domain,i)=><Pressable key={domain.id} accessibilityRole="button" accessibilityLabel={domain.name} onPress={()=>onCourse(domain.id)} style={({pressed})=>[styles.levelCard,{flex:1,minWidth:0,minHeight:0,padding:levelPadding,backgroundColor:courseColor(theme,i),borderColor:theme.dark||theme.contrast?theme.border:"rgba(23,105,170,0.1)",justifyContent:"center",alignItems:"center"},pressed&&styles.pressed]}><Image source={courseIconSource(domain.id)} resizeMode="contain" style={{width:tight?24:30,height:tight?24:30,marginBottom:compact?4:8,tintColor:theme.navy}} accessible={false} /><Text style={[styles.levelTitle,{color:theme.navy,marginTop:compact?2:8,fontSize:tight?14:17,textAlign:"center"}]}>{domain.name.split(" — ")[0]}</Text></Pressable>)}</View>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Conquistas e histórico" onPress={onAchievements} style={[styles.achievementCard,{minHeight:48,padding:compact?6:13,marginTop:compact?0:10,backgroundColor:theme.surface,borderColor:theme.border}]}>
          <View style={[styles.trophyCircle,{width:compact?34:46,height:compact?34:46,backgroundColor:theme.dark||theme.contrast?theme.background:COLORS.goldSoft}]}><Text style={[styles.trophy,{color:theme.dark||theme.contrast?theme.text:COLORS.gold}]}>★</Text></View>
          <View style={styles.achievementText}><Text style={[styles.achievementTitle,{color:theme.text}]}>Conquistas</Text>{!tight&&<Text style={[styles.achievementSubtitle,{color:theme.muted,marginTop:compact?0:4}]}>Veja suas medalhas, metas e progresso.</Text>}</View>
          <Text style={[styles.stars,{color:theme.dark||theme.contrast?theme.text:COLORS.gold,letterSpacing:compact?0:2}]}> {`★ ${stars}`}</Text>
        </Pressable>
      </View>
    </View>
  </SafeAreaView>;
}



function SmallButton({ label, onPress, theme, disabled = false }) {
  const {height,scale}=useMenuSize();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.smallButton, {minHeight:Math.max(48, Math.ceil(19*scale+12)),paddingVertical:height<440||scale>1.3?5:9,paddingHorizontal:height<440?8:12, borderColor: theme.border, opacity: disabled ? 0.45 : 1 }]}><Text style={[styles.smallButtonText, { color: theme.dark ? theme.text : theme.primary }]}>{label}</Text></Pressable>;
}


function CourseScreen({course,progress,theme,onBack,onSelect,level}) {
  const {width,height,scale}=useMenuSize();
  const unlocked=courseStage(progress,course);
  const [page,setPage]=useState(null);
  const lessons=useMemo(()=>LEVELS.filter(l=>l.id<=unlocked).flatMap(l=>courseCategories(l.id,course).map(c=>({id:`${l.id}:${c.id}`,category:c,level:l,done:progress.some(e=>e.completed&&e.level===l.id&&e.categoryId===c.id)}))),[course,unlocked,progress]);
  const recommendedIndex=level?.id&&level.id<unlocked?lessons.findIndex(l=>l.level.id===level.id&&!l.done):-1;
  const firstPending=lessons.findIndex(l=>!l.done);
  const next=Math.max(0,recommendedIndex>=0?recommendedIndex:firstPending>=0?firstPending:lessons.length-1);
  const count=Math.max(1,Math.min(5,Math.floor((width-36)/(135*Math.max(1,scale)))));
  const pages=Math.max(1,Math.ceil(lessons.length/count));
  const current=Math.min(pages-1,page??Math.floor(next/count));
  const visible=lessons.slice(current*count,(current+1)*count);
  const diameter=Math.max(48,Math.min(82,Math.floor((height-150)*0.43)));
  return <MenuFrame theme={theme} title={DOMAINS.find(d=>d.id===course)?.name} onBack={onBack}>
    <View style={{flex:1,minHeight:0,flexDirection:"row",alignItems:"center",justifyContent:"center",gap:6}}>
      {visible.map((l,i)=><View key={l.id} style={{flex:1,minWidth:0,alignItems:"center",justifyContent:"center",gap:4}}>
        <View style={{width:"100%",flexDirection:"row",alignItems:"center",justifyContent:"center"}}><View style={{flex:1,height:3,backgroundColor:i>0?theme.border:"transparent"}}/><Pressable accessibilityRole="button" accessibilityLabel={`${l.category.name}, etapa ${current*count+i+1}, ${l.level.title}${l.done?", concluída":""}`} onPress={()=>onSelect(l.level,l.category)} style={{width:diameter,height:diameter,borderRadius:diameter/2,borderWidth:3,borderColor:l.done?theme.success:theme.primary,backgroundColor:courseColor(theme,DOMAINS.findIndex(d=>d.id===course)),alignItems:"center",justifyContent:"center"}}><Text style={{fontSize:18,fontWeight:"800",color:theme.text}}>{l.done?"✓":current*count+i+1}</Text></Pressable><View style={{flex:1,height:3,backgroundColor:i<visible.length-1?theme.border:"transparent"}}/></View>
        <Pressable accessibilityRole="button" onPress={()=>onSelect(l.level,l.category)} style={{minHeight:48,justifyContent:"center",width:"100%"}}><Text style={{fontSize:14,fontWeight:"700",color:theme.text,textAlign:"center"}}>{l.category.name}</Text><Text style={{fontSize:12,color:theme.muted,textAlign:"center"}}>{l.level.title}</Text></Pressable>
      </View>)}
    </View>
    <View style={fit.pager}><SmallButton label="‹ Anterior" theme={theme} disabled={current===0} onPress={()=>setPage(current-1)}/><Text style={{color:theme.text}}>{current+1}/{pages}</Text><SmallButton label="Próxima ›" theme={theme} disabled={current===pages-1} onPress={()=>setPage(current+1)}/></View>
  </MenuFrame>;
}

function CategoryHomeScreen({ level, category, theme, onBack, onVocabulary, onStart, progress }) {
  const {height, scale} = useMenuSize();
  const compact = height < 440 || scale > 1.4;
  const completed = progress.filter(entry => entry.completed && entry.level === level.id && entry.categoryId === category.id).length;
  const options = category.tasks ? [TASK_MODALITY] : [{value: "VOCABULARY", label: "Ver vocabulário", description: "Estude as palavras", icon: "▤"}, ...MODALITIES];
  return <MenuFrame theme={theme} title={category.name} subtitle={`Nível ${level.id} — ${level.title} · ${completed} concluídos`} onBack={onBack}><MenuGrid items={options} theme={theme} minWidth={200} minHeight={compact ? 75 : 110} resetKey={category.id} renderItem={modality => <MenuCard title={modality.label} subtitle={modality.description} icon={modality.icon} hideSubtitle={compact} theme={theme} onPress={modality.value === "VOCABULARY" ? onVocabulary : () => onStart(modality)}/>}/></MenuFrame>;
}

function VocabularyScreen({ category, theme, settings, onBack }) {
  useEffect(()=>{const sub=AppState.addEventListener("change",state=>{if(state!=="active") cancelSpeech();});return()=>{sub.remove();cancelSpeech();};},[]);
  const {height, scale} = useMenuSize();
  const compact = height < 440 || scale > 1.4;
  return <MenuFrame theme={theme} title="Ver vocabulário" subtitle={category.name} onBack={onBack}><MenuGrid items={category.items} theme={theme} minWidth={160} minHeight={compact ? 110 : 160} maxColumns={4} resetKey={category.id} renderItem={item => <View style={[fit.settingsCard, {backgroundColor: theme.surface, borderColor: theme.border, alignItems: "center"}]}><Stimulus item={item} size={compact?32:48} theme={theme}/><Text style={{fontSize: 17, color: theme.text, fontWeight: "800", textAlign: "center"}}>{item.word}{item.letter ? ` · ${item.letter}` : ""}</Text><SmallButton label="♫ Ouvir" theme={theme} disabled={!settings.speechEnabled} onPress={() => speakClean(item.word,settings)}/></View>}/></MenuFrame>;
}

const TONES={grave:require("./assets/sounds/grave.wav"),agudo:require("./assets/sounds/agudo.wav"),dois:require("./assets/sounds/dois.wav"),tres:require("./assets/sounds/tres.wav"),subida:require("./assets/sounds/subida.wav"),descida:require("./assets/sounds/descida.wav"),alternado:require("./assets/sounds/alternado.wav"),alternado2:require("./assets/sounds/alternado2.wav")};
const ILLUSTRATIONS={copo:require("./assets/illustrations/copo.png"),panela:require("./assets/illustrations/panela.png"),geladeira:require("./assets/illustrations/geladeira.png"),garrafa:require("./assets/illustrations/garrafa.png"),envelope:require("./assets/illustrations/envelope.png"),livro:require("./assets/illustrations/livro.png"),chave:require("./assets/illustrations/chave.png"),relogio:require("./assets/illustrations/relogio.png")};
function Stimulus({item,size=60,theme}){const picture=ILLUSTRATIONS[normalizeSpeech(item.word)];return picture?<Image accessible={false} source={picture} resizeMode="contain" style={{width:size,height:size,alignSelf:"center",borderRadius:8}}/>:<NativeText accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" allowFontScaling={false} style={{fontSize:size,textAlign:"center"}}>{item.emoji}</NativeText>;}
function Avatar({user,size=52,theme}){return user?.avatar?<Image accessibilityLabel={`Foto de ${user.name}`} source={{uri:user.avatar}} style={{width:size,height:size,borderRadius:size/2,alignSelf:"center"}}/>:<View style={{width:size,height:size,borderRadius:size/2,backgroundColor:theme.border,alignItems:"center",justifyContent:"center",alignSelf:"center"}}><Text style={{color:theme.text,fontWeight:"700"}}>{user?.name?.slice(0,1)||"?"}</Text></View>;}
let speechGeneration=0;
function cancelSpeech(){speechGeneration++;return Promise.resolve(Speech.stop()).catch(()=>{});}
async function speakClean(text,settings) {
  if(!settings.speechEnabled) return;
  const pending=cancelSpeech();const generation=speechGeneration;await pending;
  if(generation!==speechGeneration)return;
  const clean=cleanSpeechText(text);
  if(clean) Speech.speak(clean,{language:"pt-BR",rate:settings.speechRate||0.82});
}
function usePracticeClock(stopAudio,permissionPrompt) {
  const total=useRef(0), last=useRef(null), start=useRef(null), paused=useRef(false), closed=useRef(false);
  const [elapsed,setElapsed]=useState(0), [isPaused,setPaused]=useState(false);
  const stopRef=useRef(stopAudio);stopRef.current=stopAudio;
  const tick=()=>{const now=Date.now();if(start.current!==null){total.current+=Math.max(0,Math.min(now,last.current+120000)-start.current);start.current=now;if(now>=last.current+120000){start.current=null;stopRef.current?.();}}return Math.floor(total.current/1000);};
  const touch=()=>{if(closed.current||paused.current||AppState.currentState==="background"||AppState.currentState==="inactive")return;tick();const now=Date.now();last.current=now;start.current=now;};
  const halt=()=>{const n=tick();start.current=null;setElapsed(n);stopRef.current?.();return n;};
  const finish=()=>{closed.current=true;return halt();};
  const toggle=()=>{if(paused.current){paused.current=false;setPaused(false);touch();}else{paused.current=true;setPaused(true);halt();}};
  useEffect(()=>{const timer=setInterval(()=>setElapsed(tick()),1000);const sub=AppState.addEventListener("change",state=>{if(state!=="active"){if(permissionPrompt?.current){tick();start.current=null;}else halt();}});return()=>{clearInterval(timer);sub.remove();stopRef.current?.();};},[]);
  return {elapsed,isPaused,touch,toggle,finish};
}
// Fixed-height controls and paginated choices: no scroll gesture in exercises.
function ExerciseAction({label,accessibilityLabel=label,theme,onPress,disabled=false,style}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled}} onPress={onPress} disabled={disabled} style={[styles.smallButton,{minHeight:48,minWidth:48,paddingHorizontal:7,paddingVertical:4,borderColor:theme.border,opacity:disabled ? 0.45 : 1,flexShrink:1},style]}><Text style={{color:theme.dark?theme.text:theme.primary,fontSize:14,fontWeight:"700",textAlign:"center"}}>{label}</Text></Pressable>;
}
function ExerciseFooter({theme, feedback, hintVisible, onHint, touchVisible, onTouch, onNext, nextLabel, leftHand}) {
  const {width,height,scale}=useMenuSize();
  const stacked=height>=350&&width<650*scale;
  return <View style={{flexShrink:0,flexDirection:stacked?"column":leftHand?"row-reverse":"row",alignItems:"center",gap:4}}>
    <View style={stacked?{alignSelf:"stretch",minHeight:Math.ceil(20*scale)}:{flex:1,minWidth:0,justifyContent:"center"}}>
      <Text accessible={false} importantForAccessibility="no-hide-descendants" style={{opacity:0,fontWeight:"700",textAlign:"center",fontSize:14}}>Tente novamente.</Text>
      <View style={[StyleSheet.absoluteFillObject,{justifyContent:"center"}]}><Text accessibilityLiveRegion="polite" style={{color:feedback?.type==="success"?theme.success:theme.danger,fontWeight:"700",textAlign:"center",fontSize:14}}>{feedback?(feedback.type==="success"?"Muito bem!":feedback.text):" "}</Text></View>
    </View>
    <View style={{flexDirection:leftHand?"row-reverse":"row",alignItems:"center",justifyContent:"center",gap:4,flexShrink:1,maxWidth:"100%"}}>
      <ExerciseAction label={hintVisible?"Fechar dica":"Dica"} theme={theme} onPress={onHint}/>
      {!!onTouch&&<ExerciseAction label={touchVisible?(width<720||scale>1.3?"Ocultar":"Ocultar opções"):width<720||scale>1.3?"Por toque":"Responder por toque"} accessibilityLabel={touchVisible?"Ocultar opções":"Responder por toque"} theme={theme} onPress={onTouch}/>} 
      <ExerciseAction label={nextLabel} theme={theme} disabled={feedback?.type!=="success"} onPress={onNext}/>
    </View>
  </View>;
}
function ExercisePrompt({text,theme,settings,onInstruction,onOptions,onExtra,extraLabel}){
  const {width,height,scale}=useMenuSize();
  const short=width<740||scale>1.3;
  const audio=settings.speechEnabled;
  const stacked=scale>1.4&&width<820||width<550;
  return <View style={{flexDirection:stacked?"column":settings.leftHand?"row-reverse":"row",alignItems:"center",gap:4,flexShrink:0}}>
    <Text style={{...(stacked?{alignSelf:"stretch"}:{flex:1,minWidth:0}),color:theme.text,fontWeight:"700",textAlign:"center",fontSize:height<350?14:16}}>{text}</Text>
    {audio&&(settings.readInstructions&&onInstruction||settings.readAnswers&&onOptions||onExtra)&&<View style={{flexDirection:settings.leftHand?"row-reverse":"row",gap:4,alignItems:"center",justifyContent:"center",flexShrink:1,maxWidth:"100%"}}>
    {audio&&settings.readInstructions&&!!onInstruction&&<ExerciseAction label={short?"Instruções":"Ouvir instruções"} accessibilityLabel="Ouvir instruções" theme={theme} onPress={onInstruction}/>}
    {audio&&settings.readAnswers&&!!onOptions&&<ExerciseAction label={short?"Opções":"Ouvir opções"} accessibilityLabel="Ouvir opções" theme={theme} onPress={onOptions}/>}
    {audio&&!!onExtra&&<ExerciseAction label={short?extraLabel.replace("Ouvir ",""):extraLabel} accessibilityLabel={extraLabel} theme={theme} onPress={onExtra}/>}
    </View>}
  </View>;
}
function ExerciseHint({text,theme,settings,onHear}){
  return <View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center",justifyContent:"center",gap:6}]}><Text style={{color:theme.text,fontWeight:"700",fontSize:18,textAlign:"center"}}>{text}</Text>{settings.speechEnabled&&<ExerciseAction label="Ouvir dica" theme={theme} onPress={onHear}/>}</View>;
}
function ExerciseGrid({items,renderItem,theme,resetKey,minWidth=105,minHeight=52,maxColumns=4}){
  const {width,height,scale}=useMenuSize();
  const [area,setArea]=useState(null),[page,setPage]=useState(0);
  const layout=exerciseGridLayout({width:area?.width??width*.65,height:area?.height??Math.max(48,height-180),count:items.length,scale,minWidth,minHeight,maxColumns});
  const {columns,perPage,pages}=layout,current=Math.min(page,pages-1),visible=items.slice(current*perPage,(current+1)*perPage);
  useEffect(()=>setPage(0),[resetKey,perPage]);
  return <View style={{flex:1,minWidth:0,minHeight:0,flexDirection:"row",alignItems:"stretch",gap:5}} onLayout={({nativeEvent:{layout:l}})=>setArea(old=>old&&Math.abs(old.width-l.width)<1&&Math.abs(old.height-l.height)<1?old:{width:l.width,height:l.height})}>
    {pages>1&&<View style={{justifyContent:"center"}}><ExerciseAction label="‹" accessibilityLabel={`Página anterior, ${current+1} de ${pages}`} theme={theme} disabled={current===0} onPress={()=>setPage(current-1)} style={{width:48}}/></View>}
    <View style={{flex:1,minWidth:0,minHeight:0,gap:5}}>{Array.from({length:Math.ceil(visible.length/columns)},(_,row)=><View key={row} style={{flex:1,minHeight:0,flexDirection:"row",gap:5}}>{visible.slice(row*columns,(row+1)*columns).map((item,i)=><View key={item.id??row*columns+i} style={{flex:1,minWidth:0,minHeight:0}}>{renderItem(item,current*perPage+row*columns+i)}</View>)}{Array.from({length:Math.max(0,columns-visible.slice(row*columns,(row+1)*columns).length)},(_,i)=><View key={`empty-${i}`} style={{flex:1,minWidth:0}}/>)}</View>)}</View>
    {pages>1&&<View style={{justifyContent:"center",alignItems:"center",gap:2}}><ExerciseAction label="›" accessibilityLabel={`Próxima página, ${current+1} de ${pages}`} theme={theme} disabled={current===pages-1} onPress={()=>setPage(current+1)} style={{width:48}}/></View>}
  </View>;
}
function ExerciseChoice({label,emoji,theme,onPress,disabled=false,number}){
  const {height,scale}=useMenuSize();
  return <Pressable accessibilityRole="button" accessibilityLabel={number?cleanSpeechText(`Opção ${number}, ${/^\d+$/.test(String(label))?"número ":""}${label}`):cleanSpeechText(label)} accessibilityState={{disabled}} onPress={onPress} disabled={disabled} style={({pressed})=>[styles.answerChoice,{flex:1,minHeight:48,minWidth:0,padding:4,flexDirection:"row",gap:4,borderColor:theme.border,backgroundColor:theme.surface,opacity:disabled ? 0.55 : 1},pressed&&styles.pressed]}>
    {!!number&&<Text style={{color:theme.muted,fontSize:12,fontWeight:"700"}}>{number}.</Text>}
    {!!emoji&&<Stimulus item={{word:label,emoji}} size={height<350||scale>1.3?24:32} theme={theme}/>}
    <Text style={{color:theme.text,fontSize:16,fontWeight:"700",textAlign:"center",flexShrink:1}}>{label}</Text>
  </Pressable>;
}

function ExerciseScreen({ level, category, modality, theme, fontScale, settings, onBack, onSave, onNext }) {
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [hintVisible, setHintVisible] = useState(false);
  const [selectedLetters, setSelectedLetters] = useState([]);
  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [memoryReady, setMemoryReady] = useState(modality.value !== "MEMORIZE" || (level === 1 && Boolean(category.items[0]?.letter)));
  const [finished, setFinished] = useState(false);
  const voiceGeneration=useRef(0), voiceActive=useRef(false), voiceStarting=useRef(false), permissionPrompt=useRef(false), lastAnswer=useRef(0);
  const counts=useRef({correctCount:0,errorCount:0});
  const cancelAudio=()=>{voiceGeneration.current++;voiceActive.current=false;voiceStarting.current=false;cancelSpeech();if(modality.value==="NAME")try{ExpoSpeechRecognitionModule.abort();}catch{} setListening(false);};
  const clock=usePracticeClock(cancelAudio,permissionPrompt);
  const elapsed=clock.elapsed;
  const saved = useRef(false);
  const currentItemRef = useRef(category.items[0]);
  const feedbackRef = useRef(null);
  const modalityName = modality.label;
  const item = category.items[index];
  currentItemRef.current = item;
  const choices = useMemo(() => shuffle([item,...shuffle((category.pool||category.items).filter(c=>c.id!==item.id)).slice(0,level)]), [category,index,level]);
  const usesLetterAnswer = (modality.value === "LISTEN" || modality.value === "WRITE" || (modality.value === "MEMORIZE" && level === 1)) && Boolean(item.letter);
  const expectedAnswer = usesLetterAnswer ? item.letter : item.word;
  const scrambledLetters = useMemo(() => {
    const letters=Array.from(normalizeSpeech(expectedAnswer).replace(/\s/g,""));
    const extras=shuffle(Array.from("abcdefghijklmnopqrstuvwxyz").filter(l=>!letters.includes(l))).slice(0,usesLetterAnswer?2:Math.max(0,level-1));
    return shuffle([...letters,...extras]);
  },[expectedAnswer,level,usesLetterAnswer]);

  useEffect(() => {
    const usesAuditoryMemory = modality.value === "MEMORIZE" && level === 1 && Boolean(item.letter);
    if (modality.value !== "MEMORIZE" || usesAuditoryMemory) {
      setMemoryReady(true);
      return undefined;
    }
    setMemoryReady(false);
    return undefined;
  }, [index, modality.value, level, item.letter]);

  useEffect(() => () => {
    voiceGeneration.current++;voiceActive.current=false;voiceStarting.current=false;
    if (modality.value === "NAME") { try { ExpoSpeechRecognitionModule.abort(); } catch {} }
    cancelSpeech();
  }, []);

  useEffect(() => {
    if (modality.value !== "NAME") return undefined;
    const resultListener = ExpoSpeechRecognitionModule.addListener("result", (event) => {
      if(!voiceActive.current) return;
      const candidates = (event.results || []).map((result) => result?.transcript || "").filter(Boolean);
      const displayTranscript = candidates[0] || "";
      if (displayTranscript) setTranscript(displayTranscript);
      if (event.isFinal) {
        voiceActive.current=false;setListening(false);clock.touch();
        const valid = candidates.some((candidate) => matchesSpokenWord(candidate, currentItemRef.current));
        const nextFeedback = valid
          ? { type: "success", text: "Muito bem! Você acertou." }
          : { type: "error", text: "Não consegui reconhecer a palavra. Tente novamente." };
        if(feedbackRef.current?.type!=="success"){counts.current[valid?"correctCount":"errorCount"]++;feedbackRef.current = nextFeedback;setFeedback(nextFeedback);}
      }
    });
    const errorListener = ExpoSpeechRecognitionModule.addListener("error", (event) => {
      if(!voiceActive.current)return;voiceActive.current=false;setListening(false);
      const messages = {
        "not-allowed": "A permissão do microfone foi negada. Ative-a nas configurações do aparelho.",
        "no-speech": "Não ouvi sua voz. Tente falar um pouco mais perto do microfone.",
        "network": "O serviço de reconhecimento de voz não está disponível no momento.",
        "language-not-supported": "O reconhecimento em português não está disponível neste aparelho.",
        "service-not-allowed": "Ative um serviço de reconhecimento de voz nas configurações do aparelho.",
        "audio-capture": "Não foi possível acessar o microfone. Verifique se ele está disponível.",
      };
      if (event.error !== "aborted") setSpeechError(messages[event.error] || event.message || "Não foi possível reconhecer a fala. Tente novamente.");
    });
    const noMatchListener = ExpoSpeechRecognitionModule.addListener("nomatch", () => {
      if(!voiceActive.current)return;voiceActive.current=false;setListening(false);
      setSpeechError("Não consegui identificar uma palavra. Tente falar novamente.");
    });
    const endListener = ExpoSpeechRecognitionModule.addListener("end", () => {voiceActive.current=false;setListening(false);});
    return () => { resultListener.remove(); errorListener.remove(); noMatchListener.remove(); endListener.remove(); };
  }, []);

  const recordSession = async (completed) => {
    if (saved.current) return;
    saved.current = true;
    const durationSeconds=clock.finish();
    if(!completed&&!durationSeconds&&!counts.current.correctCount&&!counts.current.errorCount)return;
    await onSave({
      activityId: `${category.id}:${modality.value}`,
      activityName: `${category.name} — ${modality.label}`,
      categoryId: category.id,
      categoryName: category.name,
      level,
      modality: modality.value,
      durationSeconds,
      domain:category.domain||"communication",
      ...counts.current,
      completed,
      recordedAt: new Date().toISOString(),
    });
  };

  const leaveExercise = async () => {
    cancelAudio();
    await recordSession(false);
    onBack();
  };

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { leaveExercise(); return true; });
    return () => sub.remove();
  });
  useEffect(() => { if (feedback?.type === "success" && settings.speechEnabled && settings.voiceFeedback) { speakClean(feedback.text,settings); } }, [feedback]);
  const playStimulus = () => {
    if (!settings.speechEnabled) {
      setSpeechError("A reprodução de áudio está desativada nas configurações.");
      return;
    }
    const phrase = (modality.value === "LISTEN" || (modality.value === "MEMORIZE" && level === 1)) && item.letter ? item.letter : item.word;
    clock.touch();cancelAudio();speakClean(phrase,settings);
  };

  const submitAnswer = (answer) => {
    if (clock.isPaused || feedbackRef.current?.type === "success" || (settings.preventRepeat && Date.now()-lastAnswer.current<400)) return;
    lastAnswer.current=Date.now();clock.touch();cancelAudio();
    const correct = normalizeSpeech(answer) === normalizeSpeech(expectedAnswer);
    const nextFeedback = correct
      ? { type: "success", text: "Muito bem! Você acertou." }
      : { type: "error", text: "Ainda não. Tente novamente." };
    counts.current[correct?"correctCount":"errorCount"]++;feedbackRef.current = nextFeedback;
    setFeedback(nextFeedback);
  };

  const startVoice = async (forceOnline=false) => {
    if(clock.isPaused||feedbackRef.current?.type==="success"||voiceStarting.current||voiceActive.current)return;
    voiceStarting.current=true;const generation=++voiceGeneration.current;clock.touch();setSpeechError("");setTranscript("");setFeedback(null);
    const current=()=>generation===voiceGeneration.current;
    try{
      await cancelSpeech();
      if(!await ExpoSpeechRecognitionModule.isRecognitionAvailable())throw Error("Reconhecimento indisponível. Verifique os serviços de voz do aparelho.");
      let offline=false;
      try{if(await ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()){
        if(Platform.OS==="ios")offline=true;
        else {const locales=await ExpoSpeechRecognitionModule.getSupportedLocales({androidRecognitionServicePackage:"com.google.android.as"});offline=(locales.installedLocales||[]).some(l=>/^pt-br(?:-|$)/i.test(String(l).replace(/_/g,"-")));}
      }}catch{}
      if(forceOnline)offline=false;
      if(!current())return;
      if(!offline){
        // Explicit consent for this attempt. No recording or transcript stored by A.E.D.I.A.
        const allowed=await new Promise(resolve=>Alert.alert("Reconhecimento online","O português offline não está disponível. O serviço de voz do sistema (Google/Apple ou outro instalado) poderá enviar áudio para seus servidores. Deseja permitir esta tentativa?",[{text:"Não, usar toque",style:"cancel",onPress:()=>resolve(false)},{text:"Permitir",onPress:()=>resolve(true)}],{cancelable:false}));
        if(!allowed||!current()){setSpeechError("Use a resposta por toque ou instale o idioma português offline.");return;}
      }
      permissionPrompt.current=true;
      let permission;
      try{permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();}finally{permissionPrompt.current=false;}
      if(!current())return;
      if(!permission.granted)throw Error("Autorize o microfone e o reconhecimento de fala nas configurações do aparelho.");
      // Android/iOS may report inactive briefly after dismissing the permission dialog.
      for(let i=0;i<15&&AppState.currentState!=="active"&&current();i++)await new Promise(r=>setTimeout(r,100));
      if(!current()||AppState.currentState!=="active")return;
      clock.touch();voiceActive.current=true;setListening(true);
      ExpoSpeechRecognitionModule.start({lang:"pt-BR",interimResults:true,maxAlternatives:5,continuous:false,requiresOnDeviceRecognition:offline,...(Platform.OS==="ios"?{iosTaskHint:"confirmation"}:{})});
    }catch(error){if(current()){voiceActive.current=false;setListening(false);setSpeechError(error?.message||"Não foi possível iniciar o microfone.");}}
    finally{if(current())voiceStarting.current=false;}
  };

  const nextItem = () => {
    if (feedbackRef.current?.type !== "success" || clock.isPaused) return;
    feedbackRef.current=null;
    cancelAudio();clock.touch();
    if (index < category.items.length - 1) {
      setIndex((value) => value + 1);
      setFeedback(null);
      feedbackRef.current = null;
      setHintVisible(false);
      setTranscript("");
      setSelectedLetters([]);
      setSpeechError("");
    } else {
      setFinished(true);
      recordSession(true);
    }
  };

  const chooseLetter = (letter, letterIndex) => {
    if (feedback?.type === "success") return;
    if (selectedLetters.some((part) => part.sourceIndex === letterIndex)) return;
    clock.touch();
    const next = [...selectedLetters, { letter, key: `${letterIndex}-${selectedLetters.length}`, sourceIndex: letterIndex }];
    setSelectedLetters(next);
    const built = next.map((part) => part.letter).join("");
    if (built.length >= normalizeSpeech(expectedAnswer).replace(/\s/g, "").length) submitAnswer(built);
  };

  const resetLetters = () => { clock.touch();setSelectedLetters([]); setFeedback(null); feedbackRef.current = null; };
  const currentWord = selectedLetters.map((part) => part.letter).join("");

  const instructions={LISTEN:item.letter?"Ouça e escolha a letra.":"Ouça e escolha a imagem.",NAME:"Observe a figura e diga o nome.",WRITE:item.letter?"Escolha a letra inicial.":"Monte a palavra na ordem correta.",MEMORIZE:memoryReady?"Qual imagem você viu?":"Observe e memorize."};
  const letterMemory=modality.value==="MEMORIZE"&&level===1&&Boolean(item.letter);
  const auditory=modality.value==="LISTEN"||letterMemory;
  const [showFallback,setShowFallback]=useState(false);
  // Keep the accessible touch alternative selected across questions.
  const {height,scale}=useMenuSize();
  if(finished)return <MenuFrame theme={theme} title="Atividade concluída" onBack={onBack}><View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center"}]}><Text style={{fontSize:30,color:theme.success}}>★ Parabéns!</Text><Text style={{color:theme.text}}>Todos os itens concluídos.</Text><Text style={{color:theme.muted}}>{formatDuration(elapsed)}</Text><PrimaryButton label="Próximo exercício" theme={theme} onPress={onNext}/></View></MenuFrame>;
  const canChoose=auditory||modality.value==="NAME"&&showFallback||modality.value==="MEMORIZE"&&!letterMemory&&memoryReady;
  const writing=modality.value==="WRITE";
  const instruction=modality.value==="NAME"&&showFallback?"Observe a figura e escolha o nome.":letterMemory?"Ouça e escolha a letra.":instructions[modality.value];
  const hintText=usesLetterAnswer&&item.letter?`A letra é ${item.letter}.`:item.hint||"Observe a figura com calma.";
  const say=phrase=>{clock.touch();cancelAudio();speakClean(phrase,settings);};
  const hearChoices=()=>say(speechOptions(writing?scrambledLetters.map(l=>l.toUpperCase()):choices.map(c=>usesLetterAnswer?c.letter:c.word)));
  const renderChoice=(choice,i)=><ExerciseChoice theme={theme} label={usesLetterAnswer?choice.letter:choice.word} emoji={usesLetterAnswer?null:choice.emoji} number={i+1} disabled={feedback?.type==="success"} onPress={()=>submitAnswer(usesLetterAnswer?choice.letter:choice.word)}/>;
  const studying=modality.value==="MEMORIZE"&&!letterMemory&&!memoryReady;
  const tight=height<400||scale>1.3;
  const visualSize=tight?36:56;
  return <MenuFrame exercise exerciseStatus={!clock.isPaused&&<View style={fit.homeRow}><Text style={{color:theme.muted}}>{index+1}/{category.items.length}</Text><View style={[styles.progressTrack,{flex:1,marginHorizontal:6}]}><View style={[styles.progressFill,{width:`${(index+(feedback?.type==="success"?1:0))/category.items.length*100}%`,backgroundColor:theme.primary}]}/></View><Text style={{color:theme.muted}}>{formatDuration(elapsed)}</Text></View>} exerciseFooter={!clock.isPaused&&<ExerciseFooter theme={theme} feedback={feedback?.type==="error"?{...feedback,text:"Tente novamente."}:feedback} hintVisible={hintVisible} onHint={()=>{clock.touch();cancelAudio();setHintVisible(v=>!v);}} touchVisible={showFallback} onTouch={modality.value==="NAME"?()=>{clock.touch();cancelAudio();setHintVisible(false);setShowFallback(v=>!v);}:null} onNext={nextItem} nextLabel={index===category.items.length-1?"Concluir":"Próximo"} leftHand={settings.leftHand}/>} title={`${category.name} · ${modalityName}`} theme={theme} onBack={leaveExercise} actions={<ExerciseAction label={clock.isPaused?"Retomar":"Pausar"} theme={theme} onPress={clock.toggle}/>}>
    {clock.isPaused?<Text style={{color:theme.text,textAlign:"center"}}>Atividade pausada</Text>:<>
    
    {hintVisible?<ExerciseHint text={hintText} theme={theme} settings={settings} onHear={()=>say(hintText)}/>:<>
      <ExercisePrompt text={instruction} theme={theme} settings={settings} onInstruction={()=>say(instruction)} onOptions={canChoose||writing?hearChoices:null}/>
      <View style={{flex:1,minHeight:0,flexDirection:settings.leftHand?"row-reverse":"row",gap:6}}>
        <View style={[fit.settingsCard,{flex:1,backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center",justifyContent:"center",padding:4,gap:4,flexDirection:tight?"row":"column"}]}>
          {auditory?<><ExerciseAction label="♫ Ouvir" accessibilityLabel="Ouvir estímulo" theme={theme} onPress={playStimulus} disabled={!settings.speechEnabled}/>{(settings.showAudioText||!settings.speechEnabled)&&<Text style={{color:theme.text,flexShrink:1,textAlign:"center"}}>{item.letter||item.word}</Text>}</>:<>{(modality.value!=="MEMORIZE"||!memoryReady)&&<Stimulus item={item} size={visualSize} theme={theme}/>}</>}
          {modality.value==="NAME"&&<ExerciseAction label={listening?"Parar":"🎙 Falar"} theme={theme} disabled={feedback?.type==="success"} onPress={listening?()=>ExpoSpeechRecognitionModule.stop():()=>startVoice()}/>}
          {writing&&<View style={{flexShrink:1,minWidth:0,alignItems:"center",gap:3}}><Text style={{color:theme.text,fontWeight:"700",fontSize:16,textAlign:"center"}}>{currentWord.toUpperCase()||"_ ".repeat(normalizeSpeech(expectedAnswer).length)}</Text><ExerciseAction label="Limpar" theme={theme} disabled={feedback?.type==="success"} onPress={resetLetters}/></View>}
          {studying&&<View style={{flexShrink:1,alignItems:"center",gap:3}}><Text style={{color:theme.text,textAlign:"center"}}>{item.word}</Text><ExerciseAction label="Pronto" theme={theme} onPress={()=>{clock.touch();cancelAudio();setMemoryReady(true);}}/></View>}
        </View>
        <View style={{flex:2,minWidth:0,minHeight:0,gap:3}}>
          {canChoose&&<ExerciseGrid items={choices} theme={theme} minWidth={115} minHeight={55} maxColumns={2} resetKey={`${index}-${showFallback}`} renderItem={renderChoice}/>}
          {modality.value==="NAME"&&!showFallback&&<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center"}]}><Text style={{color:theme.text,textAlign:"center"}}>{speechError?"Não foi possível reconhecer a fala.":listening?"Ouvindo…":transcript?`Reconhecido: ${transcript}`:"Toque em Falar ou responda por toque."}</Text>{!!speechError&&!listening&&<ExerciseAction label="Opções de voz" theme={theme} disabled={feedback?.type==="success"} onPress={()=>Alert.alert("Reconhecimento de voz",speechError,[{text:"Fechar",style:"cancel"},{text:"Tentar online",onPress:()=>startVoice(true)}])}/>}</View>}
          {writing&&<ExerciseGrid items={scrambledLetters.map((letter,i)=>({id:String(i),letter,i}))} theme={theme} minWidth={60} minHeight={48} maxColumns={5} resetKey={index} renderItem={(x,i)=><ExerciseChoice label={x.letter.toUpperCase()} number={i+1} theme={theme} disabled={selectedLetters.some(p=>p.sourceIndex===x.i)||feedback?.type==="success"} onPress={()=>chooseLetter(x.letter,x.i)}/>}/>}
          {studying&&<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,textAlign:"center"}}>Quando estiver pronto, toque em Pronto.</Text></View>}
        </View>
      </View>
    </>}
    </>}
  </MenuFrame>;
}

function formatDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return [hours, minutes, secs].map((value) => String(value).padStart(2, "0")).join(":");
}

function HistoryCards({entries, theme, emptyText}) {
  const {height, scale} = useMenuSize();
  return <MenuGrid items={entries.length ? entries : [{id: "empty"}]} theme={theme} minWidth={270} minHeight={120} maxColumns={3} renderItem={entry => entry.id === "empty" ? <EmptyState text={emptyText} theme={theme}/> : <View style={[fit.settingsCard, {backgroundColor: theme.surface, borderColor: theme.border}]}><Text style={{color: theme.text, fontSize: 15, fontWeight: "800"}}>{entry.activityName}</Text><Text style={{color: theme.muted, fontSize: 12}}>{new Date(entry.recordedAt).toLocaleDateString("pt-BR")} · {entry.completed ? "Concluído" : "Interrompido"}</Text><Text style={{color: theme.navy, fontWeight: "700"}}>{formatDuration(entry.durationSeconds)}</Text></View>}/>;
}

function AchievementsScreen({ totalSeconds, completedCount, progress, theme, onBack,settings,updateSettings }) {
  const [group,setGroup]=useState("menu"),[selected,setSelected]=useState(null);
  const history=useMemo(()=>[...progress].sort((a,b)=>new Date(b.recordedAt)-new Date(a.recordedAt)),[progress]);
  const {stars,week,awards}=useMemo(()=>({stars:earnedStars(history),week:weeklyStats(history),awards:medals(history)}),[history]);
  const goals=[{id:"weeklyGoal",title:"Minutos de prática",value:Math.floor(week.seconds/60),options:[0,15,30,45,60,90,120,180]},{id:"weeklyActivities",title:"Atividades concluídas",value:week.completed.length,options:[0,2,5,10,15,20,30]},{id:"weeklyDays",title:"Dias de prática",value:week.activeDays,options:[0,1,2,3,4,5,6,7]}];
  const [goalKey,setGoalKey]=useState(null);
  const goal=goals.find(g=>g.id===goalKey);
  const medal=awards.find(m=>m.id===selected);
  if(group==="medalTiers"&&medal)return <MenuFrame theme={theme} title={`Como conquistar: ${medal.title}`} onBack={()=>setGroup("medal")}><MenuGrid items={medal.targets.map((target,i)=>({id:String(i),target,i}))} theme={theme} minWidth={170} minHeight={78} maxColumns={3} renderItem={t=><View style={[fit.settingsCard,{borderWidth:2,borderColor:theme.contrast?theme.border:["#A56839","#8293A8","#C89A29","#608F9F","#4B92D0","#9474C4"][t.i],backgroundColor:theme.surface}]}><Text style={{color:theme.text,fontWeight:"800"}}>{["Bronze","Prata","Ouro","Platina","Diamante","Mestre"][t.i]} {medal.n>=t.target?"✓":""}</Text><Text style={{color:theme.text}}>{t.target} {medal.unit}</Text><Text style={{color:theme.muted}}>★ +{[1,2,3,5,8,13][t.i]}</Text></View>}/></MenuFrame>;
  if(group==="medal"&&medal)return <MenuFrame theme={theme} title={medal.title} onBack={()=>setGroup("medals")}>
    <View style={[fit.settingsCard,{borderWidth:3,borderColor:theme.contrast?theme.border:medal.color||theme.border,backgroundColor:theme.surface,alignItems:"center"}]}><Text style={{fontSize:22,color:theme.text,fontWeight:"800"}}>{medal.achieved?"★":"○"} {medal.value}</Text><Text style={{color:theme.text,textAlign:"center"}}>{medal.n} {medal.unit}</Text><Text style={{color:theme.text,textAlign:"center"}}>★ {medal.reward} estrelas conquistadas</Text></View>
    <SmallButton label="Como conquistar e próximos patamares" theme={theme} onPress={()=>setGroup("medalTiers")}/>
  </MenuFrame>;
  if(group==="medals")return <MenuFrame theme={theme} title="Medalhas" onBack={()=>setGroup("menu")}><MenuGrid items={awards} theme={theme} minWidth={200} minHeight={85} renderItem={m=><Pressable accessibilityRole="button" accessibilityLabel={`${m.title}: ${m.value}`} onPress={()=>{setSelected(m.id);setGroup("medal");}} style={[fit.settingsCard,{borderWidth:3,borderColor:theme.contrast?theme.border:m.color||theme.border,backgroundColor:theme.surface}]}><Text style={{color:theme.text,fontWeight:"800"}}>{m.title}</Text><Text style={{color:theme.text}}> {m.achieved?"★":"○"} {m.value}</Text><Text style={{color:theme.muted}}>{m.subtitle}</Text></Pressable>}/></MenuFrame>;
  if(group==="goalOptions"&&goal)return <MenuFrame theme={theme} title={goal.title} onBack={()=>setGroup("goals")}><MenuGrid items={goal.options.map(n=>({id:String(n),n}))} theme={theme} minWidth={140} minHeight={65} maxColumns={4} renderItem={g=><MenuCard theme={theme} title={g.n?String(g.n):"Sem meta"} subtitle={settings[goal.id]===g.n?"Selecionado":undefined} onPress={()=>{updateSettings({[goal.id]:g.n});setGroup("goals");}}/>}/></MenuFrame>;
  if(group==="goals")return <MenuFrame theme={theme} title="Metas semanais" subtitle="Segunda a domingo · escolha seu ritmo" onBack={()=>setGroup("menu")}><MenuGrid items={goals} theme={theme} minWidth={200} minHeight={100} renderItem={g=><Pressable accessibilityRole="button" accessibilityLabel={`Ajustar ${g.title}`} onPress={()=>{setGoalKey(g.id);setGroup("goalOptions");}} style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"800"}}>{g.title}</Text><Text style={{color:theme.text}}>{settings[g.id]?`${g.value} / ${settings[g.id]}${g.value>=settings[g.id]?" ✓":""}`:"Sem meta"}</Text><View style={[styles.progressTrack,{height:8}]}><View style={[styles.progressFill,{width:`${settings[g.id]?Math.min(100,g.value/settings[g.id]*100):0}%`,backgroundColor:theme.success}]}/></View><Text style={{color:theme.muted}}>Alterar meta ›</Text></Pressable>}/></MenuFrame>;
  if(group==="history") return <MenuFrame theme={theme} title="Histórico de utilização" subtitle="Todo o histórico" onBack={()=>setGroup("menu")}><HistoryCards entries={history} theme={theme} emptyText="Nenhuma atividade registrada."/></MenuFrame>;
  return <MenuFrame theme={theme} title="Conquistas" onBack={onBack}><MenuGrid theme={theme} minWidth={180} minHeight={78} items={[{id:"time", title:"Tempo total",value:formatDuration(totalSeconds)}, {id:"completed", title:"Concluídos",value:String(completedCount)}, {id:"stars",title:"Estrelas",value:`★ ${stars}`},{id:"medals",title:"Medalhas",value:`${awards.filter(a=>a.achieved).length} / ${awards.length}`,action:()=>setGroup("medals")},{id:"goals",title:"Metas semanais",value:"Ver metas",action:()=>setGroup("goals")},{id:"history",title:"Histórico",value:"Ver atividades",action:()=>setGroup("history")}]} renderItem={item=>item.action?<MenuCard title={item.title} subtitle={item.value} theme={theme} onPress={item.action}/>:<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.muted,fontWeight:"700"}}>{item.title}</Text><Text style={{color:theme.navy,fontSize:20,fontWeight:"800"}}>{item.value}</Text></View>}/></MenuFrame>;
}

function EmptyState({ text, theme }) {
  return <View style={[styles.emptyState, { backgroundColor: theme.surface, borderColor: theme.border }]}><Text style={[styles.emptyStateText, { color: theme.muted }]}>{text}</Text></View>;
}

function SupportHomeScreen({ user, links, notifications, theme, busy, onBack, onSettings, onRequest, onOpenPatient, onMarkRead, onRefresh, notice, clearNotice }) {
  const labels=supportLabels(user.role);
  const [patientEmail, setPatientEmail] = useState("");
  const [tab, setTab] = useState("menu");
  const linked = links.filter(item => item.status === "APPROVED");
  const pending = links.filter(item => item.status === "PENDING");
  useEffect(() => {if (notice) {Alert.alert("A.E.D.I.A.", notice); clearNotice();}}, [notice]);
  if (tab === "new") return <Page theme={theme}><Header title="Solicitar acompanhamento" onBack={() => setTab("menu")} theme={theme}/><Field label={labels.email} value={patientEmail} onChangeText={setPatientEmail} placeholder="email@exemplo.com" keyboardType="email-address" autoCapitalize="none" theme={theme}/><PrimaryButton label="Enviar solicitação" onPress={async () => {await onRequest(patientEmail); setPatientEmail("");}} theme={theme} loading={busy} disabled={!patientEmail.trim()}/></Page>;
  if (tab !== "menu") {
    const data = tab === "patients" ? linked : tab === "requests" ? pending : notifications;
    return <MenuFrame theme={theme} title={tab === "patients" ? labels.plural : tab === "requests" ? "Solicitações" : "Notificações"} onBack={() => setTab("menu")} actions={<SmallButton label="Atualizar" theme={theme} onPress={onRefresh}/>}><MenuGrid theme={theme} items={data.length ? data : [{id:"empty"}]} minWidth={270} minHeight={tab === "notifications" ? 170 : 100} maxColumns={2} resetKey={tab} renderItem={entry => entry.id === "empty" ? <EmptyState text="Nenhum registro." theme={theme}/> : tab === "patients" ? <MenuCard title={entry.patient?.name && entry.patient.name!=="Paciente" ? entry.patient.name : labels.singular} subtitle={labels.singular} theme={theme} onPress={() => onOpenPatient(entry.patient)}/> : tab === "requests" ? <View style={[fit.settingsCard, {backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"800"}}>{entry.patient?.name && entry.patient.name!=="Paciente" ? entry.patient.name : labels.singular}</Text><Text style={{color:theme.muted}}>{labels.singular}</Text><Text style={{color:theme.navy}}>Aguardando autorização</Text></View> : <View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"800"}}>{entry.type==="ABSENCE"?`${labels.singular} sem atividade`:entry.title}</Text><Text style={{color:theme.muted,fontSize:12}}>{entry.message?.replace(/^O paciente\b/,labels.article)}</Text>{!entry.readAt && <SmallButton label="Marcar como lida" theme={theme} onPress={() => onMarkRead(entry.id)}/>}</View>}/></MenuFrame>;
  }
  const items = [{id:"patients",title:labels.plural,subtitle:`${linked.length} com acesso autorizado`},{id:"new",title:"Solicitar acompanhamento"},{id:"requests",title:"Solicitações",subtitle:`${pending.length} pendentes`}];
  if (["FAMILY","CAREGIVER"].includes(user.role)) items.push({id:"notifications",title:"Notificações",subtitle:`${notifications.filter(n => !n.readAt).length} não lidas`});
  return <MenuFrame theme={theme} title={`Olá, ${user.name?.split(" ")[0] || "Usuário"}!`} subtitle="Área de acompanhamento" actions={<><SmallButton label="⚙ Configurações" onPress={onSettings} theme={theme}/><SmallButton label="Sair" onPress={onBack} theme={theme}/></>}><MenuGrid items={items} theme={theme} minWidth={220} minHeight={85} renderItem={item => <MenuCard title={item.title} subtitle={item.subtitle} theme={theme} onPress={() => setTab(item.id)}/>}/></MenuFrame>;
}

function TabButton({ label, active, onPress, theme }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onPress={onPress} style={[styles.tabButton, { backgroundColor: active ? theme.primary : theme.surface, borderColor: theme.border }]}><Text style={[styles.tabButtonText, { color: active ? "#FFFFFF" : theme.text }]}>{label}</Text></Pressable>;
}

function PatientProgressScreen({ patient, theme, onBack,role,token }) {
  const [period,setPeriod]=useState(30);
  const [detail,setDetail]=useState(false);
  const [recDomain,setRecDomain]=useState("communication"),[recLevel,setRecLevel]=useState(1),[recBusy,setRecBusy]=useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const entries = (patient.progress || []).filter(e=>period===0 || new Date(e.recordedAt).getTime()>=Date.now()-period*86400000);
  const stats=activityStats(entries);
  const lifetime=period===0?patient.stats:null;
  const completed = stats.completed;
  const total = lifetime?.durationSeconds??stats.seconds;
  const completedTotal=lifetime?.completed??completed.length;
  const interruptedTotal=lifetime?.interrupted??(entries.length-completed.length);
  if(detail)return <MenuFrame theme={theme} title="Recomendar atividade" onBack={()=>setDetail(false)}><MenuGrid items={DOMAINS} theme={theme} minWidth={180} minHeight={65} maxColumns={4} renderItem={d=><MenuCard theme={theme} title={d.name.split(" — ")[0]} subtitle={recDomain===d.id?"Selecionado":undefined} onPress={()=>setRecDomain(d.id)}/>}/><View style={fit.homeRow}>{LEVELS.map(l=><TabButton key={l.id} label={l.title} active={recLevel===l.id} theme={theme} onPress={()=>setRecLevel(l.id)}/>)}</View><PrimaryButton label="Enviar recomendação" loading={recBusy} theme={theme} onPress={async()=>{setRecBusy(true);try{await api.recommend(token,patient.id,recDomain,recLevel);Alert.alert("Recomendação","Enviada ao paciente.");setDetail(false);}catch(e){Alert.alert("Recomendação",e.message);}finally{setRecBusy(false);}}}/></MenuFrame>;
  if (historyOpen) return <MenuFrame theme={theme} title="Atividades" onBack={() => setHistoryOpen(false)}><HistoryCards entries={[...entries].sort((a,b) => new Date(b.recordedAt)-new Date(a.recordedAt))} theme={theme} emptyText="Nenhum registro sincronizado."/></MenuFrame>;
  return <MenuFrame theme={theme} title={patient.name || supportLabels(role).singular} subtitle="Progresso no aplicativo" onBack={onBack} actions={<SmallButton label={`${period===0?"Todo o histórico":period+" dias"}`} theme={theme} onPress={()=>setPeriod(period===7?30:period===30?0:7)}/> }><MenuGrid theme={theme} minWidth={220} minHeight={100} items={[{id:"time", title:"Tempo registrado", value:formatDuration(total)}, {id:"completed",title:"Exercícios concluídos", value:String(completedTotal)},{id:"days",title:"Dias ativos",value:String(lifetime?.activeDays??stats.activeDays)},{id:"interrupted",title:"Interrompidos",value:String(interruptedTotal)},{id:"correct",title:"Acertos registrados",value:entries.some(e=>e.correctCount!=null)?String(lifetime?.correct??stats.correct):"Sem dados"},{id:"errors",title:"Erros registrados",value:entries.some(e=>e.errorCount!=null)?String(lifetime?.errors??stats.errors):"Sem dados"},...DOMAINS.map(d=>({id:d.id,title:d.name.split(" — ")[0],value:String(lifetime?.[d.id]??completed.filter(e=>domainOf(e)===d.id).length)}))]} renderItem={item => <View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"700"}}>{item.title}</Text><Text style={{color:theme.navy,fontSize:24,fontWeight:"800"}}>{item.value}</Text></View>}/><View style={fit.homeRow}><SmallButton label="Ver atividades" theme={theme} onPress={()=>setHistoryOpen(true)}/>{role==="PROFESSIONAL"&&<SmallButton label="Recomendar" theme={theme} onPress={()=>setDetail(true)}/>}</View></MenuFrame>;
}

function SettingsScreen({ settings, updateSettings, user, theme, links=[],busy,onRefresh,onRespond,onEdit,onPrivacy,onVerification, onBack, notice, clearNotice }) {
  const toggle = key => updateSettings({[key]: !settings[key]});
  const scale = Math.max(1, Math.min(2, Number(settings.textScale) || 1));
  const [group, setGroup] = useState("menu");
  useEffect(() => { if (user?.role === "PATIENT" && group === "menu") void onRefresh?.(); }, [user?.id, group]);
  const items = [{id: "darkMode", title: "Modo escuro"}, {id: "highContrast", title: "Alto contraste"}, {id: "textScale", title: "Tamanho do texto"}];
  const audio = [{id:"readAnswers",title:"Ouvir alternativas"},{id:"leftHand",title:"Comandos para mão esquerda"},{id:"preventRepeat",title:"Evitar toques repetidos"},{id:"speechRate",title:"Velocidade do áudio"},{id: "speechEnabled", title: "Áudio das atividades"}, {id: "readInstructions", title: "Ouvir instruções"}, {id: "voiceFeedback", title: "Feedback por voz"}, {id: "motorGrid", title: "Alvos lado a lado"}, {id: "showAudioText", title: "Mostrar texto dos áudios"}];
  const notifications = user?.role === "PATIENT" ? [{id: "remindersEnabled", title: "Lembretes de atividades"}] : ["FAMILY", "CAREGIVER"].includes(user?.role) ? [{id: "notifyAbsence", title: "Avisos de ausência"}, {id: "notifyCompletion", title: "Avisos de conclusão"}] : [];
  useEffect(() => {if (notice) {Alert.alert("A.E.D.I.A.", notice); clearNotice();}}, [notice]);
  if (group === "access") return <AccessScreen links={links} theme={theme} busy={busy} onRefresh={onRefresh} onBack={()=>setGroup("menu")} onRespond={onRespond}/>;
  if (group === "text") return <MenuFrame theme={theme} title="Tamanho do texto" onBack={() => setGroup("visual")}><View style={[fit.settingsCard, {backgroundColor: theme.surface, borderColor: theme.border, alignItems: "center"}]}><Text style={{color: theme.text, fontSize: 22, fontWeight: "800"}}>{Math.round(scale*100)}%</Text><View style={fit.homeRow}><SmallButton label="−" onPress={() => updateSettings({textScale: Math.max(1, Math.round((scale-0.1)*10)/10)})} disabled={scale <= 1} theme={theme}/><SmallButton label="+" onPress={() => updateSettings({textScale: Math.min(2, Math.round((scale+0.1)*10)/10)})} disabled={scale >= 2} theme={theme}/><SmallButton label="Restaurar" onPress={() => updateSettings({textScale: 1})} theme={theme}/></View></View></MenuFrame>;
  if (group !== "menu") return <MenuFrame theme={theme} title={group === "visual" ? "Aparência" : group === "audio" ? "Acessibilidade" : "Notificações"} onBack={() => setGroup("menu")}><MenuGrid theme={theme} items={group === "visual" ? items : group === "audio" ? audio : notifications} minWidth={230} minHeight={80} resetKey={group} renderItem={item => item.id === "speechRate" ? <MenuCard title="Velocidade do áudio" subtitle={String(Math.round((settings.speechRate||0.82)*100))+"%"} theme={theme} onPress={()=>updateSettings({speechRate:(settings.speechRate||0.82)>=1?0.6:Math.round(((settings.speechRate||0.82)+0.1)*100)/100})}/> : item.id === "textScale" ? <MenuCard title={item.title} subtitle={`${Math.round(scale*100)}%`} theme={theme} onPress={() => setGroup("text")}/> : <SettingRow title={item.title} value={settings[item.id]} onPress={() => toggle(item.id)} theme={theme} compact/>}/></MenuFrame>;
  const groups = [{id: "visual", title: "Aparência", action: () => setGroup("visual")}];
  if (!user || user.role === "PATIENT") groups.push({id: "audio", title: "Acessibilidade", action: () => setGroup("audio")});
  if (notifications.length) groups.push({id: "notifications", title: "Notificações", action: () => setGroup("notifications")});
  if (user) groups.push({id: "profile", title: "Editar perfil", action: onEdit},{id:"privacy",title:"Gerenciar conta",action:onPrivacy});
  if(user?.role==="PROFESSIONAL")groups.push({id:"verification",title:"Registro profissional",action:onVerification});
  if(user?.role==="PATIENT")groups.push({id:"access",title:`Acessos (${links.filter(l=>l.status==="PENDING").length})`,action:()=>setGroup("access")});
  return <MenuFrame theme={theme} title="Configurações" onBack={onBack}><MenuGrid theme={theme} items={groups} minWidth={210} minHeight={80} renderItem={item => <MenuCard title={item.title} theme={theme} onPress={item.action}/>}/></MenuFrame>;
}

function AccessScreen({links,theme,busy,onRefresh,onBack,onRespond}) {
  const [tab,setTab]=useState("PENDING");
  const [refreshing,setRefreshing]=useState(false);
  const refreshingRef=useRef(false);
  const refresh=async()=>{
    if(refreshingRef.current)return;
    refreshingRef.current=true;setRefreshing(true);
    try{await onRefresh?.();}finally{refreshingRef.current=false;setRefreshing(false);}
  };
  useEffect(()=>{void refresh();},[]);
  const pending=links.filter(link=>link.status==="PENDING");
  const approved=links.filter(link=>link.status==="APPROVED");
  const visible=tab==="PENDING"?pending:approved;
  const {height,scale}=useMenuSize();
  const compact=height<440||scale>1.3;
  return <MenuFrame title="Acessos" theme={theme} onBack={onBack} actions={<SmallButton label={refreshing?"Atualizando...":"Atualizar"} theme={theme} disabled={refreshing||busy} onPress={refresh}/>}>
    <View style={[fit.homeRow,{justifyContent:"center"}]}>
      <TabButton label={`Pendentes (${pending.length})`} active={tab==="PENDING"} theme={theme} onPress={()=>setTab("PENDING")}/>
      <TabButton label={`Autorizados (${approved.length})`} active={tab==="APPROVED"} theme={theme} onPress={()=>setTab("APPROVED")}/>
    </View>
    <MenuGrid items={visible.length?visible:[{id:"empty"}]} theme={theme} minWidth={280} minHeight={compact?160:190} maxColumns={2} resetKey={tab} renderItem={link=>link.id==="empty"?<EmptyState theme={theme} text={refreshing?"Consultando acessos...":tab==="PENDING"?"Nenhuma solicitação pendente.":"Nenhum acesso autorizado."}/>:<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}>{!compact&&<Avatar user={link.supporter} size={36} theme={theme}/>}<View style={{flex:1,minWidth:0}}><Text style={{color:theme.text,fontSize:16,fontWeight:"800"}}>{link.supporter?.name||"Usuário"}</Text><Text style={{color:theme.muted}}>{ROLES.find(r=>r.value===link.supporter?.role)?.label||"Responsável"}</Text></View></View>
      <View style={[fit.homeRow,{justifyContent:"center",flexWrap:"wrap"}]}>{tab==="PENDING"&&<SmallButton label="Autorizar" theme={theme} disabled={busy||refreshing} onPress={()=>onRespond(link.id,true)}/>}<SmallButton label={tab==="APPROVED"?"Revogar":"Recusar"} theme={theme} disabled={busy||refreshing} onPress={()=>onRespond(link.id,false)}/></View>
    </View>}/>
  </MenuFrame>;
}

const PROFESSIONS=["Medicina","Fonoaudiologia","Fisioterapia","Terapia ocupacional","Psicologia","Enfermagem"];
function ProfessionalFields({profession,setProfession,registrationNumber,setRegistrationNumber,registrationRegion,setRegistrationRegion,theme}){
  return <><Text style={{color:theme.text,fontWeight:"700"}}>Profissão</Text><View style={{flexDirection:"row",flexWrap:"wrap",gap:5}}>{PROFESSIONS.map(p=><TabButton key={p} label={p} active={p===profession} theme={theme} onPress={()=>setProfession(p)}/>)}</View><Field label="Número de registro" value={registrationNumber} onChangeText={setRegistrationNumber} maxLength={24} theme={theme}/><Field label="Região do conselho (UF ou número)" value={registrationRegion} onChangeText={setRegistrationRegion} maxLength={12} theme={theme}/></>;
}
function VerificationScreen({theme,token,onBack}){
  const [profession,setProfession]=useState("Medicina"),[registrationNumber,setRegistrationNumber]=useState(""),[registrationRegion,setRegistrationRegion]=useState(""),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{api.getVerification(token).then(({verification:v})=>{if(v){setProfession(v.profession);setRegistrationNumber(v.registrationNumber);setRegistrationRegion(v.registrationRegion);setStatus(v.status);}}).catch(e=>Alert.alert("Registro",e.message));},[token]);
  return <Page theme={theme}><Header title="Registro profissional" theme={theme} onBack={onBack}/><Text style={{color:theme.text}}>Situação: {({PENDING:"Em análise",APPROVED:"Aprovado",REJECTED:"Recusado",REVOKED:"Revogado"})[status]||"Não informada"}. Alterar os dados exige nova análise e revoga os vínculos existentes.</Text><ProfessionalFields {...{profession,setProfession,registrationNumber,setRegistrationNumber,registrationRegion,setRegistrationRegion,theme}}/><PrimaryButton label="Enviar para análise" theme={theme} loading={busy} disabled={busy} onPress={async()=>{setBusy(true);try{await api.submitVerification(token,{profession,registrationNumber,registrationRegion});setStatus("PENDING");Alert.alert("Registro","Enviado para análise.");}catch(e){Alert.alert("Registro",e.message);}finally{setBusy(false);}}}/></Page>;
}
function PrivacyScreen({theme,token,onBack,onDeleted}){
  const [password,setPassword]=useState(""),[busy,setBusy]=useState(false);
  const run=async()=>{if(busy)return;setBusy(true);try{await api.deleteAccount(token,password);await onDeleted();}catch(e){Alert.alert("Gerenciar conta",e.message);}finally{setBusy(false);}};
  return <Page theme={theme}><Header title="Gerenciar conta" theme={theme} onBack={onBack}/><Text style={{color:theme.text,fontWeight:"700",fontSize:18}}>Excluir conta</Text><Text style={{color:theme.text}}>Se não quiser mais utilizar o A.E.D.I.A., você pode excluir sua conta. Esta ação é definitiva e remove os registros e vínculos associados à conta. Informe sua senha para confirmar.</Text><Field label="Confirme sua senha" value={password} onChangeText={setPassword} secureTextEntry theme={theme}/><SmallButton label="Excluir minha conta" theme={theme} disabled={!password||busy} onPress={()=>Alert.alert("Excluir conta definitivamente?","Esta ação não poderá ser desfeita. Os registros e vínculos associados serão removidos.",[{text:"Cancelar",style:"cancel"},{text:"Excluir",style:"destructive",onPress:run}])}/>{busy&&<ActivityIndicator color={theme.primary}/>}</Page>;
}

function SettingRow({ title, description, value, onPress, theme, compact = false }) {
  return <Pressable accessibilityRole="switch" accessibilityLabel={title} accessibilityHint={description} accessibilityState={{ checked: value }} onPress={onPress} style={[styles.settingRow, compact && {flex: 1, minHeight: 0, marginBottom: 0, padding: 8}, { backgroundColor: theme.surface, borderColor: theme.border }]}><View style={styles.cardText}><Text style={[styles.cardTitle, { color: theme.text }]}>{title}</Text>{description ? <Text style={[styles.cardDescription, { color: theme.muted }]}>{description}</Text> : null}</View><View style={[styles.toggle, { backgroundColor: value ? theme.success : "#AAB7C4" }]}><View style={[styles.toggleKnob, value && styles.toggleKnobOn]} /></View></Pressable>;
}


function EditProfileScreen({ user, theme, onBack, onSave, notice, clearNotice }) {
  const [name, setName] = useState(user.name || "");
  const [avatar,setAvatar]=useState(user.avatar||null);
  const [busy, setBusy] = useState(false);
  const pick=async()=>{try{const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:["images"],allowsEditing:true,aspect:[1,1],quality:0.8});if(result.canceled)return;const image=await ImageManipulator.manipulateAsync(result.assets[0].uri,[{resize:{width:256}}],{compress:0.7,format:ImageManipulator.SaveFormat.JPEG,base64:true});const data=`data:image/jpeg;base64,${image.base64}`;if(data.length>160000)throw Error("A foto ficou muito grande.");setAvatar(data);}catch(e){Alert.alert("Foto",e.message||"Não foi possível selecionar a imagem.");}};
  return <Page theme={theme}><Header title="Editar perfil" onBack={onBack} theme={theme}/><Notice message={notice} theme={theme} onClose={clearNotice}/><Avatar user={{name,avatar}} theme={theme}/><View style={fit.homeRow}><SmallButton label="Selecionar foto" theme={theme} onPress={pick}/><SmallButton label="Remover foto" theme={theme} disabled={!avatar} onPress={()=>setAvatar(null)}/></View><Field label="Nome" value={name} onChangeText={setName} theme={theme}/>{user.birthDate&&<Text style={{color:theme.muted}}>Nascimento: {new Date(user.birthDate).toLocaleDateString("pt-BR",{timeZone:"UTC"})}</Text>}<PrimaryButton label="Salvar" theme={theme} disabled={!name.trim() || busy} loading={busy} onPress={async () => {setBusy(true); try {await onSave({name: name.trim(),avatar});} finally {setBusy(false);}}}/></Page>;
}

function TaskScreen({ category, level, theme, settings, onBack, onSave }) {
  const [index,setIndex]=useState(0),[feedback,setFeedback]=useState(null),[studying,setStudying]=useState(Boolean(category.tasks[0].study)),[hint,setHint]=useState(false),[finished,setFinished]=useState(false);
  const saved=useRef(false),counts=useRef({correctCount:0,errorCount:0}),lastAnswer=useRef(0), locked=useRef(false);
  const [sequenceIndex,setSequenceIndex]=useState(0);
  const task=category.tasks[index], options=useMemo(()=>shuffle(task.choices),[task]);
  const player=useAudioPlayer(null);
  const stopAudio=()=>{cancelSpeech();try{player.pause();}catch{}};
  const clock=usePracticeClock(stopAudio);
  const say=text=>{clock.touch();stopAudio();speakClean(text,settings);};
  const playTone=()=>{if(!settings.speechEnabled)return;clock.touch();stopAudio();try{player.replace(TONES[task.tone]);player.play();}catch{Alert.alert("Áudio","Não foi possível reproduzir o som.");}};
  const save=async completed=>{if(saved.current)return;saved.current=true;const durationSeconds=clock.finish();if(!completed&&!durationSeconds&&!counts.current.correctCount&&!counts.current.errorCount)return;const now=new Date().toISOString();await onSave({activityId:`${category.id}:PRACTICE`,activityName:category.name,categoryId:category.id,categoryName:category.name,domain:category.domain||domainOf({categoryId:category.id}),level,modality:"PRACTICE",durationSeconds,...counts.current,completed,recordedAt:now});};
  const leave=async()=>{await save(false);onBack();};
  useEffect(()=>{const sub=Platform.OS==="android"?BackHandler.addEventListener("hardwareBackPress",()=>{leave();return true;}):null;return()=>sub?.remove();});
  const next=async()=>{if(!locked.current||saved.current)return;stopAudio();clock.touch();if(index===category.tasks.length-1){await save(true);setFinished(true);}else{locked.current=false;setIndex(index+1);setSequenceIndex(0);setFeedback(null);setHint(false);setStudying(Boolean(category.tasks[index+1].study));}};
  if(finished)return <MenuFrame theme={theme} title="Atividade concluída" onBack={onBack}><Text style={{fontSize:28,color:theme.success,textAlign:"center"}}>★ Parabéns!</Text><PrimaryButton label="Voltar às atividades" onPress={onBack} theme={theme}/></MenuFrame>;
  const prompt=studying?"Observe e memorize.":task.prompt;
  const hintText=task.sequence&&sequenceIndex>0?`Você já acertou ${sequenceIndex} ${sequenceIndex===1?"símbolo":"símbolos"}. Siga a próxima seta da sequência.`:task.hint;
  const cue=task.cue?`${task.cue}${task.sequence?` · ${sequenceIndex+1}/${task.sequence.length}`:""}`:null;
  const audioText=settings.showAudioText||!settings.speechEnabled?(task.tone?task.soundText:task.sound):null;
  const showCue=!!(cue||audioText);
  const select=label=>{if(clock.isPaused||locked.current||(settings.preventRepeat&&Date.now()-lastAnswer.current<400))return;lastAnswer.current=Date.now();clock.touch();stopAudio();const correct=label===(task.sequence?task.sequence[sequenceIndex]:task.answer);if(correct&&task.sequence&&sequenceIndex<task.sequence.length-1){setSequenceIndex(v=>v+1);setFeedback(null);return;}counts.current[correct?"correctCount":"errorCount"]++;locked.current=correct;setFeedback(correct);if(correct&&settings.voiceFeedback)speakClean("Muito bem!",settings);};
  return <MenuFrame exercise exerciseStatus={!clock.isPaused&&<View style={fit.homeRow}><Text style={{color:theme.muted}}>{index+1}/{category.tasks.length}</Text><Text style={{color:theme.muted}}>{formatDuration(clock.elapsed)}</Text></View>} exerciseFooter={!clock.isPaused&&!studying&&<ExerciseFooter theme={theme} feedback={feedback===null?null:{type:feedback?"success":"error",text:feedback?"Muito bem!":"Tente novamente."}} hintVisible={hint} onHint={()=>{clock.touch();stopAudio();setHint(v=>!v);}} onNext={next} nextLabel={index===category.tasks.length-1?"Concluir":"Próximo"} leftHand={settings.leftHand}/>} theme={theme} title={category.name} onBack={leave} actions={<ExerciseAction label={clock.isPaused?"Retomar":"Pausar"} onPress={clock.toggle} theme={theme}/> }>
    {clock.isPaused?<Text style={{color:theme.text,textAlign:"center"}}>Atividade pausada</Text>:<>
      
      {hint&&!studying?<ExerciseHint text={hintText} theme={theme} settings={settings} onHear={()=>say(hintText)}/>:<>
        <ExercisePrompt text={prompt} theme={theme} settings={settings} onInstruction={()=>say(prompt)} onOptions={!studying?()=>say(speechOptions(options)):null} onExtra={!studying?(task.tone?playTone:task.sound?()=>say(task.sound):null):null} extraLabel={task.tone?"Ouvir som":"Ouvir áudio"}/>
        {studying?<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center",flexDirection:"row",justifyContent:"center",gap:12}]}><Text style={{fontSize:24,textAlign:"center",color:theme.text,flexShrink:1}}>{task.study}</Text><ExerciseAction label="Pronto" theme={theme} onPress={()=>{clock.touch();stopAudio();setStudying(false);}}/></View>:<View style={{flex:1,minHeight:0,flexDirection:settings.leftHand?"row-reverse":"row",gap:6}}>
          {showCue&&<View style={[fit.settingsCard,{flex:1,backgroundColor:theme.surface,borderColor:theme.border,padding:5,alignItems:"center"}]}>{!!cue&&<Text style={{fontSize:category.id.startsWith("communication-")?16:22,textAlign:"center",color:theme.text}}>{cue}</Text>}{!!audioText&&<Text style={{color:theme.text,textAlign:"center"}}>{audioText}</Text>}</View>}
          <View style={{flex:showCue?2:1,minWidth:0,minHeight:0}}><ExerciseGrid items={options.map((label,i)=>({id:String(i),label}))} resetKey={index} minWidth={options.some(o=>o.length>14)?160:92} minHeight={options.some(o=>o.length>14)?74:52} maxColumns={4} theme={theme} renderItem={(o,i)=><ExerciseChoice label={o.label} number={i+1} theme={theme} disabled={feedback===true} onPress={()=>select(o.label)}/>}/></View>
        </View>}
      </>}
    </>}
  </MenuFrame>;
}

