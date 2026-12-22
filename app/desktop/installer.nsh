!include "FileFunc.nsh"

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
