# MDL3 icon HUD validation - 2026-12-09

## Client 2.0.13 HUD ordering

Installed locally over 2.0.12. Existing HUD MOD 1.1.1 is compatible and was not redeployed.

MDL3 automatic loadouts exclude SOS Beacon, including engine-name fallback when the catalog is unavailable. Yellow mission-category entries are first; Resupply, Reinforce and Eagle Rearm follow in that order at the end of the yellow group. Other categories follow with their relative order preserved. A granted attack or support item is not treated as yellow just because it was granted. Sorting moves complete slots and retains their manual slot index, so execution, highlighting, binding edits and clear-binding actions still refer to the correct item. Saved manual/OCR loadouts are not sorted or overwritten.

Validation passed: `npm run check`, `npm test` (21 admin and 80 Rust tests; 7 environment-specific tests ignored), focused mission-order/shortcut/DOM regressions, `npm run build:bundle`, and extracted installer OCR runtime/model smoke test. The actual 2.0.12-to-2.0.13 upgrade returned exit code 0 and the installed executable matches the installer payload.

In the real installed Tauri/WebView2, a replay of the earlier nine-entry mission snapshot displayed eight entries and emitted HUD icons in this order: Upload Data, Resupply, Reinforce, Eagle Rearm, Orbital Gas, Eagle Gas, AMW-20 Apex, Anti-Tank Mines. The SOS entry was absent. Binding controls pointed to their original manual slot indexes. No synthetic input was sent; the fixture and display state were restored after validation. Evidence is in ignored `artifacts/mdl3/ordering-native-check.json`. Actual in-game rendering and a physical keyboard execution check were not repeated for this change; a separate clean Windows installation was not tested.

Installer SHA-256: `57798b5f87446c84ca9ff40539c930e6e715a4b050b8ed05324fb08834dc7b13`.

## HUD 1.1.1 selection frame and execution coverage

Client 2.0.12 and HUD MOD 1.1.1 are built and installed locally. The selected icon has a steady 3-unit white outline with two translucent outer glow layers. Execution adds a white coverage rectangle over the executing icon, starting full and draining from top to bottom with the execution timer. Completion or cancellation clears it immediately; the local countdown also clears a missing finish event. Both effects follow HUD opacity. Original texture pixels are unchanged.

HD2HUD3 transmits remaining and total execution milliseconds. Reading the same frame again does not reset the countdown. A new heartbeat carries the updated remaining time. HUD 1.1.1 accepts older HD2HUD2 clients for icons and selection, but timed coverage requires client 2.0.12+. The native input engine and shortcuts are unchanged.

Passed:

- `npm run check`: formatting and Clippy with warnings denied.
- `npm test`: UI/OCR regressions, 21 catalog/admin tests, 80 Rust tests; 7 environment-dependent tests ignored by the normal suite.
- Lua 5.1 and Lua 5.4, core and deployed adapter: full initial coverage, descending top edge, fixed bottom edge, no restart on repeated reads, heartbeat continuation, completion/cancellation, local timeout, next execution, malformed timing rejection, steady selection frame, viewport bounds, opacity and HD2HUD2 compatibility.
- `npm run build:mdl3` and `npm run build:bundle`: successful. All 106 GPU texture resources are byte-identical to HUD 1.1.0.
- Extracted NSIS payload OCR runtime/model smoke test passed. Actual upgrade from client 2.0.11 to 2.0.12 returned exit code 0; installed executable matches the extracted installer payload exactly.
- Real installed Tauri/WebView2: startup mode chooser works. In MDL3 mode, a display-only 3000 ms event produced remaining times 2999 ms then 1981 ms, followed by timeout `-1,0,0`; explicit cancellation also cleared index and timing. No synthetic input was sent. Evidence: ignored `artifacts/mdl3/native-progress-check.json`.
- Arsenal imported and deployed HUD 1.1.1. The deployed Lua in patch_123 matches the built addon exactly. All existing profile MOD order/enabled flags and saved MDL3 layout settings were preserved. MDL3 remains last. Pre-upgrade backups are in ignored `artifacts/installation-backup/before-progress-2.0.12/`.
- A local drawing preview was inspected using the actual Lua geometry at 50% HUD opacity. This is not an in-game screenshot.

Artifacts:

