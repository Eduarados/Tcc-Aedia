import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as ScreenOrientation from "expo-screen-orientation";
import * as Speech from "expo-speech";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { useAudioPlayer } from "expo-audio";
import * as Notifications from "expo-notifications";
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
import { LEVELS, MODALITIES, ROLES, matchesSpokenWord, normalizeSpeech, DOMAINS, domainCategories, courseCategories, TASK_MODALITY } from "./src/content";
import { shuffle, suggestedLevel, activityStats, medals, domainOf, courseStage, weeklyStats, earnedStars } from "./src/training";
import { createId, localStore } from "./src/storage";

if (Platform.OS !== "web") Notifications.setNotificationHandler({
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
  if (Platform.OS === "web" || !activeSession?.token || !["FAMILY", "CAREGIVER"].includes(role)) return;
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
    if (pushToken?.data) await api.registerPushToken(activeSession.token, pushToken.data, Platform.OS);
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

function getTwelveMonthsAgo(reference = new Date()) {
  const date = new Date(reference);
  const originalDay = date.getDate();
  date.setDate(1);
  date.setFullYear(date.getFullYear() - 1);
  const lastDayOfTargetMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(originalDay, lastDayOfTargetMonth));
  return date.getTime();
}

export default function App() {
  useEffect(() => {
    if (Platform.OS === "web") return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
  }, []);
  const [screen, setScreen] = useState("profiles");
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
      const savedSession = await localStore.loadSession();
      const userId = savedSession?.user?.id;
      const [savedProgress, savedSettings] = await Promise.all([
        localStore.loadProgress(userId),
        localStore.loadSettings(userId),
      ]);
      if (!alive) return;
      const retentionStart = getTwelveMonthsAgo();
      const recentProgress = savedProgress.filter((entry) => new Date(entry.recordedAt).getTime() >= retentionStart);
      setProgress(recentProgress);
      if (recentProgress.length !== savedProgress.length) await localStore.saveProgress(recentProgress, userId);
      setSettings({ ...DEFAULT_SETTINGS, ...savedSettings, textScale: savedSettings.textScale ?? (savedSettings.largeText ? 1.2 : 1) });
      if (savedSession?.user) {
        setSession(savedSession);
        setSelectedRole(savedSession.user.role || "PATIENT");
        setScreen(savedSession.user.role === "PATIENT" ? "patientHome" : "supportHome");
        if (savedSession.user.role === "PATIENT" && savedSession.token) {
          try {
            const remote = await api.getProgress(savedSession.token, savedSession.user.id);
            const merged = mergeProgress(recentProgress, remote.progress || []);
            if (!alive) return;
            setProgress(merged);
            await localStore.saveProgress(merged, userId);
          } catch {
          }
        }
      }
    })();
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

  const syncPending = useCallback(async (activeSession = session, currentProgress = progress) => {
    if (!activeSession?.token || activeSession.user?.role !== "PATIENT") return;
    const pending = currentProgress.filter((entry) => !entry.synced);
    if (!pending.length) return;
    try {
      const result = await api.syncProgress(activeSession.token, pending.map(({ synced, ...entry }) => entry));
      const accepted = new Set(result.acceptedClientIds || pending.map((entry) => entry.clientId));
      
      if (sessionRef.current?.user?.id !== activeSession.user.id) return false;
      const latest = progressRef.current.map((entry) => accepted.has(entry.clientId) ? { ...entry, synced: true } : entry);
      progressRef.current = latest;
      setProgress(latest);
      await localStore.saveProgress(latest, activeSession.user.id);

      return true;
    } catch (error) {
      return false;
    }
  }, [session, progress]);

  const refreshSupportData = useCallback(async (activeSession = session) => {
    if (!activeSession?.token) return;
    try {
      const linkResult = await api.getLinks(activeSession.token);
      setLinks(linkResult.links || []);
      if(activeSession.user?.role==="PATIENT"){try{const result=await api.recommendations(activeSession.token,activeSession.user.id);setRecommendations(result.recommendations||[]);}catch{}}
      if (activeSession.user?.role !== "PATIENT") {
        if (["FAMILY", "CAREGIVER"].includes(activeSession.user?.role)) {
          const notificationResult = await api.getNotifications(activeSession.token);
          setNotifications(notificationResult.notifications || []);
        } else {
          setNotifications([]);
        }
      }
    } catch (error) {
      setNotice("Sem conexão para atualizar os dados.");
    }
  }, [session]);

  useEffect(() => {
    if (Platform.OS === "web") return undefined;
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
    return () => subscription.remove();
  }, [session?.token, session?.user?.role]);

  const saveProgressEntry = useCallback(async (entry) => {
    const fullEntry = { ...entry, clientId: entry.clientId || createId(), synced: false };
    const updated = [...progressRef.current, fullEntry];
    progressRef.current = updated;
    setProgress(updated);
    await localStore.saveProgress(updated, session?.user?.id);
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
      const nextSession = { token: result.token, user: result.user };
      setSession(nextSession);
      setSelectedRole(result.user.role);
      const [savedUserProgress, savedUserSettings] = await Promise.all([
        localStore.loadProgress(result.user.id),
        localStore.loadSettings(result.user.id),
      ]);
      const retentionStart = getTwelveMonthsAgo();
      let recentUserProgress = savedUserProgress.filter((entry) => new Date(entry.recordedAt).getTime() >= retentionStart);
      if (result.user.role === "PATIENT") {
        try {
          const remote = await api.getProgress(nextSession.token, result.user.id);
          recentUserProgress = mergeProgress(recentUserProgress, remote.progress || []);
        } catch {
        }
      }
      setProgress(recentUserProgress);
      await localStore.saveProgress(recentUserProgress, result.user.id);
      const anonymousSettings = await localStore.loadSettings();
      const mergedSettings = { ...DEFAULT_SETTINGS, ...anonymousSettings, ...(result.user.settings || {}), ...savedUserSettings };
      setSettings(mergedSettings);
      await localStore.saveSettings(mergedSettings, result.user.id);
      await localStore.saveSession(nextSession);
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
    if (activeSession?.token && ["FAMILY", "CAREGIVER"].includes(activeSession.user?.role) && Platform.OS !== "web") {
      const projectId = getEasProjectId();
      if (projectId) {
        try {
          const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
          if (pushToken?.data) await api.unregisterPushToken(activeSession.token, pushToken.data);
        } catch {  }
      }
    }
    await localStore.clearSession();
    setSession(null);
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
      await api.requestLink(session.token, patientEmail.trim().toLowerCase());
      setNotice("Solicitação enviada ao paciente.");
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
      setActivePatient({ ...patient, progress: result.progress || [] });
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

  const totalSeconds = progress.reduce((sum, entry) => sum + (entry.durationSeconds || 0), 0);
  const completedCount = progress.filter((entry) => entry.completed).length;

  const sharedProps = { theme, fontScale, settings, updateSettings, notice, clearNotice: () => setNotice("") };

  if (screen === "auth") {
    return <AccessibilityScaleContext.Provider value={fontScale}><AuthScreen {...sharedProps} role={selectedRole} busy={busy} onBack={() => setScreen(selectedRole === "PATIENT" ? "profiles" : "supportProfiles")} onSubmit={handleAuth} /></AccessibilityScaleContext.Provider>;
  }

  if (screen === "editProfile" && currentUser) {
    return <AccessibilityScaleContext.Provider value={fontScale}><EditProfileScreen {...sharedProps} user={currentUser} onBack={() => setScreen("settings")} onSave={async (data) => { try { const result = await api.updateProfile(session.token, data); const next = {...session, user: result.user}; await localStore.saveSession(next); setSession(next); setNotice("Perfil atualizado."); setScreen("settings"); } catch (error) { setNotice(error.message); } }} /></AccessibilityScaleContext.Provider>;
  }
  if (screen === "settings") {
    return <AccessibilityScaleContext.Provider value={fontScale}><SettingsScreen {...sharedProps} user={currentUser} links={links} onRespond={handleRespondLink} onEdit={() => setScreen("editProfile")} onBack={() => setScreen(currentUser ? (currentUser.role === "PATIENT" ? "patientHome" : "supportHome") : "profiles")} /></AccessibilityScaleContext.Provider>;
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

function MenuFrame({theme, title, subtitle, onBack, actions, children, exercise=false}) {
  const {height, scale} = useMenuSize();
  const compact = height < 440 || scale > 1.4;
  return <SafeAreaView style={[styles.safeArea, {backgroundColor: theme.background}]}>
    <StatusBar hidden={Platform.OS !== "web"} style={theme.dark ? "light" : "dark"}/>
    <View style={[fit.frame, compact && fit.frameCompact]}>
      {(title || onBack || actions) && <View style={fit.header}>
        {onBack && <Pressable accessibilityRole="button" onPress={onBack} style={[styles.backButton,{minHeight:48,padding:4}]}><Text style={[styles.backArrow,{color:theme.dark?theme.text:theme.primary}]}>‹</Text><Text style={[styles.backLabel,{color:theme.dark?theme.text:theme.primary}]}>Voltar</Text></Pressable>}
        <View style={fit.headerTitle}><Text style={{fontSize: compact ? 16 : 25, fontWeight: "800", color: theme.navy}}>{title}</Text>{!!subtitle && !compact && <Text style={{color: theme.muted, fontSize: 13}}>{subtitle}</Text>}</View>
        {actions}
      </View>}
      {exercise && (height<330 || scale>1.35) ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1,minHeight:Math.max(height-65,Math.ceil(285*scale)),gap:6}}>{children}</ScrollView> : <View style={fit.body}>{children}</View>}
    </View>
  </SafeAreaView>;
}

function MenuGrid({items, renderItem, theme, minWidth = 220, minHeight = 86, maxColumns = 3, resetKey}) {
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
      {Array.from({length: Math.ceil(visible.length / columns)}, (_, row) => <View key={row} style={fit.gridRow}>
        {visible.slice(row * columns, (row + 1) * columns).map((item, i) => <View key={item.id || item.clientId || item.value || item.key || row * columns + i} style={fit.cell}>{renderItem(item)}</View>)}
        {Array.from({length: Math.max(0, columns - visible.slice(row * columns, (row + 1) * columns).length)}, (_, i) => <View key={`empty-${i}`} style={fit.cell}/>)}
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
  card: {flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 16, padding: 10, flexDirection: "row", alignItems: "center", gap: 8},
  cardText: {flex: 1, minWidth: 0, gap: 3},
  homeRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8},
  homeLevels: {flex: 1, minHeight: 0, flexDirection: "row", gap: 8},
  homeLevel: {flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 18, padding: 10, justifyContent: "center", gap: 3},
  profileRow: {flex: 1, flexDirection: "row", alignItems: "stretch", gap: 14, minHeight: 0},
  profileIntro: {flex: 0.8, minWidth: 0, justifyContent: "center", alignItems: "center", gap: 8},
  profileCards: {flex: 1.45, minWidth: 0, maxHeight: 420, alignSelf: "stretch", justifyContent: "center", gap: 8},
  profileLogo: {width: "100%", maxWidth: 250, flexShrink: 1},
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
    { value: "SUPPORT_GROUP", label: "Familiar/Cuidador", description: "Acompanhe as atividades do paciente.", icon: "●●", color: COLORS.greenSoft },
    { value: "PROFESSIONAL", label: "Profissional de saúde", description: "Acompanhe o progresso dos pacientes.", icon: "+", color: COLORS.blueSoft },
  ] : [
    { value: "PATIENT", label: "Paciente", description: "Acesse seus exercícios, níveis e conquistas.", icon: "●", color: COLORS.blueSoft },
    { value: "SUPPORT", label: "Familiar, cuidador ou profissional da saúde", description: "Acompanhe o progresso e as atividades do paciente.", icon: "●●", color: COLORS.greenSoft },
  ];
  return <SafeAreaView style={[styles.safeArea, {backgroundColor: theme.background}]}>
    <StatusBar hidden={Platform.OS !== "web"} style={theme.dark ? "light" : "dark"}/>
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
  const [supportRole, setSupportRole] = useState("FAMILY");
  const [name, setName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetStage,setResetStage]=useState(0),[code,setCode]=useState(""),[resetBusy,setResetBusy]=useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const roleName = role === "SUPPORT_GROUP" ? "Familiar/Cuidador" : ROLES.find((item) => item.value === role)?.label || "Paciente";
  const submit = () => {
    if (!email.trim() || !password) return Alert.alert("Dados incompletos", "Informe e-mail e senha.");
    if (mode === "register") {
      if (!name.trim() || !birthDate.trim()) return Alert.alert("Dados incompletos", "Informe seu nome e data de nascimento.");
      if (password.length < 8) return Alert.alert("Senha curta", "Use uma senha com pelo menos 8 caracteres.");
      if (password !== confirmPassword) return Alert.alert("Senhas diferentes", "Confira a confirmação da senha.");
    }
    onSubmit({ name: name.trim(), birthDate: birthDate.trim(), email: email.trim().toLowerCase(), password, role: role === "SUPPORT_GROUP" ? supportRole : role }, mode === "register");
  };
  if(mode==="reset")return <Page theme={theme}><Header title="Recuperar senha" onBack={()=>{setMode("login");setResetStage(0);}} theme={theme}/><Field label="E-mail" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" theme={theme}/>{resetStage===1&&<><Field label="Código recebido por e-mail" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} theme={theme}/><Field label="Nova senha" value={password} onChangeText={setPassword} secureTextEntry={!showPassword} theme={theme}/><Field label="Confirmar nova senha" value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry={!showPassword} theme={theme}/><SmallButton label={showPassword?"Ocultar senha":"Ver senha"} theme={theme} onPress={()=>setShowPassword(v=>!v)}/></>}<PrimaryButton label={resetStage===0?"Enviar código":"Alterar senha"} loading={resetBusy} theme={theme} onPress={async()=>{setResetBusy(true);try{if(resetStage===0){const result=await api.forgot(email);Alert.alert("Recuperação",result.message);setResetStage(1);setPassword("");setConfirmPassword("");}else{if(password!==confirmPassword)throw Error("As senhas são diferentes.");const result=await api.reset(email,code,password);Alert.alert("Recuperação",result.message);setPassword("");setConfirmPassword("");setCode("");setResetStage(0);setMode("login");}}catch(e){Alert.alert("Recuperação",e.message);}finally{setResetBusy(false);}}}/></Page>;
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
        {mode === "register" && <Field label="Confirmar senha" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repita a senha" secureTextEntry={!showPassword} theme={theme} fontScale={fontScale} />}
        <SmallButton label={showPassword ? "Ocultar senha" : "Ver senha"} theme={theme} onPress={() => setShowPassword(v=>!v)}/><PrimaryButton label={mode === "login" ? "Entrar" : "Criar cadastro"} onPress={submit} loading={busy} theme={theme} />
        {mode==="login"&&<SmallButton label="Esqueci minha senha" theme={theme} onPress={()=>{setMode("reset");setResetStage(0);}}/>}<Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={styles.formSwitch}><Text style={[styles.formSwitchText, { color: theme.dark ? theme.text : theme.primary }]}>{mode === "login" ? "Ainda não tem conta? Criar cadastro" : "Já possui conta? Fazer login"}</Text></Pressable>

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
  const stars = earnedStars(progress);
    useEffect(() => {if (notice) { Alert.alert("A.E.D.I.A.", notice); clearNotice(); }}, [notice]);
  if(recommendationsOpen)return <MenuFrame title="Recomendações" theme={theme} onBack={()=>setRecommendationsOpen(false)}><MenuGrid theme={theme} items={recommendations} minWidth={200} minHeight={90} renderItem={r=><MenuCard theme={theme} title={`${DOMAINS.find(d=>d.id===r.domain)?.name||r.domain} · Nível ${r.level}`} subtitle={r.professionalName} onPress={()=>onRecommendation(r)}/>}/></MenuFrame>;

  const tight = height < 340 || scale > 1.35;
  const levelPadding = compact ? 8 : 15;
  return <SafeAreaView style={[styles.safeArea,{backgroundColor:theme.background}]}>
    <StatusBar hidden={Platform.OS !== "web"} style={theme.dark ? "light" : "dark"}/>
    <View style={[styles.patientScreen,{paddingHorizontal:Math.max(12,Math.min(42,width*0.04)), paddingTop:compact?2:18,paddingBottom:compact?4:20, width:"100%", maxWidth:1144, alignSelf:"center", minHeight:0}]}>
      <View style={[styles.patientHeader,{marginBottom:compact?0:8, flexWrap:"nowrap"}]}>
        <Pressable accessibilityRole="button" onPress={onBack} style={[styles.backButton,{minHeight:48,padding:4}]}><Text style={[styles.backArrow,{color:theme.dark?theme.text:theme.primary}]}>‹</Text><Text style={[styles.backLabel,{color:theme.dark?theme.text:theme.primary}]}>Sair</Text></Pressable>
        {recommendations.length>0&&<SmallButton label="Recomendações" theme={theme} onPress={()=>setRecommendationsOpen(true)}/>}
        <Pressable accessibilityRole="button" onPress={onSettings} style={[styles.settingsButton,{padding:4,minHeight:48}]}><Text style={[styles.settingsIcon,{color:theme.dark?theme.text:theme.primary}]}>⚙</Text><Text style={[styles.settingsLabel,{color:theme.text}]}>Configurações</Text></Pressable>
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

function SummaryRow({children}) {
  const wide = useWideLayout(650);
  return <View style={[styles.summaryRow, !wide && styles.stackedRow]}>{children}</View>;
}

function SummaryCard({ label, value, caption, theme }) {
  return <View style={[styles.summaryCard, { backgroundColor: theme.surface, borderColor: theme.border }]}><Text style={[styles.summaryLabel, { color: theme.dark ? theme.text : theme.primary }]}>{label}</Text><Text style={[styles.summaryValue, { color: theme.navy }]}>{value}</Text><Text style={[styles.summaryCaption, { color: theme.muted }]}>{caption}</Text></View>;
}

function SmallButton({ label, onPress, theme, disabled = false }) {
  const {height,scale}=useMenuSize();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.smallButton, {minHeight:Math.max(48, Math.ceil(19*scale+12)),paddingVertical:height<440||scale>1.3?5:9,paddingHorizontal:height<440?8:12, borderColor: theme.border, opacity: disabled ? 0.45 : 1 }]}><Text style={[styles.smallButtonText, { color: theme.dark ? theme.text : theme.primary }]}>{label}</Text></Pressable>;
}

function LevelCard({ level, theme, onPress, wide }) {
  const backgrounds = { blue: COLORS.blueSoft, green: COLORS.greenSoft, gold: COLORS.goldSoft };
  return <Pressable onPress={onPress} style={({ pressed }) => [styles.levelCard, !wide && styles.levelCardCompact, { backgroundColor: theme.dark || theme.contrast ? theme.surface : backgrounds[level.color], borderColor: theme.border }, pressed && styles.pressed]}><Text style={[styles.levelNumber, { color: theme.navy }]}>{level.id}</Text><Text style={[styles.levelTitle, { color: theme.navy }]}>Nível {level.id}</Text><Text style={[styles.levelSubtitle, { color: theme.muted }]}>{level.title}</Text><Text style={[styles.levelArrow, { color: theme.dark ? theme.text : theme.primary }]}>›</Text></Pressable>;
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
function CategoryScreen({ level, theme, onBack, onSelect }) {
  const {height, scale} = useMenuSize();
  const compact = height < 440 || scale > 1.4;
  const categories = [...level.categories, ...DOMAINS.filter(d => d.id !== "communication").flatMap(d => domainCategories(level.id, d.id))];
  return <MenuFrame theme={theme} title={`Nível ${level.id} — ${level.title}`} subtitle="Escolha uma categoria para praticar." onBack={onBack}><MenuGrid theme={theme} items={categories} minWidth={220} minHeight={compact ? 75 : 105} resetKey={level.id} renderItem={category => <MenuCard title={category.name} subtitle={`${category.description} · ${(category.items || category.tasks).length} itens`} hideSubtitle={compact} theme={theme} onPress={() => onSelect(level, category)}/>}/></MenuFrame>;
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
function Stimulus({item,size=60,theme}){const picture=ILLUSTRATIONS[normalizeSpeech(item.word)];return picture?<Image accessible={false} source={picture} resizeMode="contain" style={{width:size,height:size,alignSelf:"center",borderRadius:8}}/>:<Text accessibilityElementsHidden style={{fontSize:size,textAlign:"center"}}>{item.emoji}</Text>;}
function Avatar({user,size=52,theme}){return user?.avatar?<Image accessibilityLabel={`Foto de ${user.name}`} source={{uri:user.avatar}} style={{width:size,height:size,borderRadius:size/2,alignSelf:"center"}}/>:<View style={{width:size,height:size,borderRadius:size/2,backgroundColor:theme.border,alignItems:"center",justifyContent:"center",alignSelf:"center"}}><Text style={{color:theme.text,fontWeight:"700"}}>{user?.name?.slice(0,1)||"?"}</Text></View>;}
let speechGeneration=0;
function cancelSpeech(){speechGeneration++;return Promise.resolve(Speech.stop()).catch(()=>{});}
async function speakClean(text,settings) {
  if(!settings.speechEnabled) return;
  const pending=cancelSpeech();const generation=speechGeneration;await pending;
  if(generation!==speechGeneration)return;
  const spokenSymbols={"○":"círculo","□":"quadrado","△":"triângulo","◇":"losango","☆":"estrela","＋":"mais","+":"mais","×":"vezes","♥":"coração","←":"esquerda","↑":"cima","→":"direita","↓":"baixo"};
  const clean=String(text||"").replace(/[○□△◇☆＋+×♥←↑→↓]/g,ch=>` ${spokenSymbols[ch]} `).replace(/[^\p{L}\p{N}\p{P}\p{Z}]/gu," ").replace(/\s+/g," ").trim();
  if(clean) Speech.speak(clean,{language:"pt-BR",rate:settings.speechRate||0.82});
}
function usePracticeClock(stopAudio) {
  const total=useRef(0), last=useRef(null), start=useRef(null), paused=useRef(false), closed=useRef(false);
  const [elapsed,setElapsed]=useState(0), [isPaused,setPaused]=useState(false);
  const stopRef=useRef(stopAudio);stopRef.current=stopAudio;
  const tick=()=>{const now=Date.now();if(start.current!==null){total.current+=Math.max(0,Math.min(now,last.current+120000)-start.current);start.current=now;if(now>=last.current+120000){start.current=null;stopRef.current?.();}}return Math.floor(total.current/1000);};
  const touch=()=>{if(closed.current||paused.current||AppState.currentState==="background"||AppState.currentState==="inactive")return;tick();const now=Date.now();last.current=now;start.current=now;};
  const halt=()=>{const n=tick();start.current=null;setElapsed(n);stopRef.current?.();return n;};
  const finish=()=>{closed.current=true;return halt();};
  const toggle=()=>{if(paused.current){paused.current=false;setPaused(false);touch();}else{paused.current=true;setPaused(true);halt();}};
  useEffect(()=>{const timer=setInterval(()=>setElapsed(tick()),1000);const sub=AppState.addEventListener("change",state=>{if(state!=="active")halt();});const hidden=()=>{if(typeof document!=="undefined"&&document.hidden)halt();};if(Platform.OS==="web"&&typeof document!=="undefined")document.addEventListener("visibilitychange",hidden);return()=>{clearInterval(timer);sub.remove();if(Platform.OS==="web"&&typeof document!=="undefined")document.removeEventListener("visibilitychange",hidden);stopRef.current?.();};},[]);
  return {elapsed,isPaused,touch,toggle,finish};
}
function ExerciseScreen({ level, category, modality, theme, fontScale, settings, onBack, onSave, onNext }) {
  const wide = useWideLayout(650);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [hintVisible, setHintVisible] = useState(false);
  const [selectedLetters, setSelectedLetters] = useState([]);
  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [memoryReady, setMemoryReady] = useState(modality.value !== "MEMORIZE" || (level === 1 && Boolean(category.items[0]?.letter)));
  const [finished, setFinished] = useState(false);
  const voiceGeneration=useRef(0), voiceActive=useRef(false), lastAnswer=useRef(0);
  const counts=useRef({correctCount:0,errorCount:0});
  const cancelAudio=()=>{voiceGeneration.current++;voiceActive.current=false;cancelSpeech();if(modality.value==="NAME")try{ExpoSpeechRecognitionModule.abort();}catch{} setListening(false);};
  const clock=usePracticeClock(cancelAudio);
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
      completedAt: completed ? new Date().toISOString() : null,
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
  useEffect(() => { if (feedback && settings.speechEnabled && settings.voiceFeedback) { speakClean(feedback.text,settings); } }, [feedback]);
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

  const startVoice = async () => {
    if (clock.isPaused || feedbackRef.current?.type === "success") return;
    clock.touch();cancelAudio();const generation=voiceGeneration.current;
    setSpeechError("");
    setTranscript("");
    setFeedback(null);
    try {
      const available = await ExpoSpeechRecognitionModule.isRecognitionAvailable();
      if (!available) {
        setSpeechError("O reconhecimento de voz não está disponível neste aparelho ou navegador.");
        return;
      }
      let requiresOnDeviceRecognition = false;
      try {
        const supportsOnDevice = await ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
        if (supportsOnDevice) {
          const localeInfo = await ExpoSpeechRecognitionModule.getSupportedLocales(
            Platform.OS === "android" ? { androidRecognitionServicePackage: "com.google.android.as" } : undefined,
          );
          const installedLocales = localeInfo?.installedLocales || [];
          requiresOnDeviceRecognition = installedLocales.some((locale) => {
            const normalizedLocale = String(locale).replace(/_/g, "-").toLowerCase();
            return normalizedLocale === "pt-br" || normalizedLocale.startsWith("pt-br-");
          });
        }
      } catch {
      }
      const permission = requiresOnDeviceRecognition
        ? await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync()
        : await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setSpeechError("É necessário permitir o uso do microfone e do reconhecimento de voz.");
        return;
      }
      const options = {
        lang: "pt-BR",
        interimResults: true,
        maxAlternatives: 5,
        continuous: false,
        requiresOnDeviceRecognition,
        contextualStrings: [],
        ...(Platform.OS === "ios" ? { iosTaskHint: "confirmation" } : {}),
        ...(Platform.OS === "android" ? { androidIntentOptions: { EXTRA_LANGUAGE_MODEL: "web_search" } } : {}),
      };
      if(generation!==voiceGeneration.current)return;
      voiceActive.current=true;setListening(true);
      ExpoSpeechRecognitionModule.start(options);
    } catch (error) {
      if(generation!==voiceGeneration.current)return;voiceActive.current=false;setListening(false);
      setSpeechError(error.message || "Não foi possível iniciar o microfone.");
    }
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
  useEffect(()=>setShowFallback(false),[index]);
  const {height,scale}=useMenuSize();
  if(finished)return <MenuFrame theme={theme} title="Atividade concluída" onBack={onBack}><View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center"}]}><Text style={{fontSize:30,color:theme.success}}>★ Parabéns!</Text><Text style={{color:theme.text}}>Todos os itens concluídos.</Text><Text style={{color:theme.muted}}>{formatDuration(elapsed)}</Text><PrimaryButton label="Próximo exercício" theme={theme} onPress={onNext}/></View></MenuFrame>;
  const hearChoices=()=>{clock.touch();cancelAudio();speakClean(choices.map((c,i)=>`Opção ${i+1}: ${usesLetterAnswer?c.letter:c.word}`).join(". "),settings);};
  const renderChoice=choice=><AnswerChoice theme={theme} label={usesLetterAnswer?choice.letter:choice.word} emoji={usesLetterAnswer?null:choice.emoji} disabled={feedback?.type==="success"} choiceStyle={{flex:1,width:"100%",minHeight:48,padding:4}} onPress={()=>submitAnswer(usesLetterAnswer?choice.letter:choice.word)}/>;
  return <MenuFrame exercise title={`${category.name} · ${modalityName}`} theme={theme} onBack={leaveExercise} actions={<SmallButton label={clock.isPaused?"Retomar":"Pausar"} theme={theme} onPress={clock.toggle}/>}>{clock.isPaused?<Text style={{color:theme.text,textAlign:"center"}}>Atividade pausada</Text>:<>
    <View style={fit.homeRow}><Text style={{color:theme.muted}}>{index+1}/{category.items.length}</Text><View style={[styles.progressTrack,{flex:1,marginHorizontal:6}]}><View style={[styles.progressFill,{width:`${(index+(feedback?.type==="success"?1:0))/category.items.length*100}%`,backgroundColor:theme.primary}]}/></View><Text style={{color:theme.muted}}>{formatDuration(elapsed)}</Text></View>
    <Text style={{color:theme.text,fontWeight:"700",textAlign:"center",fontSize:16}}>{letterMemory?"Ouça e escolha a letra.":instructions[modality.value]}</Text>
    <View style={{flex:1,minHeight:0,flexDirection:settings.leftHand?"row-reverse":"row",gap:8}}>
      <View style={[fit.settingsCard,{flex:0.9,backgroundColor:theme.surface,borderColor:theme.border,alignItems:"center",gap:4}]}>
        {auditory?<><SmallButton label="♫ Ouvir" theme={theme} onPress={playStimulus} disabled={!settings.speechEnabled}/>{(settings.showAudioText||!settings.speechEnabled)&&<Text style={{color:theme.text}}>{item.letter||item.word}</Text>}</>:<>{(modality.value!=="MEMORIZE"||!memoryReady)&&<Stimulus item={item} size={height<400||scale>1.4?38:58} theme={theme}/>}</>}
        {settings.speechEnabled&&settings.readInstructions&&<SmallButton label="Instrução" theme={theme} onPress={()=>{clock.touch();cancelAudio();speakClean(letterMemory?"Ouça e escolha a letra.":instructions[modality.value],settings);}}/>}
        {modality.value==="NAME"&&<><SmallButton label={listening?"Parar":"🎙 Falar"} theme={theme} disabled={feedback?.type==="success"} onPress={listening?()=>ExpoSpeechRecognitionModule.stop():startVoice}/><SmallButton label={showFallback?"Ocultar opções":"Responder por toque"} theme={theme} onPress={()=>{clock.touch();cancelAudio();setShowFallback(v=>!v);}}/></>}
        {modality.value==="WRITE"&&<><Text style={{color:theme.text,fontWeight:"700",fontSize:18,textAlign:"center"}}>{currentWord.toUpperCase()||"_ ".repeat(normalizeSpeech(expectedAnswer).length)}</Text><SmallButton label="Limpar" theme={theme} disabled={feedback?.type==="success"} onPress={resetLetters}/></>}
        {modality.value==="MEMORIZE"&&!letterMemory&&!memoryReady&&<><Text style={{color:theme.text}}>{item.word}</Text><SmallButton label="Pronto" theme={theme} onPress={()=>{clock.touch();cancelAudio();setMemoryReady(true);}}/></>}
      </View>
      <View style={{flex:1.6,minWidth:0,minHeight:0,gap:3}}>
        {settings.readAnswers&&settings.speechEnabled&&(auditory||modality.value==="NAME"&&showFallback||modality.value==="MEMORIZE"&&!letterMemory&&memoryReady||modality.value==="WRITE")?<SmallButton label="Ouvir opções" theme={theme} onPress={modality.value==="WRITE"?()=>{clock.touch();cancelAudio();speakClean(scrambledLetters.join(", "),settings);}:hearChoices}/>:null}
        {(auditory||modality.value==="NAME"&&showFallback||modality.value==="MEMORIZE"&&!letterMemory&&memoryReady)&&<MenuGrid items={choices} theme={theme} minWidth={100} minHeight={55} maxColumns={2} resetKey={index} renderItem={renderChoice}/>}
        {modality.value==="NAME"&&!showFallback&&<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,textAlign:"center"}}>{speechError|| (listening?"Ouvindo…":transcript?`Reconhecido: ${transcript}`:"Toque em Falar ou responda por toque.")}</Text></View>}
        {modality.value==="WRITE"&&<MenuGrid items={scrambledLetters.map((letter,i)=>({id:String(i),letter,i}))} theme={theme} minWidth={55} minHeight={48} maxColumns={5} resetKey={index} renderItem={x=><AnswerChoice label={x.letter.toUpperCase()} theme={theme} disabled={selectedLetters.some(p=>p.sourceIndex===x.i)||feedback?.type==="success"} choiceStyle={{flex:1,width:"100%",minHeight:48,padding:3}} onPress={()=>chooseLetter(x.letter,x.i)}/>}/>}
        {modality.value==="MEMORIZE"&&!letterMemory&&!memoryReady&&<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,textAlign:"center"}}>Quando estiver pronto, toque em Pronto.</Text></View>}
      </View>
    </View>
    {!!feedback&&<Text accessibilityLiveRegion="polite" style={{color:feedback.type==="success"?theme.success:theme.danger,fontWeight:"700",textAlign:"center"}}>{feedback.type==="success"?"Muito bem!":feedback.text}</Text>}
    <View style={[fit.homeRow,{flexDirection:settings.leftHand?"row-reverse":"row"}]}><SmallButton label={hintVisible?"Ocultar dica":"Dica"} theme={theme} onPress={()=>{clock.touch();setHintVisible(v=>!v);}}/><View style={{flex:1,minWidth:0}}>{hintVisible&&<Text style={{color:theme.text,textAlign:"center"}}>{usesLetterAnswer&&item.letter?`A letra é ${item.letter}.`:item.hint||"Observe a figura com calma."}</Text>}</View><View style={{opacity:feedback?.type==="success"?1:0}}><SmallButton label={index===category.items.length-1?"Concluir":"Próximo"} theme={theme} disabled={feedback?.type!=="success"} onPress={nextItem}/></View></View>
  </>}</MenuFrame>;
}

function AnswerChoice({ label, emoji, theme, onPress, disabled = false, choiceStyle }) {
  const wide = useWideLayout(650);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.answerChoice, wide && styles.answerChoiceWide, choiceStyle, { borderColor: theme.border, backgroundColor: theme.surface, opacity: disabled ? 0.55 : 1 }, pressed && styles.pressed]}>{!!emoji && <Stimulus item={{word:label,emoji}} size={32} theme={theme}/>}<Text style={[styles.answerChoiceText, { color: theme.text }]}>{label}</Text></Pressable>;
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
  const history = [...progress].filter(entry => new Date(entry.recordedAt).getTime() >= getTwelveMonthsAgo()).sort((a,b) => new Date(b.recordedAt)-new Date(a.recordedAt));
  const stars=earnedStars(history), week=weeklyStats(history), awards=medals(history);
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
  if(group==="history") return <MenuFrame theme={theme} title="Histórico de utilização" subtitle="Últimos 12 meses" onBack={()=>setGroup("menu")}><HistoryCards entries={history} theme={theme} emptyText="Nenhuma atividade registrada."/></MenuFrame>;
  return <MenuFrame theme={theme} title="Conquistas" onBack={onBack}><MenuGrid theme={theme} minWidth={180} minHeight={78} items={[{id:"time", title:"Tempo total",value:formatDuration(totalSeconds)}, {id:"completed", title:"Concluídos",value:String(completedCount)}, {id:"stars",title:"Estrelas",value:`★ ${stars}`},{id:"medals",title:"Medalhas",value:`${awards.filter(a=>a.achieved).length} / ${awards.length}`,action:()=>setGroup("medals")},{id:"goals",title:"Metas semanais",value:"Ver metas",action:()=>setGroup("goals")},{id:"history",title:"Histórico",value:"Ver atividades",action:()=>setGroup("history")}]} renderItem={item=>item.action?<MenuCard title={item.title} subtitle={item.value} theme={theme} onPress={item.action}/>:<View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.muted,fontWeight:"700"}}>{item.title}</Text><Text style={{color:theme.navy,fontSize:20,fontWeight:"800"}}>{item.value}</Text></View>}/></MenuFrame>;
}

