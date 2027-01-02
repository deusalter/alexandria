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

; Write helper-guard script and UTF-16LE config into $PLUGINSDIR once (handles spaces, quotes, and Unicode paths).
!macro ensureHelperGuardFiles
  InitPluginsDir
  ${IfNot} ${FileExists} "$PLUGINSDIR\guard-helpers.cfg"
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    StrCpy $pid $0
    File "/oname=$PLUGINSDIR\guard-helpers.ps1" "${PROJECT_DIR}\desktop\guard-helpers.ps1"
    FileOpen $0 "$PLUGINSDIR\guard-helpers.cfg" w
    FileWriteUTF16LE /BOM $0 "$INSTDIR$\r$\n"
    FileWriteUTF16LE $0 "$PLUGINSDIR\guard-helpers.run$\r$\n"
    FileWriteUTF16LE $0 "$pid$\r$\n"
    FileClose $0
  ${EndIf}
!macroend

; Stop only agent helpers (Alexandria.exe running server\mcp\server.mjs) inside $INSTDIR.
; Never touches an open Alexandria window or any other program.
!macro stopHelpersInInstDir
  ${If} $IsPowerShellAvailable == 0
    !insertmacro ensureHelperGuardFiles
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\guard-helpers.ps1" -Cfg "$PLUGINSDIR\guard-helpers.cfg" -Once`
    Pop $0
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
  Var exeUpdateFailed
  !macro stopHelperGuard
    ${If} ${FileExists} "$PLUGINSDIR\guard-helpers.run"
      Delete "$PLUGINSDIR\guard-helpers.run"
      Sleep 250
    ${EndIf}
    Delete "$INSTDIR\.alexandria-updating"
  !macroend

  !macro cleanParkedOldFiles
    ${If} ${FileExists} "$INSTDIR\Alexandria.exe"
      ${If} ${FileExists} "$INSTDIR\Alexandria.exe.old"
        !insertmacro stopHelpersInInstDir
        Sleep 150
        Delete "$INSTDIR\Alexandria.exe.old"
      ${EndIf}
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\resources\app.asar"
      ${If} ${FileExists} "$INSTDIR\resources\app.asar.old"
        Delete "$INSTDIR\resources\app.asar.old"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro startHelperGuard
    !insertmacro ensureHelperGuardFiles

    ; Keep a run flag in $PLUGINSDIR (never touched by the old uninstaller) and a marker in $INSTDIR
    ; so any new helper exits quietly at startup without locking Alexandria.exe.
    FileOpen $0 "$PLUGINSDIR\guard-helpers.run" w
    FileWrite $0 "$pid"
    FileClose $0

    ${If} ${FileExists} "$INSTDIR\*.*"
      FileOpen $0 "$INSTDIR\.alexandria-updating" w
      FileWrite $0 "$pid"
      FileClose $0
    ${EndIf}

    ${If} $IsPowerShellAvailable == 0
      Push $1
      StrCpy $1 '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\guard-helpers.ps1" -Cfg "$PLUGINSDIR\guard-helpers.cfg"'
      System::Call 'shell32::ShellExecuteW(p0, w "open", w "$PowerShellPath", w r1, w "$PLUGINSDIR", i 0)'
      Pop $1
    ${EndIf}
  !macroend

  ; Verify that Alexandria.exe on disk matches this setup's version. Never fails on an unrelated held file
  ; (e.g. ffmpeg.dll or a locale .pak) when Alexandria.exe itself was updated, and never aborts before
  ; electron-builder writes the uninstaller, Installed Apps entry, and Start menu shortcuts.
  !macro verifyInstalledExe
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4

    StrCpy $exeUpdateFailed "0"
    ClearErrors
    GetDllVersion "$EXEPATH" $R0 $R1
    ClearErrors
    GetDllVersion "$INSTDIR\Alexandria.exe" $R2 $R3
    ${If} ${Errors}
    ${OrIf} $R2 != $R0
    ${OrIf} $R3 != $R1
      StrCpy $exeUpdateFailed "1"
    ${EndIf}

    ${If} $exeUpdateFailed == "1"
      ${IfNot} ${FileExists} "$PLUGINSDIR\7z-out\Alexandria.exe"
        CreateDirectory "$PLUGINSDIR\7z-out"
        SetOutPath "$PLUGINSDIR\7z-out"
        Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
        SetOutPath "$INSTDIR"
      ${EndIf}

      StrCpy $R4 0
      ${DoWhile} $R4 < 6
        IntOp $R4 $R4 + 1
        DetailPrint "Retrying Alexandria.exe update to ${VERSION} (attempt $R4)..."
        !insertmacro stopHelpersInInstDir
        Sleep 100
        ClearErrors
        CopyFiles /SILENT "$PLUGINSDIR\7z-out\*" "$INSTDIR"
        ClearErrors
        GetDllVersion "$INSTDIR\Alexandria.exe" $R2 $R3
        ${If} ${Errors}
        ${OrIf} $R2 != $R0
        ${OrIf} $R3 != $R1
          ; If an unrelated file in 7z-out was held and aborted the directory CopyFiles, try Alexandria.exe directly.
          ClearErrors
          CopyFiles /SILENT "$PLUGINSDIR\7z-out\Alexandria.exe" "$INSTDIR\Alexandria.exe"
          ClearErrors
          GetDllVersion "$INSTDIR\Alexandria.exe" $R2 $R3
        ${EndIf}
        ${IfNot} ${Errors}
        ${AndIf} $R2 == $R0
        ${AndIf} $R3 == $R1
          StrCpy $exeUpdateFailed "0"
          ${ExitDo}
        ${EndIf}
      ${Loop}
    ${EndIf}

    ; If Alexandria.exe still could not be updated, restore any parked prior files so the previous version
    ; remains whole and runnable; let setup still write the uninstaller, Installed Apps entry, and shortcuts,
    ; then fail cleanly in customInstall with the true on-disk DisplayVersion.
    ${If} $exeUpdateFailed == "1"
      ${IfNot} ${FileExists} "$INSTDIR\Alexandria.exe"
        ${If} ${FileExists} "$INSTDIR\Alexandria.exe.old"
          Rename "$INSTDIR\Alexandria.exe.old" "$INSTDIR\Alexandria.exe"
        ${EndIf}
      ${EndIf}
      ${If} ${FileExists} "$INSTDIR\resources\app.asar.old"
        Delete "$INSTDIR\resources\app.asar"
        Rename "$INSTDIR\resources\app.asar.old" "$INSTDIR\resources\app.asar"
      ${EndIf}
    ${EndIf}

    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
  !macroend

  !macro customFiles_x64
    !insertmacro verifyInstalledExe
  !macroend
  !macro customFiles_arm64
    !insertmacro verifyInstalledExe
  !macroend
  !macro customFiles_ia32
    !insertmacro verifyInstalledExe
  !macroend

  Function .onInstFailed
    ${IfNot} ${FileExists} "$INSTDIR\Alexandria.exe"
      ${If} ${FileExists} "$INSTDIR\Alexandria.exe.old"
        Rename "$INSTDIR\Alexandria.exe.old" "$INSTDIR\Alexandria.exe"
      ${EndIf}
    ${EndIf}
    ${IfNot} ${FileExists} "$INSTDIR\resources\app.asar"
      ${If} ${FileExists} "$INSTDIR\resources\app.asar.old"
        Rename "$INSTDIR\resources\app.asar.old" "$INSTDIR\resources\app.asar"
      ${EndIf}
    ${EndIf}
    !insertmacro stopHelperGuard
    ${If} ${FileExists} "$INSTDIR\Alexandria.exe"
      Delete "$INSTDIR\Alexandria.exe.old"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\resources\app.asar"
      Delete "$INSTDIR\resources\app.asar.old"
    ${EndIf}
  FunctionEnd
