module.exports = ({ config }) => {
  const dev = process.env.APP_VARIANT === "development";
  const production=process.env.APP_VARIANT === "production";
  if(production&&!/^https:\/\//.test(process.env.EXPO_PUBLIC_API_URL||""))throw new Error("Produção exige EXPO_PUBLIC_API_URL HTTPS.");
  const id = config.extra?.eas?.projectId || process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  const plugins=(config.plugins||[]).filter(p=>!["expo-image-picker","expo-audio"].includes(Array.isArray(p)?p[0]:p));
  plugins.push(["expo-image-picker",{photosPermission:"Permita selecionar sua foto de perfil.",cameraPermission:false,microphonePermission:"Permita que o A.E.D.I.A. utilize o microfone durante os exercícios de fala."}]);
  plugins.push(["expo-audio",{microphonePermission:"Permita que o A.E.D.I.A. utilize o microfone durante os exercícios de fala."}]);
  plugins.push(["expo-build-properties",{android:{usesCleartextTraffic:!production}}]);
  return {...config,version:"1.4.3",orientation:"landscape",plugins,name:dev?"A.E.D.I.A. Dev":"A.E.D.I.A.",scheme:dev?"aedia-dev":"aedia",icon:"./assets/icon.png",splash:{...config.splash,image:"./assets/splash-icon.png",resizeMode:"contain",backgroundColor:"#ffffff"},android:{...config.android,adaptiveIcon:{...config.android?.adaptiveIcon,foregroundImage:"./assets/adaptive-icon.png",backgroundColor:"#ffffff"},package:dev?"com.aedia.reabilitacao.dev":"com.aedia.reabilitacao"},ios:{...config.ios,infoPlist:{...config.ios?.infoPlist,NSAppTransportSecurity:production?{NSAllowsArbitraryLoads:false}:{NSAllowsArbitraryLoads:true}},requireFullScreen:true,bundleIdentifier:dev?"com.aedia.reabilitacao.dev":"com.aedia.reabilitacao"},...(id?{extra:{...config.extra,eas:{...config.extra?.eas,projectId:id}},runtimeVersion:{policy:"appVersion"},updates:{url:`https://u.expo.dev/${id}`,checkAutomatically:"NEVER"}}:{})};
};
