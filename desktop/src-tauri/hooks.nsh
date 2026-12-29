; Stops a running Troop before the installer replaces it or the uninstaller removes it. Troop normally sits in the tray,
; and the installer would otherwise end it by force, which leaves its server running on the port.
; --quit returns before the server has stopped, so the wait after it is needed.

!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$INSTDIR\Troop.exe" 0 +3
  ExecWait '"$INSTDIR\Troop.exe" --quit'
  Sleep 3000
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\Troop.exe" 0 +3
  ExecWait '"$INSTDIR\Troop.exe" --quit'
  Sleep 3000
!macroend
