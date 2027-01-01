; Ajouts à l'installateur Windows (electron-builder inclut ce fichier de lui-même).
;
; « Ouvrir Requigami à l'ouverture de session » est une entrée que l'application
; écrit dans le registre, pas l'installateur : sans ces lignes, la désinstaller
; laissait Windows chercher Requigami.exe à chaque ouverture de session. Elle porte
; l'identifiant de l'application (main/windows-app-id.ts).
;
; Une mise à jour lance aussi le désinstallateur de la version précédente : le
; choix de l'utilisateur doit alors rester.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${endIf}
!macroend