!endif

; An agent's helper (Alexandria.exe running server\mcp\server.mjs) has no window: nobody can close what they cannot see,
; so it is ended without a question and kept down while files are copied. The question stays for a window that is open.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${If} $IsPowerShellAvailable == 0
    !insertmacro stopHelpersInInstDir
  ${EndIf}
  !ifndef BUILD_UNINSTALLER
    !insertmacro startHelperGuard
  !endif
  ; Only skip _CHECK_APP_RUNNING when -HasWindow exits 2 (confirmed no open GUI window in $INSTDIR).
  ; Any other exit code (window found, policy blocked, WMI error, or no PowerShell) fails safe and asks.
  Push $R9
  StrCpy $R9 "1"
  ${If} $IsPowerShellAvailable == 0
    !insertmacro ensureHelperGuardFiles
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\guard-helpers.ps1" -Cfg "$PLUGINSDIR\guard-helpers.cfg" -HasWindow`
    Pop $0
    ${If} $0 == 2
      StrCpy $R9 "0"
    ${EndIf}
  ${EndIf}
  ${If} $R9 == "1"
    !insertmacro _CHECK_APP_RUNNING
  ${EndIf}
  Pop $R9
  ; No GUI window is open now. Move any prior Alexandria.exe and app.asar aside to .old so external agents
  ; cannot spawn the old binary and re-lock it during copy, while keeping the prior files intact for recovery
  ; until the new version is verified in customInstall.
  !ifndef BUILD_UNINSTALLER
    ${If} ${FileExists} "$INSTDIR\Alexandria.exe"
      Delete "$INSTDIR\Alexandria.exe.old"
      Rename "$INSTDIR\Alexandria.exe" "$INSTDIR\Alexandria.exe.old"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\resources\app.asar"
      Delete "$INSTDIR\resources\app.asar.old"
      Rename "$INSTDIR\resources\app.asar" "$INSTDIR\resources\app.asar.old"
    ${EndIf}
  !endif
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
  !insertmacro stopHelperGuard
  !insertmacro cleanParkedOldFiles
  ${If} $exeUpdateFailed == "1"
    ; Keep the Installed Apps entry, uninstaller, and Start menu shortcut intact, but record the
    ; actual version of Alexandria.exe on disk so Installed Apps never claims the new version.
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    ClearErrors
    GetDllVersion "$INSTDIR\Alexandria.exe" $R0 $R1
    ${IfNot} ${Errors}
      IntOp $R2 $R0 >> 16
      IntOp $R2 $R2 & 0x0000FFFF
      IntOp $R3 $R0 & 0x0000FFFF
      IntOp $R4 $R1 >> 16
      IntOp $R4 $R4 & 0x0000FFFF
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion" "$R2.$R3.$R4"
    ${EndIf}
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
    DetailPrint "Alexandria.exe could not be updated to version ${VERSION} because another program kept Alexandria.exe open."
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "Alexandria could not update Alexandria.exe to version ${VERSION} because another program kept Alexandria.exe in use.$\r$\n$\r$\nClose any program holding Alexandria.exe and run setup again."
    ${EndIf}
    SetErrorLevel 1
    Quit
  ${EndIf}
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
