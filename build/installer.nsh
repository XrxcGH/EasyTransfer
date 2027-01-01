; An install for all users needs an administrator to replace it. This file tells the app not to update itself.
!macro customInstall
  ${if} $installMode == "all"
    FileOpen $0 "$INSTDIR\resources\all-users" w
    FileClose $0
  ${endif}
!macroend
