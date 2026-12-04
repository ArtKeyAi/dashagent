; Halfdesk starts with the computer by default (2026-12-04): a value named after the app id under the user's Run key,
; and its Task Manager switch under StartupApproved (src/main/login.ts). electron-builder's uninstaller leaves both, so
; Windows would still try to start a removed Halfdesk at sign-in. An update runs the old version's uninstaller too, and
; start at login must survive that, so only a real uninstall removes them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${endIf}
!macroend
