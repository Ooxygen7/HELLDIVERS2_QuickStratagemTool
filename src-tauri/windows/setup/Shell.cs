using System;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using Forms = System.Windows.Forms;

namespace Hd2.Setup
{
    internal sealed class Shell
    {
        private enum Page { Configuration, Running, Success, Failure, Cancelled }

        private readonly Window window;
        private readonly SetupMode mode;
        private readonly string currentVersion;
        private readonly string targetVersion;
        private readonly Func<string, bool, bool, Task<int>> execute;
        private readonly Action launch;
        private readonly TextBox destination;
        private readonly TextBox errorDetail;
        private readonly Button primary;
        private readonly Button secondary;
        private readonly CheckBox option;
        private readonly ProgressBar progress;
        private Page page;
        private bool english;
        private string error;
        private int? engineExitCode;
        private bool invalidPath;
        private Page? renderedPage;

        public static int Show(SetupMode mode, string initialPath, string currentVersion,
            string targetVersion, bool defaultDesktop, Func<string, bool, bool, Task<int>> execute, Action launch = null,
            int? initialError = null)
        {
            var shell = new Shell(mode, initialPath, currentVersion, targetVersion, defaultDesktop, execute, launch);
            if (initialError.HasValue) {
                shell.page = Page.Failure;
                shell.engineExitCode = initialError;
                shell.Render();
            }
            shell.window.ShowDialog();
            return shell.page == Page.Success ? 0 : 1;
        }

