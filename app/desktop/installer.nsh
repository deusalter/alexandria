!include "FileFunc.nsh"
!include "getProcessInfo.nsh"
!include "LogicLib.nsh"
Var pid

; The wizard's pictures are Alexandria's own (scripts/installer-art.mjs draws them just before the build), and its header
; and last page are Mordant's paper by day. Windows is told that the program knows about scaling, so that text and
; pictures are drawn in the screen's own pixels and not stretched afterwards.
ManifestDPIAware true
!define MUI_BGCOLOR "F3EDDD"
!define MUI_TEXTCOLOR "24201C"

!macro alexPictureFiles SCALE
  File "/oname=$PLUGINSDIR\side-${SCALE}.bmp" "${PROJECT_DIR}\desktop\installer-art\side-${SCALE}.bmp"
  File "/oname=$PLUGINSDIR\head-${SCALE}.bmp" "${PROJECT_DIR}\desktop\installer-art\head-${SCALE}.bmp"
!macroend

; Takes the pictures drawn for this screen's scaling in place of the ones at 100 %, which MUI has just laid out.
!macro alexPictures
  Push $0
  Push $1
  System::Call 'user32::GetDC(p0)p.r1'
  System::Call 'gdi32::GetDeviceCaps(pr1,i88)i.r0' ; 88: the screen's dots to the inch, across
  System::Call 'user32::ReleaseDC(p0,pr1)'
  ${If} $0 >= 180
    StrCpy $1 200
  ${ElseIf} $0 >= 156
    StrCpy $1 175
  ${ElseIf} $0 >= 132
    StrCpy $1 150
  ${ElseIf} $0 >= 108
    StrCpy $1 125
  ${Else}
    StrCpy $1 100
  ${EndIf}
  InitPluginsDir
  !insertmacro alexPictureFiles 100
  !insertmacro alexPictureFiles 125
  !insertmacro alexPictureFiles 150
  !insertmacro alexPictureFiles 175
  !insertmacro alexPictureFiles 200
  Delete "$PLUGINSDIR\modern-wizard.bmp"
  Rename "$PLUGINSDIR\side-$1.bmp" "$PLUGINSDIR\modern-wizard.bmp"
  Delete "$PLUGINSDIR\modern-header.bmp"
  Rename "$PLUGINSDIR\head-$1.bmp" "$PLUGINSDIR\modern-header.bmp"
  SetBrandingImage /IMGID=1046 /RESIZETOFIT "$PLUGINSDIR\modern-header.bmp"
  Pop $1
  Pop $0
!macroend

!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.alexPictures
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT alexPictures
!endif

; The functions come after the pages: only then has MUI taken the window that has a place for a header picture, and
; SetBrandingImage will not compile before that. electron-builder puts this macro there.
!macro customHeader
  !ifdef BUILD_UNINSTALLER
    Function un.alexPictures
      !insertmacro alexPictures
    FunctionEnd
  !else
    Function alexPictures
      !insertmacro alexPictures
    FunctionEnd
  !endif
!macroend

