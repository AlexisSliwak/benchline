Target amd64-unicode
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 32
AllowSkipFiles off
Name "Benchline"
OutFile "${SETUP}"
BrandingText "Benchline ${VERSION}"
VIProductVersion "${NUMERIC_VERSION}"
VIAddVersionKey "ProductName" "Benchline"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Benchline ${VERSION} Setup"
VIAddVersionKey "CompanyName" "Benchline"
VIAddVersionKey "LegalCopyright" "Benchline contributors"

!include "MUI2.nsh"
!define ROOT "$LOCALAPPDATA\Programs\Benchline"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Benchline"
!define MUI_ICON "${ASSETS}\icon.ico"
!define MUI_UNICON "${ASSETS}\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ASSETS}\setup.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Benchline"
!define MUI_WELCOMEPAGE_TEXT "This will install Benchline ${VERSION} for your Windows account and add it to the Start menu.$\r$\n$\r$\nClose Benchline before continuing. Your tasks, settings and benchmark history will stay in place."
!define MUI_WELCOMEPAGE_BUTTON "Install"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Benchline is installed"
!define MUI_FINISHPAGE_TEXT "Open Benchline now or find it in the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Benchline.exe"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Remove Benchline and its shortcuts? Your tasks, settings, history and saved outputs will stay on this computer."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Stage
Var Previous
Var Files

!macro Fail message
  MessageBox MB_ICONSTOP|MB_OK "${message}" /SD IDOK
  SetErrorLevel 2
  Abort
!macroend

!macro SetupContext
  SetShellVarContext current
  SetRegView 64
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\BenchlineSetup") p .r1 ?e'
  Pop $0
  ${If} $0 == 183
    !insertmacro Fail "Another Benchline setup is open. Finish it first and try again."
  ${EndIf}
!macroend

Function .onInit
  !insertmacro SetupContext
  StrCpy $INSTDIR "${ROOT}"
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} ${FileExists} "$INSTDIR\*.*"
  ${AndIf} $0 != "$INSTDIR"
    !insertmacro Fail "The installation folder already exists and does not belong to Benchline. Move it aside before running setup."
  ${EndIf}
  ${If} ${FileExists} "$SMPROGRAMS\Benchline.lnk"
  ${AndIf} $0 != "$INSTDIR"
    !insertmacro Fail "A different Benchline shortcut already exists in Start. Rename that shortcut and run setup again."
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetupContext
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $INSTDIR != "${ROOT}"
  ${OrIf} $0 != "$INSTDIR"
    !insertmacro Fail "Open Installed apps and select Benchline to remove the installed copy."
  ${EndIf}
FunctionEnd

!macro CheckClosed
  ${If} ${FileExists} "$INSTDIR\Benchline.exe"
    ; Windows can briefly lock the executable again after the app closes.
    ; Allow up to three seconds for shutdown, but never replace a locked app.
    StrCpy $2 30
    ${Do}
      ClearErrors
      FileOpen $0 "$INSTDIR\Benchline.exe" a
      ${Unless} ${Errors}
        FileClose $0
        ${ExitDo}
      ${EndUnless}
      ${If} $2 == 0
        !insertmacro Fail "Close Benchline and run setup again. If it is already closed, check access to its installation folder."
      ${EndIf}
      IntOp $2 $2 - 1
      Sleep 100
    ${Loop}
  ${EndIf}
!macroend

; The generated list contains only files shipped in the app. Leave any user
; files in place and never recurse into an arbitrary directory.
!macro RemoveProgram folder
  StrCpy $Files "${folder}"
  !include "${REMOVE_FILES}"
  Delete "$Files\Uninstall.exe"
  RMDir "$Files"
!macroend

Function DesktopShortcut
  ${Unless} ${FileExists} "$DESKTOP\Benchline.lnk"
    ClearErrors
    CreateShortcut "$DESKTOP\Benchline.lnk" "$INSTDIR\Benchline.exe"
    ${Unless} ${Errors}
      WriteRegDWORD HKCU "${KEY}" "DesktopShortcut" 1
    ${EndUnless}
  ${EndUnless}
FunctionEnd

Section "Benchline"
  !insertmacro CheckClosed
  ; Stage on the same volume before replacing an existing installation.
  ClearErrors
  CreateDirectory "$LOCALAPPDATA\Programs"
  GetTempFileName $Stage "$LOCALAPPDATA\Programs"
  ${If} ${Errors}
    !insertmacro Fail "Could not create a setup folder. Check your permissions and available disk space."
  ${EndIf}
  Delete "$Stage"
  SetOutPath "$Stage"
  File /r "${APP}\*"
  WriteUninstaller "$Stage\Uninstall.exe"
  SetOutPath "$TEMP"
  ${If} ${Errors}
    !insertmacro Fail "Setup could not write all program files. Check available disk space and run setup again."
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\*.*"
    StrCpy $Previous "$Stage.previous"
    Rename "$INSTDIR" "$Previous"
    ${If} ${Errors}
      !insertmacro Fail "Could not replace Benchline. Close the app and run setup again."
    ${EndIf}
  ${EndIf}
  Rename "$Stage" "$INSTDIR"
  ${If} ${Errors}
    ${If} $Previous != ""
      Rename "$Previous" "$INSTDIR"
    ${EndIf}
    !insertmacro Fail "Could not finish installation. Check access to the Programs folder and run setup again."
  ${EndIf}
  StrCpy $Stage ""
  SetOutPath "$INSTDIR"
  CreateShortcut "$SMPROGRAMS\Benchline.lnk" "$INSTDIR\Benchline.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Benchline"
  WriteRegStr HKCU "${KEY}" "Publisher" "Benchline"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Benchline.exe"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "${WEBSITE}"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${SIZE}
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${If} ${Errors}
    !insertmacro Fail "Windows could not register Benchline. Check your account permissions and run setup again."
  ${EndIf}
  ${If} $Previous != ""
    !insertmacro RemoveProgram "$Previous"
  ${EndIf}
SectionEnd

Function .onInstFailed
  ${If} $Stage != ""
    SetOutPath "$TEMP"
    !insertmacro RemoveProgram "$Stage"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro CheckClosed
  SetOutPath "$TEMP"
  !insertmacro RemoveProgram "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\Benchline.exe"
    !insertmacro Fail "Windows could not remove Benchline. Close the app and try again."
  ${EndIf}
  ReadRegDWORD $0 HKCU "${KEY}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "$DESKTOP\Benchline.lnk"
  ${EndIf}
  Delete "$SMPROGRAMS\Benchline.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
