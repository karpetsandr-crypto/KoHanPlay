; дополнительные компоненты: спрашиваем один раз, ставим с правами администратора
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $0 HKCU "Software\KoHanPlay" "Components"
  StrCmp $0 "1" kp_done
  MessageBox MB_YESNO|MB_ICONQUESTION "Установить дополнительные компоненты?$\n$\nFPS, геймпад (ViGEmBus) и трансляция на телефон (Sunshine). Нужны права администратора. Античит некоторых игр может не любить драйверы." /SD IDNO IDNO kp_mark
  ExecShellWait "runas" "$INSTDIR\kohanplay.exe" '--setup "$USERNAME"'
  IfErrors kp_done
  kp_mark:
  WriteRegStr HKCU "Software\KoHanPlay" "Components" "1"
  kp_done:
!macroend

; помощники из bin держат свои файлы и мешают обновлению
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /IM PresentMon.exe'
  Pop $0
  nsExec::Exec 'taskkill /F /IM KoHanSensors.exe'
  Pop $0
  nsExec::Exec 'taskkill /F /IM KoHanCam.exe'
  Pop $0
  Sleep 1000
!macroend
