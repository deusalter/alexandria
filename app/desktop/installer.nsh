!include "FileFunc.nsh"

!ifndef BUILD_UNINSTALLER
  ; Reject installing into an Alexandria archive folder (e.g. Documents\Alexandria)
  ; or any existing non-empty folder that is not an earlier Alexandria installation.
  ; Sets $R9 to "1" if unsafe, "0" if safe.
  Function CheckSafeInstallDir
    Push $R0
    Push $R1
    StrCpy $R9 "0"

    ; Never install into a folder containing an Alexandria archive.
    IfFileExists "$INSTDIR\state.json" unsafe
    IfFileExists "$INSTDIR\manuscripts\*.*" unsafe
    IfFileExists "$INSTDIR\books\*.*" unsafe
    IfFileExists "$INSTDIR\notes\*.*" unsafe

    ; If the folder does not exist yet, it is safe.
    IfFileExists "$INSTDIR\*.*" 0 safe

    ; If it is already an Alexandria install (and has no archive files above), upgrading it is safe.
    IfFileExists "$INSTDIR\Alexandria.exe" safe
    IfFileExists "$INSTDIR\Uninstall Alexandria.exe" safe

    ; Otherwise check whether any non-dot entry exists in $INSTDIR; refuse non-empty folders.
    FindFirst $R0 $R1 "$INSTDIR\*.*"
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

  Function .onVerifyInstDir
    Call CheckSafeInstallDir
    StrCmp $R9 "1" 0 verify_ok
      Abort
    verify_ok:
  FunctionEnd
!endif

!macro customInit
  ${If} ${Silent}
    Call CheckSafeInstallDir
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
  ; Remove only Alexandria's own HKCU ProgID and OpenWith entries; never touch user archives or other apps.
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
  Delete "$INSTDIR\resources\elevate.exe"
  Delete "$INSTDIR\resources\app-update.yml"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"
  RMDir /r "$INSTDIR\resources\starter-library"

  ; Non-recursive RMDir only removes these folders when completely empty.
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR"
!macroend