; An agent's helper (Alexandria.exe running server\mcp\server.mjs) has no window: nobody can close what they cannot see,
; so it is ended without a question. The question stays for a window that is open.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${If} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith('$INSTDIR\', 'CurrentCultureIgnoreCase') -and $$_.CommandLine -match 'server[\\/]mcp[\\/]server[.]mjs'} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $0
    Sleep 500
  ${EndIf}
  !insertmacro _CHECK_APP_RUNNING
!macroend

!ifndef BUILD_UNINSTALLER
  ; Check whether the folder in $R8 is safe to install into:
  ; refuses Alexandria archive folders and any existing non-empty folder that is not an earlier install.
  ; Sets $R9 to "1" if unsafe, "0" if safe.
  Function CheckSafeTargetDir
    Push $R0
    Push $R1
    StrCpy $R9 "0"

    ; Never install into a folder containing an Alexandria archive.
    IfFileExists "$R8\state.json" unsafe
    IfFileExists "$R8\manuscripts\*.*" unsafe
    IfFileExists "$R8\books\*.*" unsafe
    IfFileExists "$R8\notes\*.*" unsafe

    ; If the folder does not exist yet, it is safe.
    IfFileExists "$R8\*.*" 0 safe

    ; If it is already an Alexandria install (and has no archive files above), upgrading it is safe.
    IfFileExists "$R8\Alexandria.exe" safe
    IfFileExists "$R8\Uninstall Alexandria.exe" safe

    ; Otherwise check whether any non-dot entry exists in $R8; refuse non-empty folders.
    FindFirst $R0 $R1 "$R8\*.*"
    loop_check:
      StrCmp $R1 "" done_empty
      StrCmp $R1 "." next_entry
      StrCmp $R1 ".." next_entry
      FindClose $R0
      Goto unsafe
    next_entry:
      FindNext $R0 $R1
      Goto loop_check
    done_empty:
      FindClose $R0
      Goto safe

    unsafe:
      StrCpy $R9 "1"
    safe:
      Pop $R1
      Pop $R0
  FunctionEnd

  ; Interactive wizard directory verification:
  ; First refuse if the chosen folder itself is an archive (never nest the app inside an archive).
  ; Then, matching assistedInstaller.nsh's instFilesPre, if ${APP_FILENAME} is not in $INSTDIR,
  ; validate the effective child folder "$INSTDIR\${APP_FILENAME}" so a non-empty parent like D:\Apps is allowed.
  Function .onVerifyInstDir
    Push $0
    Push $R8

    ; Never allow picking an archive folder as the parent or target.
    IfFileExists "$INSTDIR\state.json" verify_reject
    IfFileExists "$INSTDIR\manuscripts\*.*" verify_reject
    IfFileExists "$INSTDIR\books\*.*" verify_reject
    IfFileExists "$INSTDIR\notes\*.*" verify_reject

    StrCpy $R8 "$INSTDIR"
    !ifdef allowToChangeInstallationDirectory
      ; Mirror assistedInstaller.nsh's instFilesPre: if ${APP_FILENAME} does not appear anywhere in $INSTDIR,
      ; instFilesPre will append \${APP_FILENAME}, so validate that effective child folder instead.
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      StrLen $R2 "${APP_FILENAME}"
      StrLen $R3 "$INSTDIR"
      StrCpy $R4 0
      StrCpy $0 ""
      find_app_name:
        IntCmp $R4 $R3 done_find_app_name 0 done_find_app_name
        StrCpy $R5 "$INSTDIR" $R2 $R4
        StrCmp "$R5" "${APP_FILENAME}" found_app_name
        IntOp $R4 $R4 + 1
        Goto find_app_name
      found_app_name:
        StrCpy $0 "${APP_FILENAME}"
      done_find_app_name:
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      StrCmp "$0" "" 0 check_target_now
      StrCpy $R8 "$INSTDIR\${APP_FILENAME}"
    check_target_now:
    !endif

    Call CheckSafeTargetDir
    StrCmp $R9 "1" verify_reject verify_ok

    verify_reject:
      Pop $R8
      Pop $0
      Abort

    verify_ok:
      Pop $R8
      Pop $0
  FunctionEnd
!endif

!macro customInit
  ${If} ${Silent}
    Push $R8
    StrCpy $R8 "$INSTDIR"
    Call CheckSafeTargetDir
    Pop $R8
    StrCmp $R9 "1" 0 silent_dir_ok
      SetErrorLevel 1
      Abort
    silent_dir_ok:
  ${EndIf}
!macroend

!macro customInstall
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/NOASSOC" $R1
  IfErrors 0 skip_assoc
    ; Register Alexandria as an "Open with" option for EPUB and PDF in HKCU (per-user, no admin)
    ; without hijacking the person's existing default viewer.
    WriteRegStr HKCU "Software\Classes\Alexandria.Book" "" "Alexandria Book"
    WriteRegStr HKCU "Software\Classes\Alexandria.Book\DefaultIcon" "" "$INSTDIR\resources\book.ico,0"
    WriteRegStr HKCU "Software\Classes\Alexandria.Book\shell\open\command" "" '"$INSTDIR\Alexandria.exe" "%1"'
    WriteRegStr HKCU "Software\Classes\.epub\OpenWithProgids" "Alexandria.Book" ""
    WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "Alexandria.Book" ""
  skip_assoc:
!macroend

!macro customUnInstall
  ; Remove only Alexandria's own HKCU ProgID and OpenWith values; never DeleteRegKey on shared .epub/.pdf keys.
  DeleteRegValue HKCU "Software\Classes\.epub\OpenWithProgids" "Alexandria.Book"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "Alexandria.Book"
  DeleteRegKey HKCU "Software\Classes\Alexandria.Book"
!macroend

!macro customRemoveFiles
  ; Replace electron-builder's default "RMDir /r $INSTDIR" so uninstalling or reinstalling
  ; ONLY removes Alexandria's own application files and NEVER deletes any user files
  ; (such as an archive, manuscripts, notes, or books) placed inside $INSTDIR.
  SetOutPath $TEMP

  Delete "$INSTDIR\Alexandria.exe"
  Delete "$INSTDIR\Uninstall Alexandria.exe"
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vulkan-1.dll"

  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\swiftshader"

  Delete "$INSTDIR\resources\app.asar"
  Delete "$INSTDIR\resources\book.ico"
  Delete "$INSTDIR\resources\THIRD-PARTY-LICENSES.txt"
  Delete "$INSTDIR\resources\elevate.exe"
  Delete "$INSTDIR\resources\app-update.yml"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"
  RMDir /r "$INSTDIR\resources\starter-library"
  RMDir /r "$INSTDIR\resources\models"

  ; Non-recursive RMDir only removes these folders when completely empty.
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR"

  ; Remove the cached installer copy left by electron-builder without touching user data or archives.
  RMDir /r "$LOCALAPPDATA\alexandria-updater"
!macroend
