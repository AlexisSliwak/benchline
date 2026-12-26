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
!include "nsDialogs.nsh"
!include "Win\COM.nsh"
!define PROFILE "$APPDATA\Benchline"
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
UninstPage custom un.ProfilePage un.ProfileChoice
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Remove Benchline, downloaded builds and its shortcuts? Your local data will stay on this computer."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ShowRemoval
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Stage
Var Previous
Var Files
Var FileList
Var Subdir
Var DataMode
Var RemoveDataBox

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

; The Start or desktop shortcut may have been replaced since installation.
!macro ShortcutTarget link
  StrCpy $6 ""
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r3 ""
  ${If} $3 P<> 0
    ${IUnknown::QueryInterface} $3 '("${IID_IPersistFile}",.r4)'
    ${If} $4 P<> 0
      ${IPersistFile::Load} $4 '("${link}",0).r5'
      ${If} $5 == 0
        ${IShellLink::GetPath} $3 '(.r6,${NSIS_MAX_STRLEN},0,0).r5'
        ${If} $5 != 0
          StrCpy $6 ""
        ${EndIf}
      ${EndIf}
      ${IUnknown::Release} $4 ""
    ${EndIf}
    ${IUnknown::Release} $3 ""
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
    !insertmacro ShortcutTarget "$SMPROGRAMS\Benchline.lnk"
    ${If} $0 != "$INSTDIR"
    ${OrIf} $6 != "$INSTDIR\Benchline.exe"
      !insertmacro Fail "A different Benchline shortcut already exists in Start. Rename that shortcut and run setup again."
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetupContext
  StrCpy $DataMode "keep"
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $INSTDIR != "${ROOT}"
  ${OrIf} $0 != "$INSTDIR"
    !insertmacro Fail "Open Installed apps and select Benchline to remove the installed copy."
  ${EndIf}
FunctionEnd

Function un.ProfilePage
  StrCpy $DataMode "keep"
  ${Unless} ${FileExists} "${PROFILE}\.benchline-install"
    Abort
  ${EndUnless}
  !insertmacro MUI_HEADER_TEXT "Local data" "Keep your workspace for a future installation, or remove it now."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 22u "By default, your data stays in the following folder."
  Pop $0
  ${NSD_CreateLabel} 0 22u 100% 26u "${PROFILE}"
  Pop $0
  ${NSD_CreateCheckbox} 0 53u 100% 15u "Also delete my local Benchline data"
  Pop $RemoveDataBox
  ${NSD_Uncheck} $RemoveDataBox
  ${NSD_CreateLabel} 10u 73u 96% 60u "This deletes tasks, unfinished edits, settings, run history, retained outputs, local recovery copies, logs and cache. Exported backups, external projects and custom data folders stay in place."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.ProfileChoice
  ${NSD_GetState} $RemoveDataBox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $DataMode "delete"
  ${EndIf}
FunctionEnd

Function un.ShowRemoval
  ${If} $DataMode == "delete"
    !insertmacro MUI_HEADER_TEXT "Delete local data and uninstall?" "You cannot undo this. Choose Back to keep your data."
    ${NSD_SetText} $mui.UnConfirmPage.Text "This removes Benchline and permanently deletes your tasks, drafts, settings, history, outputs, recovery copies, logs and cache."
    ${NSD_SetText} $mui.Button.Next "Delete data"
    ; DM_SETDEFID makes Back the default even when Enter bypasses the focused control.
    SendMessage $HWNDPARENT 0x0401 3 0
    ${NSD_SetFocus} $mui.Button.Back
  ${EndIf}
FunctionEnd

!macro RemoveShortcut link
  ${If} ${FileExists} "${link}"
    !insertmacro ShortcutTarget "${link}"
    ${If} $6 == "$INSTDIR\Benchline.exe"
      Delete "${link}"
    ${EndIf}
  ${EndIf}
!macroend

!macro CheckLink path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i .r1'
  ${If} $1 != -1
    IntOp $1 $1 & 0x400
    ${If} $1 != 0
      !insertmacro Fail "A program path is a link. Move it aside before running setup."
    ${EndIf}
  ${EndIf}
!macroend

!macro CheckClosed
  !insertmacro CheckLink "$INSTDIR"
  !insertmacro CheckLink "$INSTDIR\Benchline.exe"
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

