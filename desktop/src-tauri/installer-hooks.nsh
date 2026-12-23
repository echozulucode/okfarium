; Refuse to replace an installed CLI binary while another process owns it.
; Check the exact installed path; never terminate a host or an unrelated process.
!macro OKF_REQUIRE_CLI_CLOSED
  ${If} ${FileExists} "$INSTDIR\okfarium.exe"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\okfarium.exe", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p.r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONEXCLAMATION "Close OKFarium CLI and MCP clients, then retry Setup. Existing files were not replaced." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro OKF_REQUIRE_CLI_CLOSED
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro OKF_REQUIRE_CLI_CLOSED
!macroend
