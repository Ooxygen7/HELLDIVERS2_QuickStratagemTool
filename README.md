# HELLDIVERS 2 Quick Stratagem Tool

<p align="center">
  <img alt="Rust 2021" src="https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8D8?logo=tauri&logoColor=white">
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows11&logoColor=white">
  <img alt="ONNX Runtime" src="https://img.shields.io/badge/ONNX_Runtime-Offline_OCR-005CED?logo=onnx&logoColor=white">
</p>

专为《HELLDIVERS 2》设计的 Windows 战备快捷输入工具。Rust 版本延续原版的操作方式，并进一步改善了启动速度、资源占用、长时间运行稳定性和 OCR 识别体验。

按键执行始终由 Windows 触发器通过标准输入接口完成。外置 OCR 模式读取屏幕截图；MDL3 挂载模式使用已安装的 HD2 Data Hub 提供战备数据，并通过 MDL3 在游戏内绘制 HUD。

## 主要功能

- 为常用战备配置独立快捷键，支持键盘、鼠标按键和滚轮。
- 自由调整战备顺序、锁定固定战备。
- 提供可调大小、透明度和按键样式的悬浮窗。
- 支持离线 OCR 自动识别当前战备，无需上传截图或连接云端服务。
- 支持多显示器和高 DPI 屏幕，可精确框选需要识别的区域。
- 常驻系统托盘，保留旧版本配置并在首次启动时自动迁移。
- 通过顶栏安装自动下载的更新后，首次打开会显示该版本的 GitHub Release 说明。没有填写说明时会跳过弹窗。
- 主窗口使用黑黄配色和 Astryx 组件，侧栏可切换战备配装、战备库和设置。战备库支持右键收藏，收藏项在「最爱」分组置顶。

## 下载与安装

