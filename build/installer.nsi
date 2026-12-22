; CentralZap 24h — Instalador Oficial NSIS (Windows 10 / 11)
; Compatível com instalação interativa e atualização automática silenciosa (/S /D=...)
; Preserva 100% da pasta data\ (banco SQLite, usuários, auditoria e sessões WhatsApp)

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.1.0"
!endif
!ifndef SOURCE_DIR
  !define SOURCE_DIR "..\dist\CentralZap24h"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\dist\CentralZap24h-Setup-${APP_VERSION}.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "app.ico"
!endif

!define APP_NAME "CentralZap 24h"
!define APP_PUBLISHER "Fox Protege"
!define APP_EXE "CentralZap24h.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CentralZap24h"
!define APP_REG_KEY "Software\CentralZap24h"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\CentralZap24h"
InstallDirRegKey HKCU "${APP_REG_KEY}" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUnInstDetails show

; Compactação LZMA sólida para instalador menor e download mais rápido
SetCompressor /SOLID lzma

; Metadados do arquivo EXE (Propriedades do Windows)
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "© ${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_NAME} — Central Multi-WhatsApp para Portaria Remota"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"

; Aparência Modern UI 2
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao Instalador do ${APP_NAME}"
!define MUI_WELCOMEPAGE_TEXT "Este assistente vai instalar ou atualizar o ${APP_NAME} v${APP_VERSION} no seu computador.$\r$\n$\r$\nSe você já usa o sistema, seus usuários, conversas, auditoria e sessões do WhatsApp serão 100% preservados.$\r$\n$\r$\nClique em Avançar para continuar."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Iniciar o ${APP_NAME} agora"
!define MUI_FINISHPAGE_TITLE "${APP_NAME} v${APP_VERSION} instalado com sucesso!"
!define MUI_FINISHPAGE_TEXT "O ${APP_NAME} está pronto para uso. Um atalho foi criado na Área de Trabalho e no Menu Iniciar."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Instalar ${APP_NAME}" SecMain
  SectionIn RO

  ; 1. Encerra qualquer instância em execução na pasta de destino antes de atualizar os arquivos
  DetailPrint "Verificando instâncias em execução do ${APP_NAME}..."
  nsExec::ExecToStack 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$d = (\"$INSTDIR\").TrimEnd(\"\\\"); Get-CimInstance Win32_Process | Where-Object { ($$_.Name -eq \"CentralZap24h.exe\" -and ($$_.ExecutablePath -like ($$d + \"*\") -or -not $$_.ExecutablePath)) -or ($$_.Name -eq \"node.exe\" -and $$_.CommandLine -like (\"*\" + $$d + \"*\")) -or (($$_.Name -eq \"chrome.exe\" -or $$_.Name -eq \"msedge.exe\") -and $$_.CommandLine -and $$_.CommandLine.IndexOf(($$d + \"\data\tokens\\\"), [System.StringComparison]::OrdinalIgnoreCase) -ge 0) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 700"'
  Pop $0
  Pop $1

  SetOutPath "$INSTDIR"

  ; 2. Limpa apenas os arquivos antigos do programa (NUNCA toca na pasta data\!)
  DetailPrint "Preparando atualização limpa (preservando pasta data\)..."
  RMDir /r "$INSTDIR\app\src"
  RMDir /r "$INSTDIR\app\public"

  ; 3. Extrai os arquivos atualizados do sistema
  DetailPrint "Copiando executável e runtime portátil..."
  File "${SOURCE_DIR}\CentralZap24h.exe"
  File "${SOURCE_DIR}\LEIA-ME.txt"

  SetOutPath "$INSTDIR\runtime"
  File /r "${SOURCE_DIR}\runtime\*.*"

  SetOutPath "$INSTDIR\app"
  File /r "${SOURCE_DIR}\app\*.*"

  SetOutPath "$INSTDIR"

  ; 4. Grava desinstalador e registro em Aplicativos Instalados do Windows
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${APP_REG_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_REG_KEY}" "Version" "${APP_VERSION}"

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"

  ; 5. Cria atalhos na Área de Trabalho e no Menu Iniciar
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\Desinstalar ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  ; Em atualização silenciosa (/S), reabre o CentralZap 24h desacoplado (via ShellExecute) ao concluir
  IfSilent 0 +2
    ExecShell "open" "$INSTDIR\${APP_EXE}"
SectionEnd

Section "Uninstall"
  DetailPrint "Encerrando ${APP_NAME}..."
  nsExec::ExecToStack 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$d = (\"$INSTDIR\").TrimEnd(\"\\\"); Get-CimInstance Win32_Process | Where-Object { ($$_.Name -eq \"CentralZap24h.exe\") -or ($$_.Name -eq \"node.exe\" -and $$_.CommandLine -like (\"*\" + $$d + \"*\")) -or (($$_.Name -eq \"chrome.exe\" -or $$_.Name -eq \"msedge.exe\") -and $$_.CommandLine -and $$_.CommandLine.IndexOf(($$d + \"\data\tokens\\\"), [System.StringComparison]::OrdinalIgnoreCase) -ge 0) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 700"'
  Pop $0
  Pop $1

  ; Remove arquivos do programa (mantém data\ por padrão!)
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\LEIA-ME.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\app"

  ; Remove atalhos e registro
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${APP_REG_KEY}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "CentralZap24h"

  ; Pergunta ao usuário antes de remover dados (nunca apaga silenciosamente!)
  IfSilent keep_data
  IfFileExists "$INSTDIR\data\*.*" 0 remove_root
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "Deseja MANTER sua pasta de dados (conversas, usuários, auditoria e sessões do WhatsApp)?$\r$\n$\r$\n• Clique em SIM para manter os dados seguros.$\r$\n• Clique em NÃO para apagar tudo permanentemente." IDYES keep_data
    RMDir /r "$INSTDIR\data"
  remove_root:
    RMDir "$INSTDIR"
  keep_data:
SectionEnd
