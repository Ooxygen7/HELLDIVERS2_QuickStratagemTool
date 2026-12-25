import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { parse } from "parse5";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readUiFile(filename) {
  return fs.readFileSync(path.join(root, "ui", filename), "utf8");
}

function checkInlineScripts(filename) {
  const html = readUiFile(filename);
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0, `${filename} should contain an inline script`);
  scripts.forEach((match, index) => {
    new vm.Script(match[1], { filename: `${filename}:inline-${index + 1}` });
  });
}

checkInlineScripts("index.html");
checkInlineScripts("overlay.html");
checkInlineScripts("toast.html");
checkInlineScripts("ocr-help.html");
checkInlineScripts("ocr-select.html");

const indexSource = readUiFile("index.html");
const shellTree = parse(indexSource);
function nodesUnder(node) {
  return [node, ...(node.childNodes || []).flatMap(nodesUnder)];
}
const shellNodes = nodesUnder(shellTree);
const layoutStart = indexSource.indexOf("function loadoutRowGap(");
const layoutEnd = indexSource.indexOf("function observeLoadoutRows(", layoutStart);
const rowGap = vm.runInNewContext(indexSource.slice(layoutStart, layoutEnd) + "\nloadoutRowGap");
for (const [height, rowHeight, count] of [[572, 61, 14], [319, 61, 8], [415, 89.5, 8], [125, 100, 3]]) {
  const step = rowHeight + rowGap(height, rowHeight, count);
  assert.ok(Math.abs(Math.floor(height / rowHeight) * step - height) < 0.001);
}
assert.equal(rowGap(450, 60, 5), 0, "short loadouts retain their natural spacing");
assert.equal(rowGap(120, 145, 4), 0, "a row taller than the viewport can still be scrolled");
const withId = (id, nodes = shellNodes) => nodes.find(node => node.attrs?.some(attr => attr.name === "id" && attr.value === id));
const titlebarButtons = nodesUnder(withId("titlebar")).filter(node => node.tagName === "button");
assert.deepEqual(titlebarButtons.map(node => node.attrs.find(attr => attr.name === "id").value), ["window-update", "window-tray", "window-minimize", "window-close"]);
const settingsControls = nodesUnder(withId("settings-modal")).filter(node => node.tagName === "button");
assert.equal(settingsControls[1], withId("btn-settings-sponsor")); // The header's Save button precedes the scrollable settings.
assert.equal(settingsControls[2], withId("btn-settings-github"));
assert.equal(settingsControls[3], withId("language-zh"));
const sponsor = nodesUnder(withId("sponsor-modal"));
assert.equal(sponsor.filter(n => n.tagName === "button").length, 1);
assert.ok(withId("sponsor-code", sponsor) && withId("btn-sponsor-close", sponsor));
assert.ok(!sponsor.some(node => node.tagName === "a" || (node.nodeName === "#text" && node.value.trim())));
for (const language of ["zh", "en"]) assert.ok(withId("language-" + language, settingsControls));
assert.ok(withId("btn-mdl3-folder", settingsControls));
for (const id of ["nav-loadout", "btn-top-lib"]) {
  assert.ok(!withId(id).attrs.some(attr => attr.name === "data-icon"));
}
const tauriRoot = path.join(root, "src-tauri");
const bundle = JSON.parse(fs.readFileSync(path.join(tauriRoot, "tauri.conf.json"), "utf8")).bundle;
const hudDir = path.join(root, "mods", "HD2TriggerHUD");
const hudVersion = fs.readFileSync(path.join(hudDir, "mod.lua"), "utf8").match(/local mod = \{.*?version = "(\d+\.\d+\.\d+)"/)[1];
const hudSource = "../mods/HD2TriggerHUD/HD2TriggerHUD-" + hudVersion + ".zip";
assert.equal(bundle.resources[hudSource], "MDL3/HD2TriggerHUD.zip", "installer must include the matching HUD");
assert.equal(fs.readFileSync(path.resolve(tauriRoot, hudSource)).readUInt32LE(), 0x04034b50);
const overlaySource = readUiFile("overlay.html");
const ocrHelpSource = readUiFile("ocr-help.html");
const mainSource = fs.readFileSync(path.join(root, "src-tauri", "src", "main.rs"), "utf8");
assert.ok(mainSource.includes('include_bytes!("../' + hudSource + '")'), "recovery copy matches the installer HUD");
const hooksSource = fs.readFileSync(path.join(root, "src-tauri", "src", "hooks.rs"), "utf8");
const inputSource = fs.readFileSync(path.join(root, "src-tauri", "src", "input.rs"), "utf8");
const windowsSource = fs.readFileSync(path.join(root, "src-tauri", "src", "windows.rs"), "utf8");
const updatesSource = fs.readFileSync(path.join(root, "src-tauri", "src", "updates.rs"), "utf8");
const networkSource = fs.readFileSync(path.join(root, "src-tauri", "src", "network.rs"), "utf8");
const catalogSource = fs.readFileSync(path.join(root, "src-tauri", "src", "catalog.rs"), "utf8");

assert.match(indexSource, /<div id="titlebar" data-tauri-drag-region="deep">/);
assert.match(indexSource, /<div class="titlebar-controls" data-tauri-drag-region="false">/);
assert.match(overlaySource, /<div id="drag-bar" data-tauri-drag-region="deep"/);
assert.match(overlaySource, /<button class="lock-btn" data-tauri-drag-region="false"/);
assert.match(ocrHelpSource, /<div id="titlebar" data-tauri-drag-region="deep"/);
assert.match(ocrHelpSource, /<button id="close-btn" data-tauri-drag-region="false"/);

assert.match(
  indexSource,
  /<html lang="zh-CN" data-ui-ready="false" aria-busy="true">/,
  "the unlocalized startup shell must be hidden before the first paint",
);
assert.match(
  indexSource,
  /html\[data-ui-ready="false"\] body > \*\s*{\s*visibility:\s*hidden;/,
  "startup content must remain hidden while settings are loading",
);
assert.match(indexSource, /function finishUiStartup\(\)[\s\S]*dataset\.uiReady = 'true'/);
const initDataStart = indexSource.indexOf("async function initData()");
const initDataEnd = indexSource.indexOf("window.handleToggleOverlay", initDataStart);
assert.notEqual(initDataStart, -1, "could not find main UI initialization");
assert.notEqual(initDataEnd, -1, "could not find main UI initialization end marker");
const initDataSource = indexSource.slice(initDataStart, initDataEnd);
const firstI18nUpdate = initDataSource.indexOf("updateI18n();");
const slowStartupIo = initDataSource.indexOf("await Promise.all([");
assert.ok(
  firstI18nUpdate > -1 && firstI18nUpdate < slowStartupIo,
  "the saved language must be applied before slower startup I/O",
);
assert.match(
  initDataSource,
  /updateI18n\(\);\s*renderMainList\(\{ syncOverlay: true \}\);\s*finishUiStartup\(\);/,
  "the UI may only be revealed after localization and the initial list render",
);
assert.match(
  indexSource,
  /initData\(\)\.catch\([\s\S]*?\)\.finally\(finishUiStartup\);/,
  "startup failures must not leave the window permanently hidden",
);

const tauriConfig = JSON.parse(
  fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"),
);
const installerHooks = tauriConfig.bundle?.windows?.nsis?.installerHooks;
assert.equal(installerHooks, "windows/installer-hooks.nsh");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const packageLock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
assert.equal(tauriConfig.version, packageJson.version, "the bundled version must match the application version");
assert.equal(packageLock.version, packageJson.version);
assert.equal(packageLock.packages[""].version, packageJson.version);
const installerHookSource = fs.readFileSync(path.join(root, "src-tauri", installerHooks), "utf8");
const installerTemplate = fs.readFileSync(path.join(root, "src-tauri", tauriConfig.bundle.windows.nsis.template), "utf8");
assert.match(tauriConfig.build.beforeBundleCommand, /build-custom-setup\.mjs prepare$/);
assert.match(installerHookSource, /^!finalize .*build-custom-setup\.mjs" wrap /m, "publish the custom setup as the bundle entry point");
assert.match(installerTemplate, /^SilentInstall silent$/m);
assert.match(installerTemplate, /^SilentUnInstall silent$/m);
for (const key of ["UninstallString", "QuietUninstallString"]) {
  const registration = installerTemplate.split(/\r?\n/).find(line => line.includes('"' + key + '"') && line.includes("WriteRegStr"));
  assert.ok(registration?.includes("$INSTDIR\\uninstall.exe"), key + " must use the custom uninstaller");
}
assert.match(installerHookSource, /CheckIfAppIsRunning "HD2 Macro Terminal\.exe"/);
assert.match(installerHookSource, /CheckIfAppIsRunning "HD2-Trigger\.exe"/);
assert.doesNotMatch(installerHookSource, /CheckIfAppIsRunning "electron\.exe"/i);

for (const command of [
  "toggle_overlay",
  "show_toast",
  "open_ocr_help",
  "close_ocr_help_window",
  "start_ocr_region_select",
  "ocr_region_selected",
  "cancel_ocr_region_select",
]) {
  assert.match(
    mainSource,
    new RegExp(`async\\s+fn\\s+${command}\\s*\\(`),
    `${command} must stay async because it can create a WebView window on Windows`,
  );
}

const workstationCss = readUiFile("workstation.css");
assert.match(workstationCss, /\.lib-card\.selected \.lib-check,\.lib-favorite-star\s*\{[^}]*place-items:center/, "both yellow library markers share one centered icon box");
const astryxThemeCss = fs.readFileSync(path.join(root, "scripts", "astryx", "theme.css"), "utf8");
assert.match(workstationCss, /\.drag-handle\s*\{[^}]*align-self:\s*stretch[^}]*height:\s*auto\b/, "drag grips must fill the row instead of keeping the template button height");
assert.match(astryxThemeCss, /\[data-control=Slider\]\s*\{[^}]*display:\s*grid[^}]*align-items:\s*center\b/, "center the visible slider in its taller control host");
assert.match(workstationCss, /\.modal-overlay\s*\{[^}]*display:\s*none\b/);
assert.match(workstationCss, /\.modal-overlay\.active\s*\{[^}]*display:\s*flex\b/);
assert.match(workstationCss, /#global-status\s*\{[^}]*display:\s*none\b/);
assert.match(workstationCss, /#global-status\.show\s*\{[^}]*display:\s*block\b/);
assert.match(
  mainSource,
  /if windows::overlay_is_visible\(&app\)\?\s*{[\s\S]{0,300}persist_current_overlay_position\(&app\)\?;[\s\S]{0,200}destroy_window\(&app, "overlay"\)\?;/,
  "overlay position must be persisted before its idle WebView is destroyed",
);
assert.match(
  windowsSource,
  /pub fn hide_toast[\s\S]{0,500}window\.destroy\(\)/,
  "expired toast WebViews must release their renderer instead of remaining hidden",
);

const helperStart = indexSource.indexOf("const CANONICAL_GLOBAL_KEYS");
const helperEnd = indexSource.indexOf("function normalizeOverlayPosition", helperStart);
assert.notEqual(helperStart, -1, "could not find UI safety helpers");
assert.notEqual(helperEnd, -1, "could not find UI safety helper end marker");

const context = vm.createContext({});
vm.runInContext(
  `
    const MAX_SLOT_COUNT = 14;
    const EMPTY_IMAGE_SOURCE = "empty-image";
    ${indexSource.slice(helperStart, helperEnd)}
    globalThis.helpers = {
      canonicalGlobalKeyName,
      heldPadConflict,
      isGamepadKey,
      normalizePauseHotkey,
      normalizeHotkeyChord,
      normalizeGlobalInputEvent,
      domBindingInputFromCode,
      bindingChordFromInput,
      escapeHtml,
      safeImageSource,
    };
  `,
  context,
  { filename: "index.html:safety-helpers" },
);

const {
  canonicalGlobalKeyName,
  normalizeHotkeyChord,
  normalizeGlobalInputEvent,
  domBindingInputFromCode,
  bindingChordFromInput,
  escapeHtml,
  safeImageSource,
} = context.helpers;
assert.equal(canonicalGlobalKeyName("W"), "KeyW");
assert.equal(canonicalGlobalKeyName("Up"), "ArrowUp");
assert.equal(canonicalGlobalKeyName("F24"), "F24");
assert.equal(canonicalGlobalKeyName("NotAKey"), null);
for (const suffix of ["A", "B", "X", "Y", "Up", "Down", "Left", "Right", "LS", "RS", "LB", "RB", "LT", "RT", "Start", "Back"]) {
  const name = "Pad" + suffix;
  assert.equal(canonicalGlobalKeyName(name), name);
  assert.equal(context.helpers.normalizePauseHotkey(name), name);
}
assert.equal(normalizeHotkeyChord("PadLT+PadA"), "PadLT+PadA");
assert.equal(normalizeHotkeyChord("PadB+PadB"), null);
assert.equal(normalizeHotkeyChord("PadGuide"), null);
const conflictingPad = {menuMode:"hold", menuKey:"PadLB", upKey:"PadLB"};
assert.equal(context.helpers.heldPadConflict(conflictingPad), true);
assert.equal(context.helpers.heldPadConflict({...conflictingPad, menuMode:"toggle"}), false);
assert.equal(context.helpers.heldPadConflict({...conflictingPad, directionOnly:true}), false);
assert.equal(context.helpers.isGamepadKey({}), false);
assert.deepEqual(Array.from(bindingChordFromInput({key:"PadX", pressedInputs:["PadX", "PadLB", "ShiftLeft"]})), ["ShiftLeft", "PadLB", "PadX"]);
for (const key of [null, "a", "KeyZ", "1", "Digit0", "Numpad9", "ControlLeft+KeyQ"])
  assert.equal(context.helpers.normalizePauseHotkey(key), "");
for (const key of ["Enter", "Pause", "F12", "NumpadAdd", "MouseSide1"])
  assert.equal(context.helpers.normalizePauseHotkey(key), key);
assert.equal(normalizeHotkeyChord("F8"), "F8", "legacy single-key bindings must remain valid");
assert.equal(normalizeHotkeyChord("ControlLeft+1"), "ControlLeft+Digit1");
assert.equal(normalizeHotkeyChord("ControlLeft+ControlLeft"), null);
assert.equal(normalizeHotkeyChord("WheelUp+Digit1"), null, "a wheel edge cannot be held as a modifier");
assert.equal(
  normalizeHotkeyChord("ControlLeft+ShiftLeft+AltLeft+MetaLeft+KeyW+KeyA+KeyS+KeyD+Digit1"),
  null,
  "oversized chords must be rejected",
);
const extraHeldInput = normalizeGlobalInputEvent({
  key: "Digit1",
  pressedInputs: ["ShiftLeft", "KeyW", "ControlLeft", "Digit1"],
});
assert.deepEqual(
  JSON.parse(JSON.stringify(bindingChordFromInput(extraHeldInput))),
  ["ControlLeft", "ShiftLeft", "KeyW", "Digit1"],
  "binding should keep the newest input as the trigger and order held requirements consistently",
);
const domPressedKeys = new Set();
assert.deepEqual(
  JSON.parse(JSON.stringify(domBindingInputFromCode("ControlLeft", domPressedKeys))),
  { key: "ControlLeft", pressedInputs: ["ControlLeft"] },
);
const domChordInput = domBindingInputFromCode("KeyW", domPressedKeys);
assert.deepEqual(
  JSON.parse(JSON.stringify(bindingChordFromInput(domChordInput))),
  ["ControlLeft", "KeyW"],
  "focused-window keyboard capture must preserve held keys for chord binding",
);
assert.equal(domBindingInputFromCode("NotAKey", domPressedKeys), null);
{
  const capture = vm.createContext({
    ...context.helpers, bindingFilterTransition: false, bindingTarget: null,
    renderMainList() {}, settleBindingTransition: action => action(),
    saveInput(key) { capture.saved = key; capture.bindingTarget = null; },
    cancelBinding() { capture.bindingTarget = null; },
  });
  vm.runInContext(indexSource.slice(indexSource.indexOf("function captureBindingInput("),
    indexSource.indexOf("window.addEventListener('blur'", indexSource.indexOf("function captureBindingInput(")))
    + indexSource.slice(indexSource.indexOf("function formatSingleDisplayKey("), indexSource.indexOf("function currentTriggerLoadout(")), capture);
  function record(target, ...inputs) {
    capture.saved = null;
    capture.bindingTarget = target;
    for (const input of inputs) capture.captureBindingInput(input);
    return capture.saved;
  }
  const macro = (...keys) => record({type:"macro", chordKeys:[]}, ...keys);
  for (const enter of ["Enter", "NumpadEnter"]) {
    assert.equal(macro("Digit4", enter), "Digit4");
    assert.equal(macro({key:"KeyK",pressedInputs:["ControlLeft","KeyK"]}, enter), "ControlLeft+KeyK");
    assert.equal(macro("MouseSide1", enter), "MouseSide1");
    assert.equal(macro("WheelDown", enter), "WheelDown");
    assert.equal(macro("NumpadEnter", enter), "NumpadEnter");
    assert.equal(record({type:"setting",key:"pauseHotkey"}, enter), enter);
  }
  assert.equal(macro("Enter"), null);
  assert.equal(macro("F6","Escape"), null);
  assert.equal(capture.formatDisplayKey("NumpadEnter"), "Num↵");
}
assert.equal(escapeHtml('<img src=x onerror="boom">'), "&lt;img src=x onerror=&quot;boom&quot;&gt;");
assert.equal(safeImageSource("Machine_Gun_Stratagem_Icon.svg"), "Machine_Gun_Stratagem_Icon.svg");
assert.equal(safeImageSource("javascript:alert(1)"), "empty-image");
assert.equal(safeImageSource("https://tracker.invalid/icon.svg"), "empty-image");

const databaseStart = indexSource.indexOf("const defaultStratagemDB = [");
const databaseEnd = indexSource.indexOf("let stratagemDB", databaseStart);
assert.notEqual(databaseStart, -1, "could not find the default stratagem database");
assert.notEqual(databaseEnd, -1, "could not find the default stratagem database end marker");
const bundledIcons = [...indexSource.slice(databaseStart, databaseEnd).matchAll(/\bicon:\s*'([^']+)'/g)].map(
  (match) => match[1],
);
assert.ok(bundledIcons.length >= 100, "expected the bundled stratagem icon catalog");
for (const icon of new Set(bundledIcons)) {
  assert.equal(safeImageSource(icon), icon, `bundled icon should be accepted: ${icon}`);
  assert.ok(fs.existsSync(path.join(root, "ui", icon)), `bundled icon is missing: ${icon}`);
}

const databaseContext = vm.createContext({});
vm.runInContext(
  `${indexSource.slice(databaseStart, databaseEnd)}\nglobalThis.database = defaultStratagemDB;`,
  databaseContext,
  { filename: "index.html:stratagem-database" },
);
{
  const rebuild = indexSource.slice(indexSource.indexOf("function rebuildStratagemDatabase()"),
    indexSource.indexOf("async function applyRemoteCatalog("));
  const fromCache = (remoteCatalogVersion, items) => vm.runInNewContext(
    rebuild + "\nrebuildStratagemDatabase(); stratagemDB;",
    { defaultStratagemDB:databaseContext.database, remoteCatalogVersion, remoteCatalogItems:items,
      customStratagems:[], ensureOcrFields() {}, invalidateOcrCache() {} });
  const older = [{id:"eagle_gas"}];
  assert.deepEqual(Array.from(fromCache(14, older), s => s.id),
    ["eagle_gas", "buzzard_napalm", "buzzard_mini_nuke"]);
  assert.equal(fromCache(15, older).length, 1, "do not reintroduce removed catalog entries");
  const disabled = {id:"buzzard_napalm", enabled:false};
  assert.equal(fromCache(14, [...older, disabled]).length, 3);
  assert.equal(fromCache(15, [...older, disabled])[1].enabled, false);
}
const meltagun = JSON.parse(
  vm.runInContext(
    "JSON.stringify(database.find((stratagem) => stratagem.id === 'wpn_meltagun'))",
    databaseContext,
  ),
);
assert.deepEqual(meltagun, {
  id: "wpn_meltagun",
  grp: "support",
  name: { zh: "40-K热熔枪", en: "40-KMeltagun" },
  aliases: ["热熔枪"],
  ocr: ["热熔枪"],
  seq: ["S", "A", "W", "A", "A", "S"],
  icon: "40-K_Meltagun_Stratagem_Icon.svg",
});

const meltagunIconSource = readUiFile("40-K_Meltagun_Stratagem_Icon.svg");
assert.match(meltagunIconSource, /viewBox="0 0 256 256"/);
assert.match(meltagunIconSource, /fill="#011419" fill-opacity="\.75"/);
assert.match(meltagunIconSource, /fill="#53bcda"/);
assert.match(meltagunIconSource, /fill="#ffffee"/);
assert.match(meltagunIconSource, /fill="#5abeda"/);
assert.doesNotMatch(meltagunIconSource, /<image\b/i, "the bundled Meltagun icon must remain vector-only");

const saveActorStart = indexSource.indexOf("const pendingDataSaves = new Map();");
const saveActorEnd = indexSource.indexOf("async function initData", saveActorStart);
assert.notEqual(saveActorStart, -1, "could not find the durable save actor");
assert.notEqual(saveActorEnd, -1, "could not find the durable save actor end marker");
const durableWrites = [];
const fallbackWrites = new Map();
const saveContext = vm.createContext({
  console: { ...console, error() {} },
  setTimeout,
  structuredClone,
  localStorage: {
    getItem(key) {
      return fallbackWrites.get(key) ?? null;
    },
    setItem(key, value) {
      fallbackWrites.set(key, value);
    },
    removeItem(key) {
      fallbackWrites.delete(key);
    },
  },
  window: {
    electronAPI: {
      async saveData(filename, data) {
        durableWrites.push({ filename, data: structuredClone(data) });
      },
    },
  },
});
vm.runInContext(
  `
    ${indexSource.slice(saveActorStart, saveActorEnd)}
    globalThis.saveActor = {
      saveDataToLocal,
      loadWithMigration,
      nativeSaveFallbackKey,
      pendingDataSaves
    };
  `,
  saveContext,
  { filename: "index.html:save-actor" },
);
const firstRevision = { revision: 1, nested: { value: "first" } };
saveContext.saveActor.saveDataToLocal("settings.json", firstRevision, "settings-fallback");
firstRevision.nested.value = "mutated-after-queue";
saveContext.saveActor.saveDataToLocal("settings.json", { revision: 2 }, "settings-fallback");
const latestSave = saveContext.saveActor.saveDataToLocal(
  "settings.json",
  { revision: 3 },
  "settings-fallback",
);
await saveContext.window.flushPendingDataSaves();
await latestSave;
assert.deepEqual(
  JSON.parse(JSON.stringify(durableWrites)),
  [
    { filename: "settings.json", data: { revision: 1, nested: { value: "first" } } },
    { filename: "settings.json", data: { revision: 3 } },
  ],
  "the save actor should serialize writes and coalesce only superseded queued revisions",
);
assert.equal(saveContext.saveActor.pendingDataSaves.size, 0, "the save actor should fully drain");
assert.equal(fallbackWrites.size, 0, "successful native saves should not use localStorage fallback");

saveContext.window.electronAPI.saveData = async () => {
  throw new Error("simulated native write failure");
};
await saveContext.saveActor.saveDataToLocal(
  "settings.json",
  { revision: 4 },
  "settings-fallback",
);
await saveContext.window.flushPendingDataSaves();
const nativeFallbackKey = saveContext.saveActor.nativeSaveFallbackKey("settings.json");
assert.deepEqual(JSON.parse(fallbackWrites.get(nativeFallbackKey)), { revision: 4 });

saveContext.window.electronAPI.loadData = async () => ({ revision: 3 });
saveContext.window.electronAPI.saveData = async (filename, data) => {
  durableWrites.push({ filename, data: structuredClone(data) });
};
const recoveredRevision = await saveContext.saveActor.loadWithMigration(
  "settings.json",
  "settings-fallback",
);
assert.equal(recoveredRevision.revision, 4, "a newer failed native save must override the old file");
await saveContext.window.flushPendingDataSaves();
assert.equal(fallbackWrites.has(nativeFallbackKey), false, "recovered native saves should clear fallback");

saveContext.window.electronAPI.saveData = async () => {
  throw new Error("simulated persistent native failure");
};
saveContext.localStorage.setItem = () => {
  throw new Error("simulated localStorage failure");
};
await saveContext.saveActor.saveDataToLocal(
  "loadout.json",
  { revision: 5 },
  "loadout-fallback",
);
await assert.rejects(
  saveContext.window.flushPendingDataSaves(),
  /Failed to save loadout\.json to native storage or local fallback/,
  "shutdown flush must surface a double persistence failure",
);

assert.match(
  indexSource,
  /if \(displayResult\.ok && gameSettings\.ocrDisplayId != null/,
  "display enumeration failures must not erase a saved OCR region",
);
const bridgeSource = readUiFile("bridge.js");
assert.doesNotMatch(indexSource, /diagnostics-modal|openDiagnostics|recordBindingDiagnostic/);
assert.doesNotMatch(mainSource, /collect_diagnostics_report|export_diagnostics_report|record_runtime_failure/);
assert.doesNotMatch(bridgeSource, /collectDiagnosticsReport|recordRuntimeFailure|openSponsor/);

assert.match(bridgeSource, /subscribe\("quit-requested", callback\)/);
assert.match(indexSource, /window\.electronAPI\.onQuitRequested/);
assert.match(bridgeSource, /setGlobalInputFilter:\s*\(config, captureAll\).*set_global_input_filter/);
assert.match(bridgeSource, /getInputDiagnostics:.*get_input_diagnostics/);
assert.match(bridgeSource, /onNativeShortcut:.*native-shortcut/);
assert.match(bridgeSource, /onNativeMacroStarted:.*native-macro-started/);
assert.match(bridgeSource, /onNativeMacroFinished:.*native-macro-finished/);
assert.match(bridgeSource, /checkForUpdates:.*check_for_updates/);
assert.match(bridgeSource, /installReadyUpdate:.*install_ready_update/);
assert.match(indexSource, /pendingGlobalInputFilter/);
assert.match(indexSource, /config:\s*buildNativeShortcutConfig\(slots\)/);
assert.match(indexSource, /payload:\s*buildMacroPayload\(item\)/);
assert.doesNotMatch(indexSource, /function\s+triggerMacro\s*\(/, "JavaScript must not match runtime macro shortcuts");
assert.match(hooksSource, /impl\s+ShortcutState[\s\S]*fn\s+route\s*\(/);
assert.match(hooksSource, /input::prepare_macro\(&binding\.payload\)/);
assert.match(inputSource, /struct\s+PreparedMacro/);
assert.match(inputSource, /dwExtraInfo:\s*SYNTHETIC_INPUT_MARKER/g);
assert.match(hooksSource, /extra_info\s*==\s*input::SYNTHETIC_INPUT_MARKER/);
assert.match(indexSource, /addEventListener\('keydown',\s*handleKeyInput\)/);
assert.match(indexSource, /addEventListener\('keyup',\s*handleKeyUp\)/);
assert.match(
  indexSource,
  /function\s+handleKeyInput\(e\)[\s\S]{0,500}domBindingInputFromCode\(e\.code,[\s\S]{0,300}captureBindingInput\(input\)/,
  "focused keyboard events must reach the binding state machine",
);
assert.match(mainSource, /fn\s+get_input_diagnostics\s*\(/);
assert.match(indexSource, /if \(isOverlayVisible\) \{[\s\S]*gameSettings\.ovExec/);
assert.match(indexSource, /directionOnly:\s*false/, "direction-only mode must be opt-in");
assert.match(indexSource, /directionOnly:\s*!!gameSettings\.directionOnly/);
assert.match(indexSource, /id="direction-only-off"[^>]*onclick="setDirectionOnly\(false\)"/);
assert.match(indexSource, /autoOpenOverlay:\s*false/, "startup overlay must be opt-in");
assert.match(indexSource, /autoLockOverlay:\s*false/, "overlay auto-lock must be opt-in");
assert.match(
  indexSource,
  /id="auto-open-overlay-off"[^>]*onclick="setAutoOpenOverlay\(false\)"[^>]*>关闭</,
  "the startup overlay setting must render off by default",
);
assert.match(
  indexSource,
  /id="auto-lock-overlay-off"[^>]*onclick="setAutoLockOverlay\(false\)"[^>]*>关闭</,
  "the overlay auto-lock setting must render off by default",
);
assert.match(
  indexSource,
  /if \(gameSettings\.autoOpenOverlay === true\) \{\s*await window\.handleToggleOverlay\(\);/,
  "startup must show the overlay only after an explicit opt-in",
);
assert.match(
  indexSource,
  /if \(gameSettings\.autoLockOverlay === true\) \{[\s\S]{0,300}await window\.electronAPI\.lockOverlay\(\);/,
  "every overlay show must honor the explicit auto-lock setting",
);
assert.match(hooksSource, /pressed_inputs:\s*Vec</, "native events must include the held-input snapshot");
assert.match(indexSource, /void prepareStartupStarReminder\(\)/, "startup notifications must not block UI readiness");
assert.match(updatesSource, /update\.unsnow\.online/);
assert.match(updatesSource, /api\.github\.com/);
assert.match(networkSource, /WinHttpSetTimeouts/);
assert.match(updatesSource, /latest_version <= current_version/);
assert.match(indexSource, /id="txt-catalog-update-title">战备数据库已更新</);
assert.match(indexSource, /Promise\.allSettled\(\[[\s\S]{0,250}checkForStratagemCatalogUpdate\(\)/);
assert.match(indexSource, /strat\.enabled !== false/);
assert.match(catalogSource, /Catalog signature verification failed/);
assert.match(catalogSource, /BUNDLED_CATALOG_VERSION:\s*u64\s*=\s*1/);

const overlayToggleStart = indexSource.indexOf("window.handleToggleOverlay = async");
const overlayToggleEnd = indexSource.indexOf("window.unlockOverlaySafely", overlayToggleStart);
assert.notEqual(overlayToggleStart, -1, "could not find overlay toggle handler");
assert.notEqual(overlayToggleEnd, -1, "could not find overlay toggle handler end marker");
const overlayCalls = [];
const overlayToasts = [];
const overlayContext = vm.createContext({
  console: { ...console, error() {} },
  window: {
    electronAPI: {
      async toggleOverlay() { overlayCalls.push("toggle"); return true; },
      async resizeOverlay() { overlayCalls.push("resize"); },
      async updateOverlaySettings() { overlayCalls.push("settings"); },
      async updateOverlay() { overlayCalls.push("data"); },
      async updateSelection() { overlayCalls.push("selection"); },
      async lockOverlay() { overlayCalls.push("lock"); },
    },
  },
});
vm.runInContext(
  `
    let isOverlayVisible = false;
    let overlaySelectedIndex = 0;
    const activeLoadout = [];
    function currentTriggerLoadout() { return activeLoadout; }
    const gameSettings = {
      ovWidth: 300,
      ovHeight: 550,
      ovOpacity: 100,
      ovStyle: "text",
      autoLockOverlay: false
    };
    const currentLang = "en";
    const i18n = { en: { msgOverlayFailed: "Overlay operation failed: {error}" } };
    async function syncGlobalInputFilter() { globalThis.overlayCalls.push("filter"); }
    function showToast(message, isError) { globalThis.overlayToasts.push({ message, isError }); }
    ${indexSource.slice(overlayToggleStart, overlayToggleEnd)}
    globalThis.overlayHarness = {
      toggle: window.handleToggleOverlay,
      settings: gameSettings,
      visible: () => isOverlayVisible
    };
  `,
  Object.assign(overlayContext, { overlayCalls, overlayToasts }),
  { filename: "index.html:overlay-toggle" },
);
await overlayContext.overlayHarness.toggle();
assert.deepEqual(overlayCalls, ["toggle", "filter", "resize", "settings", "data", "selection"]);
overlayCalls.length = 0;
overlayContext.overlayHarness.settings.autoLockOverlay = true;
await overlayContext.overlayHarness.toggle();
assert.deepEqual(overlayCalls, ["toggle", "filter", "resize", "settings", "data", "selection", "lock"]);
overlayCalls.length = 0;
overlayContext.window.electronAPI.lockOverlay = async () => { throw new Error("simulated lock failure"); };
await overlayContext.overlayHarness.toggle();
assert.equal(overlayContext.overlayHarness.visible(), true, "a lock failure must not mark a visible overlay as hidden");
assert.equal(overlayToasts.at(-1).isError, true, "an auto-lock failure must be visible to the user");

const button = {dataset:{},setAttribute(name,value){this[name]=value;}}, circle={style:{}};
let listener, finishDownload, installed=0, flushed=false;
const updaterWindow={electronAPI:{
    onUpdateProgress:async cb=>{listener=cb;return ()=>{};},
    checkForUpdates:()=>new Promise(resolve=>{finishDownload=resolve;}),
    installReadyUpdate:async()=>{assert.ok(flushed);installed++;}
},flushPendingDataSaves:async()=>{flushed=true;}};
vm.runInNewContext(readUiFile("app-update.js"),{window:updaterWindow,document:{
    documentElement:{lang:"en"},getElementById:id=>id==="window-update"?button:circle
}});
const checking=updaterWindow.hd2AppUpdate.check();
await new Promise(resolve=>setImmediate(resolve));
listener(37);
assert.equal(button.dataset.state,"downloading");
assert.equal(circle.style.strokeDashoffset,"63");
assert.equal(button.disabled,true);
await button.onclick();
assert.equal(installed,0);
finishDownload("2.2.0");
await checking;
assert.equal(button.dataset.state,"ready");
assert.equal(button.disabled,false);
await button.onclick();
assert.equal(installed,1);

// The notes dialog is gated by a successful automatic installation. Test the
// actual controller with deliberately untrusted Markdown and a delayed close.
for (const lang of ["zh-CN", "en"]) {
  const nodes = new Map();
  function element(tag) {
    return { tag, children: [], append(child) { this.children.push(child); },
      replaceChildren() { this.children = []; }, focus() {},
      showModal() { this.open = true; }, close() { this.open = false; this.onclose(); } };
  }
  function byId(id) {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  }
  const dialog = byId("release-notes-dialog");
  let pending = null, acknowledged = 0, finished = false, expand;
  const sizes = [];
  const context = {
    document: { documentElement: {lang}, getElementById: byId, querySelector: () => null, createElement: element },
    window: { hd2RuntimeMode: { setReleaseNotesVisible(visible) {
      sizes.push(visible);
      if (visible) return new Promise(resolve => { expand = resolve; });
    } }, electronAPI: {
      pendingReleaseNotes: async () => pending,
      acknowledgeReleaseNotes: async () => { assert.ok(dialog.open); acknowledged++; },
    } },
  };
  vm.runInNewContext(readUiFile("app-update.js"), context);
  const {showReleaseNotes} = context.window.hd2AppUpdate;
  await showReleaseNotes();
  assert.deepEqual(sizes, []);
  assert.equal(acknowledged, 0);
  assert.ok(!dialog.open);
  pending = {version:"2.3.4", body:"## Changes\r\n- First\n- <img src=x onerror=alert(1)>"};
  const showing = showReleaseNotes().then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sizes, [true]);
  assert.ok(!dialog.open, "do not open in the mini window while expansion is pending");
  assert.equal(acknowledged, 0);
  expand();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(dialog.open);
  assert.equal(acknowledged, 1);
  assert.equal(finished, false);
  assert.equal(byId("release-notes-title").textContent, lang === "en" ? "Updated to 2.3.4" : "已更新至 2.3.4");
  const [heading, list] = byId("release-notes-body").children;
  assert.equal(heading.textContent, "Changes");
  assert.equal(list.tag, "ul");
  assert.equal(list.children[1].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(list.children[1].innerHTML, undefined);
  byId("release-notes-close").onclick();
  await showing;
  assert.deepEqual(sizes, [true, false]);
  assert.equal(dialog.open, false);
  assert.equal(finished, true);
}

const bridgeCalls = [];
const browserEvents = new Map();
let releaseBlockedFlush;
const bridgeContext = vm.createContext({
  window: {
    addEventListener: (name, handler) => browserEvents.set(name, handler),
    __TAURI__: {
      core: {
        invoke(command) {
          bridgeCalls.push(command);
          return Promise.resolve();
        },
      },
      event: { listen: () => Promise.resolve(() => {}) },
    },
    flushPendingDataSaves: () => new Promise((resolve) => { releaseBlockedFlush = resolve; }),
  },
});
vm.runInContext(bridgeSource, bridgeContext, { filename: "bridge.js" });
const menuEvent = new Event("contextmenu", { cancelable: true });
browserEvents.get("contextmenu")(menuEvent);
assert.equal(menuEvent.defaultPrevented, true);
assert.equal(menuEvent.cancelBubble, false, "application right-click actions must still receive the event");
for (const page of fs.readdirSync(path.join(root, "ui")).filter(name => name.endsWith(".html"))) {
  assert.match(readUiFile(page), /<script src="\.\/bridge\.js"><\/script>/, page);
}
const blockedClose = bridgeContext.window.electronAPI.close();
await new Promise((resolve) => setImmediate(resolve));
assert.deepEqual(bridgeCalls, ["begin_exit"], "native exit watchdog must start before save flushing");
releaseBlockedFlush();
await blockedClose;
assert.deepEqual(bridgeCalls, ["begin_exit", "window_close"]);
await bridgeContext.window.electronAPI.checkForUpdates();
await bridgeContext.window.electronAPI.installReadyUpdate();
assert.deepEqual(bridgeCalls.slice(-2), ["check_for_updates", "install_ready_update"]);
await bridgeContext.window.electronAPI.pendingReleaseNotes();
await bridgeContext.window.electronAPI.acknowledgeReleaseNotes();
assert.deepEqual(bridgeCalls.slice(-2), ["pending_release_notes", "acknowledge_release_notes"]);
await bridgeContext.window.electronAPI.takeStartupStarReminder();
await bridgeContext.window.electronAPI.dismissStarReminders();
await bridgeContext.window.electronAPI.openGitHubRepository();
assert.deepEqual(bridgeCalls.slice(-3), ["take_startup_star_reminder", "dismiss_star_reminders", "open_github_repository"]);
await bridgeContext.window.electronAPI.openMdl3Folder();
assert.equal(bridgeCalls.at(-1), "open_mdl3_folder");

const rejectedBridgeCalls = [];
const rejectedBridgeContext = vm.createContext({
  window: {
    addEventListener() {},
    __TAURI__: {
      core: {
        invoke(command, argumentsObject) {
          rejectedBridgeCalls.push({ command, argumentsObject });
          return command === "toggle_overlay"
            ? Promise.reject(new Error("private raw failure text"))
            : Promise.resolve();
        },
      },
      event: { listen: () => Promise.resolve(() => {}) },
    },
  },
});
vm.runInContext(bridgeSource, rejectedBridgeContext, { filename: "bridge.js:failure-tracking" });
await assert.rejects(rejectedBridgeContext.window.electronAPI.toggleOverlay(), /private raw failure text/);
assert.deepEqual(
  JSON.parse(JSON.stringify(rejectedBridgeCalls)),
  [
    { command: "toggle_overlay" },
  ],
  "rejected native operations must preserve the original error without diagnostics IPC",
);

await import("./support-regression.mjs");
await import("./library-favorites-regression.mjs");
await import("./mdl3-loadout-regression.mjs");
await import("./runtime-mode-regression.mjs");
await import("./elevation-reminder-regression.mjs");
console.log(`UI, native-window, and ${new Set(bundledIcons).size} icon regression tests passed.`);
