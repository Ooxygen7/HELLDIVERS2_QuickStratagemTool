(() => {
  // Cancel the browser menu while allowing the target's own right-click action.
  window.addEventListener("contextmenu", event => event.preventDefault(), { capture: true });
  const tauri = window.__TAURI__;
  if (!tauri?.core?.invoke || !tauri?.event?.listen) {
    throw new Error("Tauri runtime is unavailable");
  }

  const invoke = (command, argumentsObject) => tauri.core.invoke(command, argumentsObject);
  const subscribe = (event, callback) => tauri.event.listen(event, ({ payload }) => callback(payload));

  window.electronAPI = Object.freeze({
    minimize: () => invoke("window_minimize"),
    tray: () => invoke("window_tray"),
    close: async () => {
      // Arm the native watchdog before awaiting renderer-side storage. A
      // wedged WebView or file-system request must not make exit hang forever.
      await invoke("begin_exit");
      if (typeof window.flushPendingDataSaves === "function") {
        await window.flushPendingDataSaves();
      }
      return invoke("window_close");
    },
    sendMacro: (payload) => invoke("execute_macro", { payload }),

    onGlobalKeyDown: (callback) => subscribe("global-keydown", callback),
    onGlobalMouseDown: (callback) => subscribe("global-mousedown", callback),
    onGlobalGamepad: (callback) => subscribe("global-gamepad", callback),
    onGlobalWheel: (callback) => subscribe("global-wheel", callback),
    onQuitRequested: (callback) => subscribe("quit-requested", callback),
    setGlobalInputFilter: (config, captureAll) => invoke("set_global_input_filter", { config, captureAll }),
    getInputDiagnostics: () => invoke("get_input_diagnostics"),
    onNativeShortcut: (callback) => subscribe("native-shortcut", callback),
    onWheelBindingError: (callback) => subscribe("wheel-binding-error", callback),
    onShortcutPauseChanged: (callback) => subscribe("shortcut-pause-changed", callback),
    onNativeMacroStarted: (callback) => subscribe("native-macro-started", callback),
    onNativeMacroFinished: (callback) => subscribe("native-macro-finished", callback),

    toggleOverlay: () => invoke("toggle_overlay"),
    selectRuntimeMode: (mode) => invoke("select_runtime_mode", { mode }),
    sizeMdl3Window: (expanded, releaseNotes = false) => invoke("size_mdl3_window", { expanded, releaseNotes }),
    lockOverlay: () => invoke("lock_overlay"),
    unlockOverlay: () => invoke("unlock_overlay"),
    resizeOverlay: (width, height) => invoke("resize_overlay", { width, height }),
    setOverlayPosition: (position) => invoke("set_overlay_position", { position }),
    updateOverlaySettings: (settings) => invoke("update_overlay_settings", { settings }),
    updateOverlay: (data) => invoke("update_overlay", { data }),
    highlightOverlay: (data) => invoke("highlight_overlay", { data }),
    updateSelection: (index) => invoke("update_selection", { index }),
    getOverlaySnapshot: () => invoke("get_overlay_snapshot"),

    loadData: (filename) => invoke("load_data", { filename }),
    waitMdl3Loadout: (previous) => invoke("wait_mdl3_loadout", { previous }),
    saveData: (filename, data) => invoke("save_data", { filename, data }),

    onOverlaySettings: (callback) => subscribe("overlay-settings", callback),
    onSelectionChanged: (callback) => subscribe("selection-changed", callback),
    onHighlightItem: (callback) => subscribe("highlight-item", callback),
    onRenderOverlay: (callback) => subscribe("render-overlay", callback),
    onOverlayLocked: (callback) => subscribe("overlay-locked", callback),
    onOverlayUnlocked: (callback) => subscribe("overlay-unlocked", callback),

    showToast: (payload) => invoke("show_toast", { payload }),
    hideToast: (generation) => invoke("hide_toast", { generation }),
    getLastToast: () => invoke("get_last_toast"),
    onShowToast: (callback) => subscribe("show-toast", callback),

    takeStartupStarReminder: () => invoke("take_startup_star_reminder"),
    takeElevationReminder: () => invoke("take_elevation_reminder"),
    beginFirstNotice: () => invoke("begin_first_notice"),
    confirmFirstNotice: () => invoke("confirm_first_notice"),
    dismissStarReminders: () => invoke("dismiss_star_reminders"),
    openGitHubRepository: () => invoke("open_github_repository"),
    openMdl3Folder: () => invoke("open_mdl3_folder"),

    openOcrHelp: (language) => invoke("open_ocr_help", { language }),
    closeOcrHelpWindow: () => invoke("close_ocr_help_window"),
    getOcrHelpLanguage: () => invoke("get_ocr_help_language"),
    onOcrHelpLang: (callback) => subscribe("ocr-help-lang", callback),

    getAppVersion: () => invoke("get_app_version"),
    checkForUpdates: () => invoke("check_for_updates"),
    pendingReleaseNotes: () => invoke("pending_release_notes"),
    acknowledgeReleaseNotes: () => invoke("acknowledge_release_notes"),
    loadCachedStratagemCatalog: () => invoke("load_cached_stratagem_catalog"),
    checkStratagemCatalogUpdates: () => invoke("check_stratagem_catalog_updates"),
    onUpdateProgress: (callback) => subscribe("update-progress", callback),
    installReadyUpdate: () => invoke("install_ready_update"),

    getOcrDisplays: () => invoke("get_ocr_displays"),
    startOcrRegionSelect: (displayId) => invoke("start_ocr_region_select", { displayId: displayId == null ? null : Number(displayId) }),
    sendOcrRegionSelected: (region) => invoke("ocr_region_selected", { region }),
    cancelOcrRegionSelect: () => invoke("cancel_ocr_region_select"),
    recognizeOcrRegion: async (region) => {
      try {
        const result = await invoke("recognize_ocr_region", { region });
        return { ok: true, ...result };
      } catch (error) {
        return { ok: false, text: "", confidence: 0, error: String(error) };
      }
    },
    onOcrRegionSelected: (callback) => subscribe("ocr-region-selected", callback)
  });
})();