function EmptyState({ text, theme }) {
  return <View style={[styles.emptyState, { backgroundColor: theme.surface, borderColor: theme.border }]}><Text style={[styles.emptyStateText, { color: theme.muted }]}>{text}</Text></View>;
}

function SupportHomeScreen({ user, links, notifications, theme, busy, onBack, onSettings, onRequest, onOpenPatient, onMarkRead, onRefresh, notice, clearNotice }) {
  const [patientEmail, setPatientEmail] = useState("");
  const [tab, setTab] = useState("menu");
  const linked = links.filter(item => item.status === "APPROVED");
  const pending = links.filter(item => item.status === "PENDING");
  useEffect(() => {if (notice) {Alert.alert("A.E.D.I.A.", notice); clearNotice();}}, [notice]);
  if (tab === "new") return <Page theme={theme}><Header title="Solicitar acompanhamento" onBack={() => setTab("menu")} theme={theme}/><Field label="E-mail do paciente" value={patientEmail} onChangeText={setPatientEmail} placeholder="paciente@exemplo.com" keyboardType="email-address" autoCapitalize="none" theme={theme}/><PrimaryButton label="Enviar solicitação" onPress={async () => {await onRequest(patientEmail); setPatientEmail("");}} theme={theme} loading={busy} disabled={!patientEmail.trim()}/></Page>;
  if (tab !== "menu") {
    const data = tab === "patients" ? linked : tab === "requests" ? pending : notifications;
    return <MenuFrame theme={theme} title={tab === "patients" ? "Pacientes" : tab === "requests" ? "Solicitações" : "Notificações"} onBack={() => setTab("menu")} actions={<SmallButton label="Atualizar" theme={theme} onPress={onRefresh}/>}><MenuGrid theme={theme} items={data.length ? data : [{id:"empty"}]} minWidth={270} minHeight={tab === "notifications" ? 170 : 100} maxColumns={2} resetKey={tab} renderItem={entry => entry.id === "empty" ? <EmptyState text="Nenhum registro." theme={theme}/> : tab === "patients" ? <MenuCard title={entry.patient?.name || "Paciente"} subtitle="Paciente" theme={theme} onPress={() => onOpenPatient(entry.patient)}/> : tab === "requests" ? <View style={[fit.settingsCard, {backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"800"}}>{entry.patient?.name || "Paciente"}</Text><Text style={{color:theme.muted}}>Paciente</Text><Text style={{color:theme.navy}}>Aguardando autorização</Text></View> : <View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"800"}}>{entry.title}</Text><Text style={{color:theme.muted,fontSize:12}}>{entry.message}</Text>{!entry.readAt && <SmallButton label="Marcar como lida" theme={theme} onPress={() => onMarkRead(entry.id)}/>}</View>}/></MenuFrame>;
  }
  const items = [{id:"patients",title:"Pacientes",subtitle:`${linked.length} autorizados`},{id:"new",title:"Solicitar acompanhamento"},{id:"requests",title:"Solicitações",subtitle:`${pending.length} pendentes`}];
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
  const entries = (patient.progress || []).filter(e=>period===365 || new Date(e.recordedAt).getTime()>=Date.now()-period*86400000);
  const stats=activityStats(entries);
  const completed = entries.filter(entry => entry.completed);
  const total = entries.reduce((sum, entry) => sum + (entry.durationSeconds || 0), 0);
  if(detail)return <MenuFrame theme={theme} title="Recomendar atividade" onBack={()=>setDetail(false)}><MenuGrid items={DOMAINS} theme={theme} minWidth={180} minHeight={65} maxColumns={4} renderItem={d=><MenuCard theme={theme} title={d.name.split(" — ")[0]} subtitle={recDomain===d.id?"Selecionado":undefined} onPress={()=>setRecDomain(d.id)}/>}/><View style={fit.homeRow}>{LEVELS.map(l=><TabButton key={l.id} label={l.title} active={recLevel===l.id} theme={theme} onPress={()=>setRecLevel(l.id)}/>)}</View><PrimaryButton label="Enviar recomendação" loading={recBusy} theme={theme} onPress={async()=>{setRecBusy(true);try{await api.recommend(token,patient.id,recDomain,recLevel);Alert.alert("Recomendação","Enviada ao paciente.");setDetail(false);}catch(e){Alert.alert("Recomendação",e.message);}finally{setRecBusy(false);}}}/></MenuFrame>;
  if (historyOpen) return <MenuFrame theme={theme} title="Atividades" onBack={() => setHistoryOpen(false)}><HistoryCards entries={[...entries].sort((a,b) => new Date(b.recordedAt)-new Date(a.recordedAt))} theme={theme} emptyText="Nenhum registro sincronizado."/></MenuFrame>;
  return <MenuFrame theme={theme} title={patient.name || "Paciente"} subtitle="Progresso no aplicativo" onBack={onBack} actions={<SmallButton label={`${period===365?"12 meses":period+" dias"}`} theme={theme} onPress={()=>setPeriod(period===7?30:period===30?365:7)}/> }><MenuGrid theme={theme} minWidth={220} minHeight={100} items={[{id:"time", title:"Tempo registrado", value:formatDuration(total)}, {id:"completed",title:"Exercícios concluídos", value:String(completed.length)},{id:"days",title:"Dias ativos",value:String(stats.activeDays)},{id:"interrupted",title:"Interrompidos",value:String(entries.length-completed.length)},{id:"correct",title:"Acertos registrados",value:entries.some(e=>e.correctCount!=null)?String(stats.correct):"Sem dados"},{id:"errors",title:"Erros registrados",value:entries.some(e=>e.errorCount!=null)?String(stats.errors):"Sem dados"},...DOMAINS.map(d=>({id:d.id,title:d.name.split(" — ")[0],value:String(completed.filter(e=>domainOf(e)===d.id).length)}))]} renderItem={item => <View style={[fit.settingsCard,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.text,fontWeight:"700"}}>{item.title}</Text><Text style={{color:theme.navy,fontSize:24,fontWeight:"800"}}>{item.value}</Text></View>}/><View style={fit.homeRow}><SmallButton label="Ver atividades" theme={theme} onPress={()=>setHistoryOpen(true)}/>{role==="PROFESSIONAL"&&<SmallButton label="Recomendar" theme={theme} onPress={()=>setDetail(true)}/>}</View></MenuFrame>;
}

