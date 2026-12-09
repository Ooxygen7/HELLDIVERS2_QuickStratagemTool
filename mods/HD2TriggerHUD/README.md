# 战备触发器 HUD

需要 MDL3 dev.67 / GUI api 1、HD2 Data Hub 0.7.0（或兼容版本）及 Windows 战备触发器 2.0.12 或更新版本。

从触发器 2.1.3 起，安装和覆盖升级都会在应用安装目录的 MDL3 文件夹中写入配套的 HD2TriggerHUD.zip。在「设置 → MDL3 配套模组 → 打开文件夹」即可找到可导入 Arsenal 的 ZIP。

1. 完全退出游戏。在 Arsenal 导入本 ZIP，启用并部署。保留已有 MDL3 和 Data Hub。
2. 若装过旧的实时 Lua 版，备份并移走 `%ProgramData%/MDL/Helldivers2/Mods/HD2TriggerHUD`，避免同时运行两个版本。
3. 启动战备触发器，选择 MDL3 挂载模式；启动游戏，在 MDL3 开启此 MOD 和 Data Hub。
4. 在游戏内的 **MDL3 → MOD 设置 → 战备触发器 HUD** 调整横排／竖排、图标间距、透明度、水平／垂直位置和大小。设置由 MDL3 保存。

HUD 只显示图标。当前选中的图标带白色高光框，并略微放大、加亮；执行时白色覆盖层从覆盖整个图标开始，上边缘随执行计时向下退去，结束或取消后立即清空，高光框保持固定。沿用原有显示／隐藏、选择和执行快捷键；按键输入仍由 Windows 触发器执行。没有任务战备或连接失效时隐藏 HUD。

图标来自客户端档案库，保留原图透明背景；白色高光框由 HUD 实时绘制，只跟随选中项，不修改图标文件。新图标需要重新打包部署纹理，游戏无法直接加载后来上传的网页图片。不认识的战备用通用图标占位，保持快捷键顺序。

触发器 2.1.8 与 HUD 1.1.2 补充了任务战备的完整指令和图标。新增条目仅供 Data Hub 识别，手动配装、收藏和 OCR 均不使用它们。图标与指令来源见 [Helldivers Wiki 的任务战备表](https://helldivers.wiki.gg/wiki/Stratagems#Other)。

配装变化和游戏内布局设置实时生效。当前正式 MOD 的脚本和纹理封装在补丁内，更新它们需要退出游戏、用 Arsenal 重新部署并重启游戏。新增战备只要 Data Hub 返回完整指令即可读取和执行；名称和图标对应关系依赖客户端数据库，新图标仍需更新纹理包。客户端目前在启动时检查在线数据库更新，并非持续订阅后台。

Data Hub 使用常规指令；本 MOD 不识别干扰后的随机指令。

## English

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