; Use names from disk, never paths read from the registry. Descend only into
; directories the installed version owned, skipping junctions and symlinks.
!macro Removal prefix
Function ${prefix}RemoveFiles
  FindFirst $0 $1 "$Files\$Subdir*"
  ${While} $1 != ""
    ${If} $1 != "."
    ${AndIf} $1 != ".."
      ClearErrors
      ReadRegDWORD $2 HKCU "$FileList" "$Subdir$1"
      ${Unless} ${Errors}
        System::Call 'kernel32::GetFileAttributesW(w "$Files\$Subdir$1") i .r3'
        IntOp $3 $3 & 0x410
        ${If} $2 == 1
        ${AndIf} $3 == 0
          ; Only local pre-manifest builds included this helper. Match its
          ; exact build fingerprint without running code from the previous app.
          VPatch::GetFileMD5 "$Files\$Subdir$1"
          Pop $4
          ${If} $4 == "B2E9655FC4718B2FBAA7B6868C1F1991"
            Delete "$Files\$Subdir$1"
          ${EndIf}
        ${ElseIf} $3 == $2
          ${If} $2 == 16
            Push $0
            Push $Subdir
            StrCpy $Subdir "$Subdir$1\"
            Call ${prefix}RemoveFiles
            Pop $Subdir
            Pop $0
          ${ElseIf} $2 == 0
            Delete "$Files\$Subdir$1"
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
    FindNext $0 $1
  ${EndWhile}
  FindClose $0
  RMDir "$Files\$Subdir"
FunctionEnd
!macroend
!insertmacro Removal ""
!insertmacro Removal "un."

Function RecordFiles
  ClearErrors
  !include "${PROGRAM_FILES}"
  WriteRegDWORD HKCU "$FileList" "Uninstall.exe" 0
FunctionEnd

!macro RemoveProgram prefix folder
  StrCpy $Files "${folder}"
  StrCpy $Subdir ""
  Call ${prefix}RemoveFiles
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
  StrCpy $FileList "${KEY}\Files"
  ${If} $Previous != ""
    ClearErrors
    ReadRegDWORD $0 HKCU "$FileList" "Uninstall.exe"
    ${If} ${Errors}
      !include "${LEGACY_FILES}"
      WriteRegDWORD HKCU "$FileList" "resources\removal.js" 1
      WriteRegDWORD HKCU "$FileList" "Uninstall.exe" 0
    ${EndIf}
    !insertmacro RemoveProgram "" "$Previous"
  ${EndIf}
  DeleteRegKey HKCU "$FileList"
  Call RecordFiles
  ${If} ${Errors}
    !insertmacro Fail "Windows could not register the installed files. Check your permissions and run setup again."
  ${EndIf}
SectionEnd

Function .onInstFailed
  ${If} $Stage != ""
    SetOutPath "$TEMP"
    StrCpy $FileList "${KEY}\StagedFiles"
    Call RecordFiles
    !insertmacro RemoveProgram "" "$Stage"
    DeleteRegKey HKCU "$FileList"
    DeleteRegKey /ifempty HKCU "${KEY}"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro CheckClosed
  SetOutPath "$TEMP"
  ${If} ${FileExists} "${PROFILE}\.benchline-install"
    ; Use the installed runtime and the fixed default profile. Never pass a user-selected path.
    !insertmacro CheckLink "$INSTDIR\resources"
    !insertmacro CheckLink "$INSTDIR\resources\removal.js"
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", w "1")'
    ClearErrors
    ExecWait '"$INSTDIR\Benchline.exe" "$INSTDIR\resources\removal.js" $DataMode' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
      ${If} $DataMode == "delete"
        !insertmacro Fail "Benchline could not verify or remove all local data. Check folder permissions and retry, or uninstall with data retention."
      ${EndIf}
      MessageBox MB_OK|MB_ICONINFORMATION "Some downloaded files may remain in ${PROFILE}. Your workspace was kept." /SD IDOK
    ${EndIf}
    !insertmacro CheckClosed
  ${EndIf}
  StrCpy $FileList "${KEY}\Files"
  !insertmacro RemoveProgram "un." "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\Benchline.exe"
    !insertmacro Fail "Windows could not remove Benchline. Close the app and try again."
  ${EndIf}
  ReadRegDWORD $0 HKCU "${KEY}" "DesktopShortcut"
  ${If} $0 == 1
    !insertmacro RemoveShortcut "$DESKTOP\Benchline.lnk"
  ${EndIf}
  !insertmacro RemoveShortcut "$SMPROGRAMS\Benchline.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
