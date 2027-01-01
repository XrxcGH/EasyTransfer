; With both kinds of install present, a silent update would pick the all-users one: it would ask for an administrator,
; replace that copy, and remove the one for this user. Only a copy for one user updates itself, so update that one.
!macro customInit
  ${if} ${isUpdated}
  ${andIf} ${Silent}
  ${andIf} $hasPerUserInstallation == "1"
    StrCpy $hasPerMachineInstallation "0"
    !insertmacro setInstallModePerUser
  ${endif}
!macroend

; An install for all users needs an administrator to replace it. This file tells the app not to update itself.
!macro customInstall
  ${if} $installMode == "all"
    FileOpen $0 "$INSTDIR\resources\all-users" w
    FileClose $0
  ${endif}
!macroend
