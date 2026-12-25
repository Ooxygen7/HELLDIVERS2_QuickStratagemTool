# 战备触发器 HUD

触发器 2.1.20 随附 HUD 1.3.4，列表和轮盘已加入“秃鹫”凝固汽油弹火力网与“秃鹫”迷你核打击的图标。请在 Arsenal 中用随附的 ZIP 更新旧 HUD 并重新部署。使用 MDL3.6 时，请同时勾选 MDL3.6 和 HD2 Data Hub。

Trigger 2.1.20 includes HUD 1.3.4 with Buzzard Napalm Barrage and Buzzard Mini-Nuke Strike icons for both the list and the wheel. Import the bundled ZIP in Arsenal, replace the old HUD and deploy. With MDL3.6, enable both MDL3.6 and HD2 Data Hub.

[凝固汽油弹火力网 / Buzzard Napalm Barrage](https://helldivers.wiki.gg/wiki/File:Buzzard_Napalm_Barrage_Stratagem_Icon_Background.svg) · [迷你核打击 / Buzzard Mini-Nuke Strike](https://helldivers.wiki.gg/wiki/File:Buzzard_Mini-Nuke_Strike_Stratagem_Icon_Background.svg) · SVG by Dogo314, Helldivers Wiki.

触发器 2.1.18 随附 HUD 1.3.3。新版为列表和轮盘增加了 [BOM-30 石焚器](https://helldivers.wiki.gg/wiki/BOM-30_Stone_Burner) 和 [DI-2 破盾器](https://helldivers.wiki.gg/wiki/DI-2_Shield_Piercer) 的图标。图标沿用 Helldivers Wiki 上 Dogo314 绘制的原始 SVG。已安装旧版模组的用户需在 Arsenal 中重新导入并部署随附的 ZIP。

Trigger 2.1.18 includes HUD 1.3.3 with Stone Burner and Shield Piercer icons for both HUD layouts. The original SVGs are by Dogo314 on the Helldivers Wiki. Import and deploy the bundled ZIP in Arsenal to update an older HUD.

需要 MDL3 dev.67 / GUI api 1、HD2 Data Hub 0.7.0（或兼容版本）及 Windows 战备触发器 2.0.12 或更新版本。

从触发器 2.1.3 起，安装和覆盖升级都会在应用安装目录的 MDL3 文件夹中写入配套的 HD2TriggerHUD.zip。在「设置 → MDL3 配套模组 → 打开文件夹」即可找到可导入 Arsenal 的 ZIP。

1. 完全退出游戏。在 Arsenal 导入本 ZIP，启用并部署。保留已有 MDL3 和 Data Hub。
2. 若装过旧的实时 Lua 版，备份并移走 `%ProgramData%/MDL/Helldivers2/Mods/HD2TriggerHUD`，避免同时运行两个版本。
3. 启动战备触发器，选择 MDL3 挂载模式；启动游戏，在 MDL3 开启此 MOD 和 Data Hub。
4. 在游戏内的 **MDL3 → MOD 设置 → 战备触发器 HUD** 调整横排／竖排、图标间距、透明度、水平／垂直位置和大小。设置由 MDL3 保存。

触发器 2.1.11 搭配 HUD 1.2.0 时，可在游戏内的本 MOD 设置中逐项隐藏黄色任务战备。隐藏后不占 HUD 位置，已绑定的独立快捷键在该战备可用时仍可使用。SOS 信标始终隐藏。

冷却遮罩默认向下降，也可切换为顺时针清除。可单独开启剩余秒数、调整字号，以及开启冷却结束时的单次白色边缘闪光。数字随图标缩放，三位及以上自动缩小。次数耗尽或被 Data Hub 标记为不可用的战备显示为灰色，HUD 上下选择会跳过冷却中及不可用的战备。全部不可选时，执行键不发送按键。

HUD 1.2.3 在检测到使用后的实际冷却时开始本地倒数。每项战备每 20 秒与 Data Hub 核对剩余秒数。校准时保留遮罩当前的位置，之后按新的剩余时间继续走完。时钟遮罩按 2 度一档顺时针消退。中途进入任务时从当前进度开始，快捷键按游戏报告的可用性判断。

当前选中的图标带白色高光框。执行时白色覆盖层随按键进度下降；游戏冷却与剩余次数由 Data Hub 提供。没有任务战备或连接失效时隐藏 HUD。

图标来自客户端档案库，保留原图透明背景；白色高光框由 HUD 实时绘制，只跟随选中项，不修改图标文件。新图标需要重新打包部署纹理，游戏无法直接加载后来上传的网页图片。不认识的战备用通用图标占位，保持快捷键顺序。

触发器 2.1.8 与 HUD 1.1.2 补充了任务战备的完整指令和图标。新增条目仅供 Data Hub 识别，手动配装、收藏和 OCR 均不使用它们。图标与指令来源见 [Helldivers Wiki 的任务战备表](https://helldivers.wiki.gg/wiki/Stratagems#Other)。

配装变化和游戏内布局设置实时生效。当前正式 MOD 的脚本和纹理封装在补丁内，更新它们需要退出游戏、用 Arsenal 重新部署并重启游戏。新增战备只要 Data Hub 返回完整指令即可读取和执行；名称和图标对应关系依赖客户端数据库，新图标仍需更新纹理包。客户端目前在启动时检查在线数据库更新，并非持续订阅后台。

Data Hub 使用常规指令；本 MOD 不识别干扰后的随机指令。

触发器 2.1.12 配合 HUD 1.3.0 可切换轮盘。打开外部触发器的设置，选择「轮盘」，绑定一个键盘键并开启 HUD。局内按住该键，移向战备图标并松开即可执行。在中心、环外或灰色扇区松开，按 Esc 或切出游戏均会取消。透明度在游戏内该 MOD 的设置中调整。轮盘沿用任务战备隐藏、冷却遮罩和就绪提示。

触发器 2.1.13 的轮盘默认允许键盘移动。按住 Shift 奔跑时也能按住轮盘键。使用原始鼠标输入时，移动鼠标选择扇区可能同时转动镜头。可在「HUD 快捷键 → 轮盘输入」切换到「锁视角」，此时键盘移动会暂停。两种输入方式均使用 HUD 1.3.0。

HUD 1.3.1 配合触发器 2.1.14 支持在游戏内「MDL3 → MOD 设置 → 战备触发器 HUD → 轮盘鼠标灵敏度」调节两种轮盘输入方式。默认 100%，范围 25%–300%。调整后下次按住轮盘键生效。列表和轮盘的倒计时数字均使用细黑描边。

HUD 1.3.2 会在切换轮盘或重新打开 HUD 时刷新就绪状态。按住轮盘时复用指针文件，时钟遮罩和倒计时仅在画面变化时重绘。触发器 2.1.15 支持待机自动重连，在设置中打开模组文件夹时会恢复缺失的随附压缩包。

## English

HUD 1.3.2 refreshes wheel readiness on mode and visibility changes, reuses the pointer file during a hold, and skips unchanged clock and countdown frames. Trigger 2.1.15 reconnects after standby and restores a missing bundled ZIP when opening the mod folder from Settings.

HUD 1.3.1 and Trigger 2.1.14 add **Wheel sensitivity** to the in-game mod settings for both wheel input modes. The range is 25%–300%, with a default of 100%. Changes apply on the next hold. Countdown digits in both layouts use a thin black outline.

Trigger 2.1.13 keeps keyboard movement active by default. Hold the wheel key while sprinting with Shift. Games reading raw mouse input may still turn the camera when pointing at sectors. Choose **HUD shortcuts → Wheel input → Lock camera** to freeze the view and pause keyboard movement. Both input modes use HUD 1.3.0.

Trigger 2.1.12 with HUD 1.3.0 adds a radial layout. Select **Radial** in Trigger settings, bind a keyboard key and enable the HUD. Hold the key in game, point at a ready stratagem and release to execute. Release at the center, outside the ring or on a gray slot to cancel. Escape and focus loss also cancel. Adjust opacity in the in-game mod settings. Mission filters, cooldown masks and ready flashes apply to both layouts.

HUD 1.2.3 starts counting when the actual cooldown first appears. Every 20 seconds it checks the remaining seconds against Data Hub. Both masks keep their position at the checkpoint and finish over the corrected remaining time. The clock sweeps clockwise in two-degree steps. Joining mid-cooldown resumes at the current progress. Shortcuts follow live availability.

With Trigger 2.1.11 and HUD 1.2.0, open the mod's in-game settings to hide individual yellow mission stratagems, choose a draining or clockwise cooldown mask, adjust optional countdown digits, or enable a single edge flash on readiness. Unavailable items turn gray. HUD navigation skips both unavailable and cooling items. Hidden items retain their dedicated bindings when ready.

Trigger 2.1.3 and later install the matching HD2TriggerHUD.zip in the application's MDL3 folder. Open it from **Settings → MDL3 companion mod → Open folder** and import the ZIP into Arsenal.

Exit the game, import this ZIP into Arsenal, enable and deploy it alongside MDL3 and Data Hub. Back up and remove the old loose `HD2TriggerHUD` folder before upgrading. Launch Trigger 2.0.12+ in MDL3 mode, then start the game. In **MDL3 → MOD settings → HD2 Trigger HUD**, adjust layout, spacing, opacity, position and size. Existing shortcuts and external keyboard execution are retained.

During execution, a white overlay starts full and drains from top to bottom with the execution timer; completion or cancellation clears it immediately. The selected icon keeps a steady bright white frame and soft outer glow drawn by the HUD; source images remain unchanged. No names, arrows or key labels are drawn. Textures are bundled; new uploaded icons require rebuilding and redeploying this MOD and restarting the game. Unknown entries keep their slot using a generic icon. Scrambled codes are not supported.

Loadout and layout changes are live. The deployed package does not hot-reload its code or textures. New stratagems can be read and executed when Data Hub provides their full code; names/icon mapping require the client catalog, checked at client startup. New textures require a package update.

## Build

Install the repository and `server/stratagem-admin` Node dependencies and Python Pillow, then run:

```
npm run build:mdl3 -- --tools "<MDL3 package>/For Modder"
```

Uses the official MDL3 `gui_assets.py` supplied by the user. Output and checksums are under `artifacts/mdl3/`. To ship an updated HUD, copy its versioned ZIP beside this README and update the resource mapping in `src-tauri/tauri.conf.json`. The installed ZIP has a stable filename so upgrades replace the previous archive. `mod.lua` holds the testable core and `deployed.lua` connects it to the deployed addon's managed update/shutdown lifecycle.
