import { StyleSheet } from "react-native";
import { COLORS } from "./colors.js";

export const styles = StyleSheet.create({
  "safeArea": {
    "flex": 1,
    "backgroundColor": COLORS.background
  },
  "profileLayout": {
    "flex": 1,
    "flexDirection": "row",
    "alignItems": "center",
    "justifyContent": "center",
    "width": "100%",
    "maxWidth": 1120,
    "alignSelf": "center",
    "paddingHorizontal": 42,
    "paddingVertical": 22,
    "gap": 42
  },
  "profileIntro": {
    "flex": 0.9,
    "minWidth": 0,
    "alignItems": "flex-start",
    "justifyContent": "center"
  },
  "brandSubtitle": {
    "color": COLORS.muted,
    "fontSize": 12,
    "marginTop": 5
  },
  "welcome": {
    "color": COLORS.navy,
    "fontSize": 25,
    "fontWeight": "800",
    "marginTop": 20
  },
  "profileOptions": {
    "flex": 1.25,
    "minWidth": 0,
    "maxWidth": 620
  },
  "sectionLabel": {
    "color": COLORS.blue,
    "fontSize": 12,
    "fontWeight": "800",
    "letterSpacing": 1.3,
    "marginBottom": 12
  },
  "profileCard": {
    "minHeight": 96,
    "flexDirection": "row",
    "alignItems": "center",
    "backgroundColor": COLORS.surface,
    "borderWidth": 1,
    "borderColor": COLORS.border,
    "borderRadius": 18,
    "padding": 14,
    "marginBottom": 14,
    "shadowColor": COLORS.navy,
    "shadowOpacity": 0.06,
    "shadowRadius": 8,
    "shadowOffset": {
      "width": 0,
      "height": 3
    },
    "elevation": 2,
    "gap": 8
  },
  "profileIcon": {
    "width": 55,
    "minHeight": 55,
    "paddingVertical": 7,
    "borderRadius": 17,
    "alignItems": "center",
    "justifyContent": "center",
    "flexShrink": 0
  },
  "profileIconText": {
    "color": COLORS.blue,
    "fontSize": 16,
    "fontWeight": "800"
  },
  "cardText": {
    "flex": 1,
    "minWidth": 0,
    "flexShrink": 1,
    "marginHorizontal": 6
  },
  "cardTitle": {
    "color": COLORS.text,
    "fontSize": 16,
    "fontWeight": "800"
  },
  "cardDescription": {
    "color": COLORS.muted,
    "fontSize": 13,
    "marginTop": 5
  },
  "chevron": {
    "color": COLORS.muted,
    "fontSize": 30,
    "fontWeight": "300"
  },
  "bottomAction": {
    "minHeight": 52,
    "alignItems": "center",
    "justifyContent": "center",
    "paddingHorizontal": 16
  },
  "bottomIcon": {
    "fontSize": 21
  },
  "bottomLabel": {
    "color": COLORS.muted,
    "fontSize": 12,
    "marginTop": 3
  },
  "pressed": {
    "opacity": 0.7,
    "transform": [
      {
        "scale": 0.98
      }
    ]
  },
  "patientScreen": {
    "flex": 1,
    "paddingHorizontal": 42,
    "paddingTop": 18,
    "paddingBottom": 20
  },
  "patientHeader": {
    "flexDirection": "row",
    "justifyContent": "space-between",
    "flexWrap": "wrap",
    "gap": 8
  },
  "backButton": {
    "minHeight": 52,
    "flexDirection": "row",
    "flexWrap": "wrap",
    "alignItems": "center",
    "padding": 8
  },
  "backArrow": {
    "fontSize": 26,
    "marginRight": 4
  },
  "backLabel": {
    "color": COLORS.blue,
    "fontSize": 14,
    "fontWeight": "700"
  },
  "settingsButton": {
    "flexDirection": "row",
    "alignItems": "center",
    "flexShrink": 1,
    "padding": 8,
    "minHeight": 52,
    "gap": 5
  },
  "settingsIcon": {
    "color": COLORS.blue,
    "fontSize": 18,
    "marginRight": 6
  },
  "settingsLabel": {
    "fontSize": 14,
    "flexShrink": 1
  },
  "patientContent": {
    "width": "100%",
    "maxWidth": 1060,
    "alignSelf": "center",
    "paddingBottom": 30
  },
  "patientGreeting": {
    "flexShrink": 1,
    "minWidth": 0
  },
  "eyebrow": {
    "color": COLORS.blue,
    "fontSize": 11,
    "fontWeight": "800",
    "letterSpacing": 1.4
  },
  "patientTitle": {
    "color": COLORS.navy,
    "fontSize": 29,
    "fontWeight": "800",
    "marginTop": 5
  },
  "levelArea": {
    "marginTop": 10
  },
  "sectionTitle": {
    "color": COLORS.text,
    "fontSize": 18,
    "fontWeight": "800",
    "marginBottom": 12
  },
  "levelRow": {
    "flexDirection": "row",
    "gap": 14
  },
  "levelCard": {
    "flex": 1,
    "minWidth": 0,
    "minHeight": 132,
    "borderRadius": 18,
    "padding": 15,
    "borderWidth": 1
  },
  "levelTitle": {
    "fontSize": 14,
    "fontWeight": "800",
    "marginTop": 12
  },
  "achievementCard": {
    "flexDirection": "row",
    "alignItems": "center",
    "backgroundColor": COLORS.surface,
    "borderWidth": 1,
    "borderColor": COLORS.border,
    "borderRadius": 18,
    "padding": 13,
    "marginTop": 10,
    "minHeight": 72
  },
  "trophyCircle": {
    "width": 46,
    "height": 46,
    "borderRadius": 15,
    "backgroundColor": COLORS.goldSoft,
    "alignItems": "center",
    "justifyContent": "center"
  },
  "trophy": {
    "color": COLORS.gold,
    "fontSize": 22
  },
  "achievementText": {
    "flex": 1,
    "minWidth": 0,
    "marginHorizontal": 8
  },
  "achievementTitle": {
    "color": COLORS.text,
    "fontSize": 14,
    "fontWeight": "800"
  },
  "achievementSubtitle": {
    "color": COLORS.muted,
    "fontSize": 12,
    "marginTop": 4
  },
  "stars": {
    "fontSize": 15,
    "letterSpacing": 1
  },
  "pageScroll": {
    "flexGrow": 1,
    "paddingVertical": 16,
    "alignItems": "center"
  },
  "pageContent": {
    "width": "100%",
    "maxWidth": 1060,
    "gap": 12
  },
  "pageHeader": {
    "flexDirection": "row",
    "alignItems": "center",
    "gap": 12,
    "marginBottom": 6
  },
  "pageHeaderText": {
    "flex": 1,
    "minWidth": 0
  },
  "pageTitle": {
    "fontSize": 25,
    "fontWeight": "800"
  },
  "pageSubtitle": {
    "fontSize": 13,
    "marginTop": 3
  },
  "headerSpacer": {
    "width": 0,
    "height": 0
  },
  "notice": {
    "borderWidth": 1,
    "borderRadius": 12,
    "padding": 12,
    "flexDirection": "row",
    "alignItems": "center"
  },
  "noticeText": {
    "flex": 1,
    "fontSize": 13,
    "lineHeight": 19
  },
  "noticeClose": {
    "fontSize": 22,
    "paddingHorizontal": 6
  },
  "formCard": {
    "width": "100%",
    "maxWidth": 720,
    "alignSelf": "center",
    "borderWidth": 1,
    "borderRadius": 18,
    "padding": 14,
    "gap": 12
  },
  "formTitle": {
    "fontWeight": "800",
    "marginBottom": 4
  },
  "fieldGroup": {
    "gap": 6,
    "width": "100%"
  },
  "fieldLabel": {
    "fontWeight": "700"
  },
  "textInput": {
    "minHeight": 56,
    "borderWidth": 1,
    "borderRadius": 11,
    "padding": 12
  },
  "primaryButton": {
    "minHeight": 58,
    "maxWidth": "100%",
    "borderRadius": 12,
    "padding": 14,
    "alignItems": "center",
    "justifyContent": "center",
    "flexShrink": 1
  },
  "primaryButtonText": {
    "color": "#FFFFFF",
    "fontSize": 17,
    "fontWeight": "700",
    "textAlign": "center"
  },
  "formSwitch": {
    "minHeight": 52,
    "padding": 10,
    "alignItems": "center",
    "justifyContent": "center"
  },
  "formSwitchText": {
    "fontWeight": "700",
    "fontSize": 13
  },
  "smallButton": {
    "minHeight": 52,
    "minWidth": 56,
    "maxWidth": "100%",
    "paddingHorizontal": 16,
    "paddingVertical": 12,
    "borderWidth": 1,
    "borderRadius": 12,
    "justifyContent": "center",
    "alignItems": "center",
    "flexShrink": 1
  },
  "smallButtonText": {
    "fontSize": 16,
    "fontWeight": "700",
    "textAlign": "center"
  },
  "modalityIcon": {
    "width": 46,
    "height": 46,
    "borderRadius": 14,
    "alignItems": "center",
    "justifyContent": "center"
  },
  "modalityIconText": {
    "fontSize": 23,
    "fontWeight": "800"
  },
  "progressTrack": {
    "height": 8,
    "width": "100%",
    "borderRadius": 6,
    "backgroundColor": "#D5E1EA",
    "overflow": "hidden",
    "marginTop": 8
  },
  "progressFill": {
    "height": "100%",
    "borderRadius": 6
  },
  "answerChoice": {
    "width": "100%",
    "minHeight": 64,
    "padding": 14,
    "alignItems": "center",
    "justifyContent": "center",
    "borderWidth": 1,
    "borderRadius": 12
  },
  "answerChoiceText": {
    "fontSize": 17,
    "fontWeight": "700",
    "textAlign": "center"
  },
  "emptyState": {
    "minHeight": 88,
    "padding": 18,
    "borderWidth": 1,
    "borderRadius": 14,
    "alignItems": "center",
    "justifyContent": "center"
  },
  "emptyStateText": {
    "fontSize": 13,
    "textAlign": "center",
    "lineHeight": 19
  },
  "tabRow": {
    "flexDirection": "row",
    "flexWrap": "wrap",
    "gap": 10
  },
  "tabButton": {
    "minHeight": 54,
    "minWidth": 120,
    "flexGrow": 1,
    "borderWidth": 1,
    "borderRadius": 12,
    "padding": 12,
    "alignItems": "center",
    "justifyContent": "center",
    "flexBasis": 130,
    "flexShrink": 1
  },
  "tabButtonText": {
    "fontSize": 12,
    "fontWeight": "800"
  },
  "settingRow": {
    "minHeight": 78,
    "borderWidth": 1,
    "borderRadius": 14,
    "padding": 12,
    "flexDirection": "row",
    "alignItems": "center",
    "gap": 8
  },
  "toggle": {
    "width": 50,
    "height": 28,
    "borderRadius": 16,
    "padding": 3,
    "justifyContent": "center"
  },
  "toggleKnob": {
    "width": 22,
    "height": 22,
    "borderRadius": 12,
    "backgroundColor": "#FFFFFF"
  },
  "toggleKnobOn": {
    "alignSelf": "flex-end"
  },
  "stackedHeader": {
    "flexDirection": "column",
    "alignItems": "flex-start"
  },
  "patientOverview": {
    "flexDirection": "row",
    "justifyContent": "space-between",
    "alignItems": "flex-start",
    "gap": 16
  },
  "answerChoiceWide": {
    "width": "46%",
    "minHeight": 72
  }
});