从发布页下载 Windows 10 / 11 x64 安装包。运行前请从系统托盘退出正在使用的触发器。[Releases](https://github.com/Ooxygen7/HELLDIVERS2_QuickStratagemTool/releases)

- **安装**：双击安装包，选择目录及是否创建桌面快捷方式，点击「安装」。完成后从开始菜单启动触发器。
- **升级**　启动时自动检查稳定版并在后台下载。「收起到托盘」按钮左侧的圆环显示进度，下载校验完成后点击同一位置的安装图标即可覆盖升级并重新启动。手动运行安装包时，也可通过「浏览」或输入路径更换安装目录。
- **卸载**：从 Windows 设置的应用列表选择本工具并卸载。需要同时删除配置时，勾选「同时删除用户配置和数据」。

安装器使用 Windows 原生 WPF 界面，可在缺少 WebView2 的机器上先打开。触发器主窗口需要 Microsoft Edge WebView2 Runtime。

## 快速开始

首次启动时选择 MDL3 挂载模式或外置 OCR 模式。在「设置 → 默认启动方式」中可选择 MDL3、OCR 或「每次询问」，下次启动时生效。原有设置、快捷键和手动配装会保留。

外置 OCR 模式的使用步骤：

1. 打开“战备库”，将需要的战备加入主界面。
2. 点击战备右侧的绑定按钮，为它设置触发键。
3. 在“游戏设置”中确认呼出战备栏按键、方向键和输入延迟与游戏设置一致。
4. 进入游戏后按下绑定键，即可自动输入对应战备指令。

建议先在安全环境中测试按键与延迟。不同电脑、键盘和游戏帧率可能需要略微调整等待时间。

## 手柄操作

- 点击现有绑定按钮，直接按 XInput 手柄上的 A / B / X / Y、十字键、肩键、扳机、左右摇杆按键、Start 或 Back。战备快捷键支持组合，例如先按住 LB 再按 A，松开全部手柄键后保存。其余设置录入单键。
- 手柄可触发原有键鼠输出，无需额外驱动。若要把战备菜单或方向也设为手柄键，需要本机已有可用的 [ViGEmBus](https://github.com/nefarius/ViGEmBus) 和一个空闲 XInput 槽位。程序使用独立虚拟手柄，部分游戏只读取第一只手柄，这种情况下请保留键鼠输出。手柄方向键的按压和间隔均至少 35 ms。
- MDL3 轮盘绑定手柄后，按住呼出键，用右摇杆选方向，保持方向并松开呼出键执行。先回中再松开可取消。实体手柄输入仍会传给游戏，建议避开游戏常用键。键盘呼出轮盘时仍用鼠标选择。

## MDL3 挂载模式

需要已部署支持 `MDL3.gui` 的 [MDL3](https://github.com/Zer0TheObserver/MDL3-preview) 和 HD2 Data Hub（开发时核对的接口版本为 MDL3 dev.67 / Data Hub 0.7.0）。

1. 退出游戏，在 Arsenal 导入并部署配套的 `HD2TriggerHUD.zip`（可在设置内打开所在文件夹）。旧的实时 Lua 版本需备份并移走 `Mods/HD2TriggerHUD`，避免重复运行。启动触发器，选择“MDL3挂载模式”。
2. 首次安装后重启游戏，在 MDL3 设置中启用“战备触发器 HUD / HD2 Trigger HUD”和 Data Hub。
3. 进入任务后，自动读取本地玩家的自选战备和任务配发战备。沿用原来的快捷键、滚轮选择和执行键；手动锁定的槽位只匹配原战备，不会被其他战备占用。
   客户端 2.0.13 起，MDL3 列表排除 SOS 信标；黄色任务战备始终在前，“重新补给 → 增援 → 飞鹰重新武装”位于黄色组末尾，之后接其他战备。显示排序保留原有快捷键对应关系。
4. 点击“悬浮窗”显示或隐藏游戏内 HUD。HUD 仅显示战备图标，选中项带白色高光框。此模式不创建桌面 HUD 窗口，也不运行 OCR。

两种模式均需保持 Windows 触发器运行。搭配客户端 2.0.12 或更新版本，执行时白色覆盖层从覆盖整个图标开始随计时向下退去，完成或取消时立即清空。游戏内打开 MDL3 → MOD 设置 → 战备触发器 HUD，可调横排／竖排、间距、透明度、位置和大小；设置由 MDL3 保存。关闭触发器后 HUD 最多约 3 秒自动隐藏；游戏或 Data Hub 断开后，旧战备绑定会在约 4 秒内清空。

Data Hub 提供常规指令，不包含干扰后的随机指令；未知指令不会执行。当前游戏列表不会覆盖保存的手动配装。重新启动并选择“外置OCR模式”可恢复原流程。

On first launch, choose MDL3 or External OCR. Under Settings → Default startup mode, choose MDL3, OCR, or Ask each time for future launches. MDL3 reads the local player's equipped/granted stratagems through Data Hub and draws the HUD in-game. The Windows trigger handles shortcuts and key injection. Deploy the HD2 Trigger HUD ZIP through Arsenal, remove the old loose Lua version, enable Data Hub and restart the game. Only normal codes are supported. Manual loadouts remain available in OCR mode. The icon-only HUD animates during execution. Layout, spacing, opacity, position and size are configured in the in-game MDL3 MOD settings menu.

## OCR 自动装配

1. 在游戏中展开左上角战备列表并保持显示。
2. 打开“游戏设置 → OCR 自动识别”，选择游戏所在屏幕。
3. 点击“框选识别区域”，只框住战备列表中的文字部分。
4. 设置 OCR 快捷键；之后展开战备列表并按下该快捷键即可自动装配识别结果。

OCR 全程在本地运行。框选越准确，识别效果越稳定；黄色任务战备目前不会参与自动识别，建议手动添加并锁定。

## 常见问题

### 快捷键没有反应

请确认工具仍在系统托盘运行，绑定键没有与其他软件冲突，并检查游戏内的战备呼出键和方向键是否与工具设置一致。

### OCR 识别不到或识别错误

重新框选更小、更准确的文字区域，并确认选择了正确的显示器。游戏分辨率、界面缩放、动态模糊和截图清晰度都会影响结果。

### 安装新版后仍然显示旧界面

旧程序可能仍在后台运行。请从系统托盘退出旧版本，再启动新安装的版本。

## 本地构建

需要 Rust stable、Node.js、npm 和 Microsoft C++ Build Tools：

```powershell
npm ci
npm run check
npm test
npm run dev
```

在 Windows x64 上生成包含安装引擎的单个安装包：

```powershell
npm run build:bundle
```

构建使用系统 .NET Framework 4.x 的 64 位 C# 编译器和 WPF 程序集。开发者可编辑 XAML 自定义安装窗口、控件、排版和配色。完整构建及命令行用法见[安装器定制说明](docs/installer-theme.md)。

MDL3 模组的隔离回归测试（Lua 5.1 或更新版本，无需启动游戏）：

```text
lua scripts/mdl3-hud-regression.lua
```

这些测试验证协议、断开处理与画布调用；游戏内实际渲染和任务内按键仍需联机环境实测。

## 许可与声明

本项目采用 [GNU Affero General Public License v3.0](LICENSE)（`AGPL-3.0-only`）许可。

本项目是社区工具，与 Arrowhead Game Studios、Sony Interactive Entertainment 或《HELLDIVERS 2》官方没有隶属或授权关系。游戏名称、图标及相关素材的权利归各自权利人所有。