        private Shell(SetupMode mode, string path, string currentVersion, string targetVersion,
            bool defaultDesktop, Func<string, bool, bool, Task<int>> execute, Action launch)
        {
            this.mode = mode;
            this.currentVersion = currentVersion;
            this.targetVersion = targetVersion;
            this.execute = execute;
            this.launch = launch;
            english = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "zh";
            var assembly = Assembly.GetExecutingAssembly();
            using (var layout = assembly.GetManifestResourceStream("Shell.xaml"))
            {
                if (layout == null) throw new InvalidOperationException("Missing Shell.xaml.");
                window = (Window)XamlReader.Load(layout);
            }
            using (var icon = assembly.GetManifestResourceStream("App.ico"))
            {
                if (icon != null)
                {
                    var image = new IconBitmapDecoder(icon, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                    window.Icon = image.Frames[0];
                    Find<Image>("Logo").Source = image.Frames[0];
                }
                else Find<Image>("Logo").Visibility = Visibility.Collapsed;
            }
            // WPF dimensions are in device-independent units. Fit short displays
            // while retaining a scrollable body and reachable footer.
            window.MinWidth = Math.Min(window.MinWidth, SystemParameters.WorkArea.Width);
            window.MinHeight = Math.Min(window.MinHeight, SystemParameters.WorkArea.Height);
            window.Width = Math.Min(window.Width, SystemParameters.WorkArea.Width);
            window.Height = Math.Min(window.Height, SystemParameters.WorkArea.Height);
            destination = Find<TextBox>("Destination");
            destination.Text = path ?? "";
            destination.IsReadOnly = mode == SetupMode.Uninstall;
            Find<Label>("LocationLabel").Target = destination;
            errorDetail = Find<TextBox>("ErrorDetail");
            primary = Find<Button>("Primary");
            secondary = Find<Button>("Secondary");
            progress = Find<ProgressBar>("Progress");
            option = Find<CheckBox>("Option");
            option.IsChecked = mode == SetupMode.Install && defaultDesktop;
            option.Visibility = Visible(mode != SetupMode.Upgrade);
            Find<Button>("Browse").Visibility = Visible(mode != SetupMode.Uninstall);
            Find<Button>("Browse").Click += Browse;
            primary.Click += PrimaryClick;
            secondary.Click += delegate { CancelOrClose(); };
            Find<Button>("Language").Click += delegate { english = !english; Render(); };
            Find<Button>("Minimize").Click += delegate { window.WindowState = WindowState.Minimized; };
            Find<Button>("Dismiss").Click += delegate { if (page != Page.Running) window.Close(); };
            Find<Border>("TitleBar").MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e)
            {
                if (!e.Handled && e.ButtonState == MouseButtonState.Pressed) window.DragMove();
            };
            destination.TextChanged += delegate
            {
                invalidPath = false;
                Find<TextBlock>("Validation").Visibility = Visibility.Collapsed;
            };
            window.Closing += delegate(object sender, CancelEventArgs e) { e.Cancel = page == Page.Running; };
            window.PreviewKeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.Key == Key.Escape && !e.Handled)
                {
                    e.Handled = true;
                    CancelOrClose();
                }
            };
            DriftWall.Attach(window, Find<Canvas>("Wall"));
            window.ContentRendered += delegate { RevealPage(); primary.Focus(); };
            Render();
        }

        private T Find<T>(string name) where T : FrameworkElement { return (T)window.FindName(name); }
        private static Visibility Visible(bool yes) { return yes ? Visibility.Visible : Visibility.Collapsed; }
        private string T(string zh, string en) { return english ? en : zh; }

        private string ForMode(string install, string upgrade, string uninstall)
        {
            return mode == SetupMode.Install ? install : mode == SetupMode.Upgrade ? upgrade : uninstall;
        }

        private string VersionLine()
        {
            var installed = (currentVersion ?? "").Trim();
            var target = (targetVersion ?? "").Trim();
            if (mode == SetupMode.Uninstall) return installed.Length == 0 ? target : installed;
            if (mode == SetupMode.Upgrade && installed.Length != 0 && installed != target && target.Length != 0)
                return installed + "  →  " + target;
            return target;
        }

        private void Render()
        {
            bool configuring = page == Page.Configuration;
            bool running = page == Page.Running;
            bool failed = page == Page.Failure;
            var product = T("绝地潜兵2 战备触发器", "Helldivers 2 Stratagem Trigger");
            var action = ForMode(T("安装", "Install"), T("升级", "Upgrade"), T("卸载", "Uninstall"));
            window.Language = XmlLanguage.GetLanguage(english ? "en-US" : "zh-CN");
            window.Title = product + " · " + action;
            Find<TextBlock>("Product").Text = product;
            var version = Find<TextBlock>("VersionLabel");
            var versionNumber = VersionLine();
            version.Text = versionNumber.Length == 0 ? "" : T("版本 ", "Version ") + versionNumber;
            version.Visibility = Visible(versionNumber.Length != 0);
            var header = Find<TextBlock>("Heading");
            header.Text = configuring
                ? ForMode(T("安装战备触发器", "Install Stratagem Trigger"), T("升级战备触发器", "Upgrade Stratagem Trigger"), T("卸载战备触发器", "Uninstall Stratagem Trigger"))
                : running
                ? ForMode(T("正在安装", "Installing"), T("正在升级", "Upgrading"), T("正在卸载", "Uninstalling"))
                : failed
                ? ForMode(T("安装失败", "Installation failed"), T("升级失败", "Upgrade failed"), T("卸载失败", "Uninstall failed"))
                : page == Page.Cancelled ? T("已取消", "Cancelled")
                : ForMode(T("安装完成", "Installation complete"), T("升级完成", "Upgrade complete"), T("卸载完成", "Uninstall complete"));
            AutomationProperties.SetName(window, header.Text);
            Find<Border>("Configuration").Visibility = Visible(configuring);
            Find<StackPanel>("Status").Visibility = Visible(!configuring);
            var location = T("安装位置", "Install location");
            Find<Label>("LocationLabel").Content = location;
            AutomationProperties.SetName(destination, location);
            Find<Button>("Browse").Content = T("浏览…", "Browse…");
            option.Content = mode == SetupMode.Uninstall ? T("同时删除用户配置和数据", "Also delete user settings and data")
                : T("创建桌面快捷方式", "Create a desktop shortcut");
            Find<Button>("Language").Content = english ? "中文" : "English";
            AutomationProperties.SetName(Find<Button>("Language"), english ? "Switch to Chinese" : "切换为英文");
            SetCaption("Minimize", T("最小化", "Minimize"));
            SetCaption("Dismiss", T("关闭", "Close"));
            Find<Button>("Dismiss").IsEnabled = !running;
            var detail = Find<TextBlock>("StatusText");
            detail.Text = running || (page == Page.Success && mode != SetupMode.Uninstall) ? destination.Text : "";
            detail.Visibility = Visible(detail.Text.Length != 0);
            progress.Visibility = Visible(running);
            progress.IsIndeterminate = running && SystemParameters.ClientAreaAnimation;
            AutomationProperties.SetName(progress, header.Text);
            errorDetail.Visibility = Visible(failed);
            errorDetail.Text = failed ? (engineExitCode.HasValue
                ? T("安装引擎退出代码 ", "Installer exit code ") + engineExitCode.Value : error) : "";
            AutomationProperties.SetName(errorDetail, T("错误详情", "Error details"));
            var validation = Find<TextBlock>("Validation");
            validation.Text = configuring ? T("请输入完整的安装路径。", "Enter an absolute installation path.") : error;
            validation.Visibility = Visible((configuring && invalidPath) || (page == Page.Success && !String.IsNullOrEmpty(error)));
            bool canLaunch = page == Page.Success && mode != SetupMode.Uninstall && launch != null;
            primary.Content = configuring ? action : failed ? T("重试", "Retry") : canLaunch ? T("启动", "Launch") : T("关闭", "Close");
            primary.Visibility = Visible(!running);
            primary.IsDefault = !running;
            secondary.Visibility = Visible(configuring || failed || canLaunch);
            secondary.Content = configuring ? T("取消", "Cancel") : T("关闭", "Close");
            if (renderedPage.HasValue && renderedPage != page) RevealPage();
            renderedPage = page;
        }

        private void RevealPage()
        {
            if (!SystemParameters.ClientAreaAnimation || SystemParameters.HighContrast) return;
            var body = Find<StackPanel>("PageBody");
            var ease = new CubicEase {EasingMode = EasingMode.EaseOut};
            var duration = TimeSpan.FromMilliseconds(240);
            body.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(.12, 1, duration) {
                EasingFunction=ease, FillBehavior=FillBehavior.Stop });
            body.RenderTransform.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(9, 0, duration) {
                EasingFunction=ease, FillBehavior=FillBehavior.Stop });
        }

        private void SetCaption(string key, string text)
        {
            var button = Find<Button>(key);
            button.ToolTip = text;
            AutomationProperties.SetName(button, text);
        }

        private sealed class DialogOwner : Forms.IWin32Window
        {
            public IntPtr Handle { get; private set; }
            public DialogOwner(Window window) { Handle = new WindowInteropHelper(window).Handle; }
        }

        private void Browse(object sender, RoutedEventArgs e)
        {
            if (page != Page.Configuration || mode == SetupMode.Uninstall) return;
            using (var dialog = new Forms.FolderBrowserDialog())
            {
                dialog.Description = T("选择安装位置", "Choose an installation folder");
                dialog.ShowNewFolderButton = true;
                if (Directory.Exists(destination.Text)) dialog.SelectedPath = destination.Text;
                if (dialog.ShowDialog(new DialogOwner(window)) == Forms.DialogResult.OK)
                    destination.Text = dialog.SelectedPath;
            }
        }

        private void CancelOrClose()
        {
            if (page == Page.Running) return;
            if (page == Page.Configuration)
            {
                page = Page.Cancelled;
                Render();
                primary.Focus();
            }
            else window.Close();
        }

        private bool ResolveDestination(out string path)
        {
            return Program.ResolveDirectory(destination.Text, out path);
        }

        private async void PrimaryClick(object sender, RoutedEventArgs e)
        {
            if (page == Page.Running) return;
            if (page == Page.Success && mode != SetupMode.Uninstall && launch != null)
            {
                try { launch(); window.Close(); }
                catch (Exception ex) { error = ex.Message; Render(); }
                return;
            }
            if (page == Page.Success || page == Page.Cancelled) { window.Close(); return; }
            if (page == Page.Failure) {
                page = Page.Configuration;
                Render();
                if (mode == SetupMode.Uninstall) primary.Focus(); else destination.Focus();
                return;
            }
            string path;
            if (!ResolveDestination(out path))
            {
                page = Page.Configuration;
                invalidPath = true;
                Render();
                destination.Focus();
                return;
            }
            page = Page.Running;
            engineExitCode = null;
            error = null;
            Render();
            try
            {
                var code = await execute(path, mode == SetupMode.Install && option.IsChecked == true,
                    mode == SetupMode.Uninstall && option.IsChecked == true);
                engineExitCode = code;
                page = code == 0 ? Page.Success : Page.Failure;
            }
            catch (OperationCanceledException) { page = Page.Cancelled; }
            catch (Exception ex) { error = ex.Message; page = Page.Failure; }
            Render();
            primary.Focus();
        }
    }
}
