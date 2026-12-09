!define /ifndef HD2_PUBLIC_UNINSTALLER "${__FILEDIR__}\..\target\installer-theme\uninstall.exe"

; The public setup is the WPF executable. Keep the engine private even when
; building directly through Tauri. Tauri signs the resulting bundle afterwards.
!finalize 'node "${__FILEDIR__}\..\..\scripts\build-custom-setup.mjs" wrap --engine "%1" --out "%1"' = 0

; Stop the legacy Electron build before this installer copies the Rust build.
; The shared Tauri macro in silent mode checks only these legacy executable
; names in the current user's session.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "HD2 Macro Terminal.exe" "旧版 HD2 Macro Terminal"
  !insertmacro CheckIfAppIsRunning "HD2-Trigger.exe" "旧版 HD2 Macro Terminal"
!macroend
