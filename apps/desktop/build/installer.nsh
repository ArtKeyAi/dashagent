; Halfdesk was called Dashagent until December 2026, under another app id. Installing Halfdesk removes an installed
; Dashagent the way an update removes the version before it: Dashagent's own uninstaller runs silently and keeps its
; data. Halfdesk's first start copies that data over and leaves the original as a backup (src/main/migrate.ts).

; Dashagent's uninstall entry: electron-builder's id for the app id app.dashagent.desktop.
!define DASHAGENT_KEY "8f72346c-6931-5391-8eaa-dedc607bc970"

!macro customInstall
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${DASHAGENT_KEY}" "UninstallString"
  ${if} $R0 != ""
    !insertmacro GetInQuotes $R2 "$R0"
    ReadRegStr $R1 HKCU "Software\${DASHAGENT_KEY}" "InstallLocation"
    ${if} $R1 == ""
      Push $R2
      Call GetFileParent
      Pop $R1
    ${endif}
    ${if} ${FileExists} "$R2"
      ; Run from a copy, as an update does, so the uninstaller can remove its own folder.
      CopyFiles /SILENT "$R2" "$PLUGINSDIR\dashagent-uninstaller.exe"
      ExecWait '"$PLUGINSDIR\dashagent-uninstaller.exe" /S /KEEP_APP_DATA /currentuser --updated _?=$R1' $R3
      DetailPrint "Dashagent's uninstaller finished with $R3."
    ${endif}
  ${endif}
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend
