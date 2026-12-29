; дополнительные компоненты: спрашиваем один раз, ставим с правами администратора
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $0 HKCU "Software\KoHanPlay" "Components"
  StrCmp $0 "1" kp_done
  MessageBox MB_YESNO|MB_ICONQUESTION "Установить дополнительные компоненты?$\n$\nТемпература процессора (PawnIO), FPS, геймпад (ViGEmBus) и трансляция на телефон (Sunshine). Нужны права администратора. Античит некоторых игр может не любить драйверы." /SD IDNO IDNO kp_mark
  ExecShellWait "runas" "$SYSDIR\cmd.exe" '/c ""$INSTDIR\bin\setup.cmd" "$USERNAME""'
  IfErrors kp_done
  kp_mark:
  WriteRegStr HKCU "Software\KoHanPlay" "Components" "1"
  kp_done:
!macroend
