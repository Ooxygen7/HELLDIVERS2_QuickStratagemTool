# 自定义 Windows 安装器

安装、升级和卸载共用一套独立的 WPF 窗口。界面随 Windows 语言显示中文或英文，右上角可随时切换。安装器先打开原生窗口，随后由内嵌引擎检查触发器所需的 WebView2。

## 使用

| 操作 | 入口 | 可选项 |
| --- | --- | --- |
| 安装 | 双击发布的 Windows x64 安装包 | 选择安装目录、创建桌面快捷方式。 |
| 升级 | 在已有安装的电脑上运行新版安装包 | 默认使用原目录，可输入或浏览选择新位置。已有快捷方式随安装迁移，用户配置保留。 |
| 卸载 | Windows 设置中的应用列表，或安装目录里的 `uninstall.exe` | 默认保留配置。勾选「同时删除用户配置和数据」会清理当前用户的应用数据。 |

配置完成后点击对应操作。执行期间进度条表示正在工作，失败时页面会显示退出代码或错误详情。安装和升级成功后可点击「启动」打开触发器，或点击「关闭」。

## 修改界面

| 文件 | 修改内容 |
| --- | --- |
| [Shell.xaml](../src-tauri/windows/setup/Shell.xaml) | 标题栏、窗口尺寸、按钮、进度条及各页面布局。在 `Window.Resources` 中修改色板和控件模板。WPF 坐标使用与 DPI 无关的单位。 |
| [Shell.cs](../src-tauri/windows/setup/Shell.cs) | 中文与英文文案、安装选项、成功、失败和取消状态、焦点及键盘行为。 |
| [DriftWall.cs](../src-tauri/windows/setup/DriftWall.cs) | 原生背景使用内嵌的战备图集，分列交替漂移。最小化或关闭 Windows 动画时停止漂移。 |
| [Program.cs](../src-tauri/windows/setup/Program.cs) | 命令行参数、已有安装检测、安装引擎及维护程序的调度。 |
| [icon.ico](../src-tauri/icons/icon.ico) | 程序文件及自绘标题栏使用的项目图标。 |
| [installer.nsi](../src-tauri/windows/installer.nsi) | 安装引擎的文件复制、注册表、快捷方式与卸载清理。 |

## 打包

在 Windows x64 构建环境中安装 Rust、Node.js、Visual Studio C++ Build Tools 和 Windows SDK。构建脚本使用系统 .NET Framework 4.x 自带的 `Framework64\v4.0.30319\csc.exe` 和 WPF 程序集。

```powershell
npm ci
npm run build:bundle
```

默认产物位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/<productName>_<version>_x64-setup.exe`。发布这一个 EXE 即可，文件已包含 WPF 界面、触发器和安装引擎。

## 命令行

以下示例在安装包所在目录运行，将 `setup.exe` 换成实际文件名。

```powershell
.\setup.exe /S /NODESKTOP "/D=C:\Games\HD2 Trigger"
.\setup.exe /S /UPDATE
.\uninstall.exe /S
```

| 参数 | 作用 |
| --- | --- |
| `/S`、`/P` | 跳过交互界面直接执行，可通过退出代码读取结果。 |
| `/D=<绝对路径>` | 指定首次安装或升级的位置。放在命令末尾，含空格时用引号包住整个参数。 |
| `/UPDATE` | 使用更新模式。未指定新目录时沿用已有位置。 |
| `/NS`、`/NODESKTOP` | `/NS` 跳过创建快捷方式，`/NODESKTOP` 仅跳过桌面快捷方式。 |
| `/R`、`/ARGS ...` | 静默安装或升级成功后启动应用。如需传入应用参数，将 `/ARGS` 和参数放在末尾。 |
| 卸载时 `/PURGE` | 配合 `uninstall.exe /S` 删除当前用户的应用数据。单独使用 `/S` 可保留配置。 |

卸载清理涉及 `%APPDATA%\com.hd2.trigger.rust` 和 `%LOCALAPPDATA%\com.hd2.trigger.rust`。需要保留现有快捷键、战备收藏或其他配置时，保持默认选项即可。