function SettingsScreen({ settings, updateSettings, user, theme, links=[],onRespond,onEdit, onBack, notice, clearNotice }) {
  const toggle = key => updateSettings({[key]: !settings[key]});
  const scale = Math.max(1, Math.min(2, Number(settings.textScale) || 1));
  const [group, setGroup] = useState("menu");
  const items = [{id: "darkMode", title: "Modo escuro"}, {id: "highContrast", title: "Alto contraste"}, {id: "textScale", title: "Tamanho do texto"}];
  const audio = [{id:"readAnswers",title:"Ouvir alternativas"},{id:"leftHand",title:"Comandos para mão esquerda"},{id:"preventRepeat",title:"Evitar toques repetidos"},{id:"speechRate",title:"Velocidade do áudio"},{id: "speechEnabled", title: "Áudio das atividades"}, {id: "readInstructions", title: "Ouvir instruções"}, {id: "voiceFeedback", title: "Feedback por voz"}, {id: "motorGrid", title: "Alvos lado a lado"}, {id: "showAudioText", title: "Mostrar texto dos áudios"}];
  const notifications = user?.role === "PATIENT" ? [{id: "remindersEnabled", title: "Lembretes de atividades"}] : ["FAMILY", "CAREGIVER"].includes(user?.role) ? [{id: "notifyAbsence", title: "Avisos de ausência"}, {id: "notifyCompletion", title: "Avisos de conclusão"}] : [];
  useEffect(() => {if (notice) {Alert.alert("A.E.D.I.A.", notice); clearNotice();}}, [notice]);
  if (group === "access") return <AccessScreen links={links} theme={theme} onBack={()=>setGroup("menu")} onRespond={onRespond}/>;
  if (group === "text") return <MenuFrame theme={theme} title="Tamanho do texto" onBack={() => setGroup("visual")}><View style={[fit.settingsCard, {backgroundColor: theme.surface, borderColor: theme.border, alignItems: "center"}]}><Text style={{color: theme.text, fontSize: 22, fontWeight: "800"}}>{Math.round(scale*100)}%</Text><View style={fit.homeRow}><SmallButton label="−" onPress={() => updateSettings({textScale: Math.max(1, Math.round((scale-0.1)*10)/10)})} disabled={scale <= 1} theme={theme}/><SmallButton label="+" onPress={() => updateSettings({textScale: Math.min(2, Math.round((scale+0.1)*10)/10)})} disabled={scale >= 2} theme={theme}/><SmallButton label="Restaurar" onPress={() => updateSettings({textScale: 1})} theme={theme}/></View></View></MenuFrame>;
  if (group !== "menu") return <MenuFrame theme={theme} title={group === "visual" ? "Aparência" : group === "audio" ? "Acessibilidade" : "Notificações"} onBack={() => setGroup("menu")}><MenuGrid theme={theme} items={group === "visual" ? items : group === "audio" ? audio : notifications} minWidth={230} minHeight={80} resetKey={group} renderItem={item => item.id === "speechRate" ? <MenuCard title="Velocidade do áudio" subtitle={String(Math.round((settings.speechRate||0.82)*100))+"%"} theme={theme} onPress={()=>updateSettings({speechRate:(settings.speechRate||0.82)>=1?0.6:Math.round(((settings.speechRate||0.82)+0.1)*100)/100})}/> : item.id === "textScale" ? <MenuCard title={item.title} subtitle={`${Math.round(scale*100)}%`} theme={theme} onPress={() => setGroup("text")}/> : <SettingRow title={item.title} value={settings[item.id]} onPress={() => toggle(item.id)} theme={theme} compact/>}/></MenuFrame>;
  const groups = [{id: "visual", title: "Aparência", action: () => setGroup("visual")}];
  if (!user || user.role === "PATIENT") groups.push({id: "audio", title: "Acessibilidade", action: () => setGroup("audio")});
  if (notifications.length) groups.push({id: "notifications", title: "Notificações", action: () => setGroup("notifications")});
  if (user) groups.push({id: "profile", title: "Editar perfil", action: onEdit});
  if(user?.role==="PATIENT")groups.push({id:"access",title:`Acessos (${links.filter(l=>l.status==="PENDING").length})`,action:()=>setGroup("access")});
  return <MenuFrame theme={theme} title="Configurações" onBack={onBack}><MenuGrid theme={theme} items={groups} minWidth={210} minHeight={80} renderItem={item => <MenuCard title={item.title} theme={theme} onPress={item.action}/>}/></MenuFrame>;
}