- HD2 Macro Terminal Rust_2.0.12_x64-setup.exe SHA-256: `56c9077232290097adb87183eb8b4d39382c65146678162c9744f90384b360ca`.
- HD2TriggerHUD-1.1.1.zip SHA-256: `28d027d9baeb42de5045910cc85c2214835072b4d6a427e45f1d54f7a8159077`.

Remaining verification: the game was closed for deployment and has not been relaunched for this update. Actual in-game appearance and progress timing need visual confirmation. A separate clean Windows installation was not tested; validation covers an actual upgrade and extracted package dependencies. These checks do not establish in-game input timing or visual correctness. No GitHub publication or release was performed for these local builds.

Hot-update limits were checked against installed dev.67 GUI documentation and client source: live loadout and layout changes are supported; the client checks the remote catalog at startup. The deployed addon contains Lua and texture resources in game archives, so replacing this package requires redeployment and a game restart. A newly discovered stratagem can execute if Data Hub supplies a complete code, but a texture absent from the package uses the generic icon until the texture MOD is updated.

## Previous 1.1.0 installation verification

Client 2.0.11; deployed HUD MOD 1.1.0. Local build and local installation only.

## Passed

- `npm run check`: formatting and Clippy with warnings denied.
- `npm test`: UI/OCR regressions, 21 catalog/admin tests, 80 Rust tests; 7 environment-specific tests remain ignored by the normal suite.
- `scripts/mdl3-hud-regression.lua` on Lua 5.1 and 5.4, both core and deployed update/shutdown adapter: icon-only drawing, animation and completion, both orientations, spacing, opacity, position, viewport bounds, invalid settings, cached idle frames, heartbeat expiry and teardown.
- Loadout regression: unique full-code identification, ambiguous codes, unknown entries, pinned slots and unchanged live sequences. The running installed client maps LaserRifleIon to catalog v13 LAS-44 Nova and its las44 texture.
- MOD build: 106 RGBA textures at 128 x 128, including five original uploaded catalog v13 icons. No added border, background or inset. Official MDL3 asset packer used.
- `npm run build:bundle`: successful NSIS build. The extracted bundle's own OCR runtime/models smoke test passed.
- Actual upgrade from installed 2.0.10 returned exit code 0. Installed 2.0.11 executable SHA-256 matches the extracted installer executable.
- Real installed Tauri/WebView2: MDL3 layout guidance appears, desktop appearance controls are hidden, obsolete X/Y sliders are absent, Data Hub connects in the running game. Existing Tauri CSP fallback diagnostics remain; native IPC completes via fallback transport.
- Arsenal imported, enabled and deployed the formal MOD. Existing MOD enable flags and relative order are preserved, with MDL3 last. Lua payload in deployed patch_123 matches the built addon exactly.
- Actual game log confirms mods/hd2trigger/hud enabled as a deployed addon managed by MDL. All six options (layout, gap, opacity, X, Y, size) registered successfully. ModOptionsMenu.values contains all six defaults. The missing legacy host settings directory was created to resolve previous cannot-save messages.
- Old loose Mods/HD2TriggerHUD moved to Backups/HD2TriggerHUD-1.0.0-before-icons under the existing MDL game-data directory. Original client, settings and Arsenal snapshots are in ignored artifacts/installation-backup/.

## Remaining manual checks

Computer Use was stopped by the user's physical Escape key while attempting to inspect the game. No further game input was issued. Actual icon appearance, animation, live slider interaction and persistence across another game launch still need visual confirmation. Lua fixtures and registration logs do not establish visual correctness.

No separate clean Windows installation was tested. The actual installation was upgraded. The prior 2.0.10 native keyboard-chain check is historical evidence; no new keyboard/mouse execution check was run for this icon change. The input engine and shortcuts were preserved; display animation completion was added.

## Artifacts

- HD2 Macro Terminal Rust_2.0.11_x64-setup.exe SHA-256: 0e16be61dbe559935e0714f4f2c4cdb16740cec52b9da4b3668c9cfc49d03c8e
- HD2TriggerHUD-1.1.0.zip SHA-256: 0466710106669abb208a8d860fc411ca1fd9073df24b2579dcd443003b3f764d

## Behaviour and limits

In-game MDL3 > MOD settings > HD2 Trigger HUD provides layout, spacing, opacity, position and size. HUD contains icons only. Selected icons brighten/scale; executing icons pulse/scale; completion clears the effect. Unknown textures retain their slot using the generic icon. New uploaded images require rebuilding the texture MOD. Data Hub provides normal codes; scrambled codes are unsupported. Keyboard execution stays in the external trigger.