function AccessScreen({links,theme,onBack,onRespond}) {
  const visibleLinks=links.filter(link=>["PENDING","APPROVED"].includes(link.status));
    return <MenuFrame title="Solicitações" theme={theme} onBack={onBack}><MenuGrid items={visibleLinks.length ? visibleLinks : [{id: "empty"}]} theme={theme} minHeight={140} maxColumns={2} renderItem={link => link.id === "empty" ? <EmptyState text="Nenhuma solicitação pendente." theme={theme}/> : <View style={[fit.settingsCard, {backgroundColor: theme.surface, borderColor: theme.border}]}><Avatar user={link.supporter} size={36} theme={theme}/><Text style={{color: theme.text, fontSize: 16, fontWeight: "800"}}>{link.supporter?.name || "Usuário"}</Text><Text style={{color: theme.muted}}>{ROLES.find(r=>r.value===link.supporter?.role)?.label || "Responsável"}</Text><View style={fit.homeRow}>{link.status==="PENDING"&&<SmallButton label="Autorizar" theme={theme} onPress={() => onRespond(link.id, true)}/>}<SmallButton label={link.status==="APPROVED"?"Revogar":"Recusar"} theme={theme} onPress={() => onRespond(link.id, false)}/></View></View>}/></MenuFrame>;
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
  const save=async completed=>{if(saved.current)return;saved.current=true;const durationSeconds=clock.finish();if(!completed&&!durationSeconds&&!counts.current.correctCount&&!counts.current.errorCount)return;const now=new Date().toISOString();await onSave({activityId:`${category.id}:PRACTICE`,activityName:category.name,categoryId:category.id,categoryName:category.name,domain:category.domain||domainOf({categoryId:category.id}),level,modality:"PRACTICE",durationSeconds,...counts.current,completed,completedAt:completed?now:null,recordedAt:now});};
  const leave=async()=>{await save(false);onBack();};
  useEffect(()=>{const sub=Platform.OS==="android"?BackHandler.addEventListener("hardwareBackPress",()=>{leave();return true;}):null;return()=>sub?.remove();});
  const next=async()=>{if(!locked.current||saved.current)return;stopAudio();clock.touch();if(index===category.tasks.length-1){await save(true);setFinished(true);}else{locked.current=false;setIndex(index+1);setSequenceIndex(0);setFeedback(null);setHint(false);setStudying(Boolean(category.tasks[index+1].study));}};
  if(finished)return <MenuFrame theme={theme} title="Atividade concluída" onBack={onBack}><Text style={{fontSize:28,color:theme.success,textAlign:"center"}}>★ Parabéns!</Text><PrimaryButton label="Voltar às atividades" onPress={onBack} theme={theme}/></MenuFrame>;
  return <MenuFrame exercise theme={theme} title={category.name} onBack={leave} actions={<SmallButton label={clock.isPaused?"Retomar":"Pausar"} onPress={clock.toggle} theme={theme}/>}>
    {clock.isPaused?<Text style={{color:theme.text,textAlign:"center"}}>Atividade pausada</Text>:<><View style={fit.homeRow}><Text style={{color:theme.muted}}>{index+1}/{category.tasks.length}</Text><Text style={{color:theme.muted}}>{formatDuration(clock.elapsed)}</Text></View>
    <Text style={{fontSize:16,fontWeight:"700",textAlign:"center",color:theme.text}}>{studying?"Observe e memorize.":task.prompt}</Text>
    <View style={[fit.homeRow,{justifyContent:"center",flexDirection:settings.leftHand?"row-reverse":"row"}]}>{settings.speechEnabled&&settings.readInstructions&&<SmallButton label="Ouvir instrução" theme={theme} onPress={()=>say(studying?"Observe e memorize.":task.prompt)}/>}{!!task.tone&&!studying&&<SmallButton label="Ouvir som" theme={theme} onPress={playTone} disabled={!settings.speechEnabled}/>}{!!task.sound&&!studying&&<SmallButton label="Ouvir áudio" theme={theme} onPress={()=>say(task.sound)} disabled={!settings.speechEnabled}/>}</View>
    {studying?<View style={{flex:1,justifyContent:"center"}}><Text style={{fontSize:26,textAlign:"center",color:theme.text}}>{task.study}</Text><PrimaryButton label="Pronto" theme={theme} onPress={()=>{clock.touch();stopAudio();setStudying(false);}}/></View>:<>
      {!!task.tone&&(settings.showAudioText||!settings.speechEnabled)&&<Text style={{color:theme.text,textAlign:"center"}}>{task.soundText}</Text>}{!!task.sound&&(settings.showAudioText||!settings.speechEnabled)&&<Text style={{color:theme.text,textAlign:"center"}}>{task.sound}</Text>}
      {!!task.cue&&<Text style={{fontSize:24,textAlign:"center",color:theme.text}}>{task.cue}{task.sequence?` · ${sequenceIndex+1}/${task.sequence.length}`:""}</Text>}
      {settings.readAnswers&&settings.speechEnabled?<SmallButton label="Ouvir opções" theme={theme} onPress={()=>say(options.map((o,i)=>`Opção ${i+1}: ${o}`).join(". "))}/>:null}
      <MenuGrid items={options.map((label,i)=>({id:String(i),label}))} resetKey={index} minWidth={105} minHeight={48} maxColumns={4} theme={theme} renderItem={o=><MenuCard title={o.label} theme={theme} onPress={()=>{if(locked.current||(settings.preventRepeat&&Date.now()-lastAnswer.current<400))return;lastAnswer.current=Date.now();clock.touch();stopAudio();const correct=o.label===(task.sequence?task.sequence[sequenceIndex]:task.answer);if(correct&&task.sequence&&sequenceIndex<task.sequence.length-1){setSequenceIndex(v=>v+1);setFeedback(null);return;}counts.current[correct?"correctCount":"errorCount"]++;locked.current=correct;setFeedback(correct);if(settings.voiceFeedback)speakClean(correct?"Muito bem!":"Tente novamente.",settings);}}/>}/>
      {feedback!==null&&<Text accessibilityLiveRegion="polite" style={{color:feedback?theme.success:theme.danger,textAlign:"center",fontWeight:"700"}}>{feedback?"Muito bem!":"Tente novamente."}</Text>}
      <View style={[fit.homeRow,{flexDirection:settings.leftHand?"row-reverse":"row"}]}><SmallButton label={hint?"Ocultar dica":"Dica"} theme={theme} onPress={()=>{clock.touch();setHint(v=>!v);}}/><View style={{flex:1}}>{hint&&<Text style={{color:theme.text,textAlign:"center"}}>{task.sequence&&sequenceIndex>0?`Você já acertou ${sequenceIndex} ${sequenceIndex===1?"símbolo":"símbolos"}. Siga a próxima seta da sequência.`:task.hint}</Text>}</View><View style={{opacity:feedback===true?1:0}}><SmallButton label={index===category.tasks.length-1?"Concluir":"Próximo"} theme={theme} disabled={feedback!==true} onPress={next}/></View></View>
    </>}</>}
  </MenuFrame>;
}
