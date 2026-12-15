using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Win32;

namespace Hd2.Setup
{
    internal enum SetupMode { Install, Upgrade, Uninstall }

    internal sealed class Options
    {
        public bool Silent, Update, SkipShortcuts, SkipDesktop, Purge, Run;
        public string Directory, ApplicationArguments;

        public static Options Parse(string[] args)
        {
            var options = new Options();
            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                // Like NSIS, /D= and _?= take the entire remaining command line.
                if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase) || arg.StartsWith("_?=", StringComparison.Ordinal))
                {
                    options.Directory = string.Join(" ", args.Skip(i)).Substring(3);
                    break;
                }
                switch (arg.ToUpperInvariant())
                {
                    case "/S": case "/P": options.Silent = true; break;
                    case "/UPDATE": options.Update = true; break;
                    case "/NS": options.SkipShortcuts = true; break;
                    case "/NODESKTOP": options.SkipDesktop = true; break;
                    case "/PURGE": options.Purge = true; break;
                    case "/R": options.Run = true; break;
                    case "/ARGS":
                        // Everything following /ARGS belongs to the application, never to maintenance.
                        var tail = args.Skip(i + 1).ToArray();
                        options.ApplicationArguments = tail.Length == 1 ? tail[0] : string.Join(" ", tail.Select(QuoteArgument));
                        return options;
                }
            }
            return options;
        }

        private static string QuoteArgument(string value)
        {
            if (value.Length > 0 && !value.Any(c => char.IsWhiteSpace(c) || c == '"')) return value;
            var result = new System.Text.StringBuilder().Append('"');
            int slashes = 0;
            foreach (char c in value)
            {
                if (c == '\\') { slashes++; continue; }
                result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
                slashes = 0;
            }
            return result.Append('\\', slashes * 2).Append('"').ToString();
        }
    }

    internal sealed class Installation
    {
        public string Location, Version;
        public bool Registered;

        public static Installation Read()
        {
            var result = new Installation();
            using (var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (var entry = user.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Product.Name))
            using (var previous = user.OpenSubKey(@"Software\" + Product.Manufacturer + @"\" + Product.Name))
            {
                result.Registered = entry != null;
                result.Version = entry == null ? null : entry.GetValue("DisplayVersion") as string;
                result.Location = entry == null ? null : entry.GetValue("InstallLocation") as string;
                if (string.IsNullOrWhiteSpace(result.Location) && previous != null)
                    result.Location = previous.GetValue("") as string;
            }
            if (!string.IsNullOrWhiteSpace(result.Location)) result.Location = result.Location.Trim().Trim('"');
            return result;
        }
    }

    internal static class Program
    {
        private const string UninstallEngine = "hd2-uninstall-engine.exe";
        private static readonly string Executable = Assembly.GetExecutingAssembly().Location;

        [STAThread]
        private static int Main(string[] args)
        {
            var options = Options.Parse(args);
            try
            {
                int parentId;
                if (options.Silent && options.Update && int.TryParse(Environment.GetEnvironmentVariable("HD2_UPDATE_PARENT"), out parentId)) {
                    try { using (var parent = Process.GetProcessById(parentId)) {
                        if (!parent.WaitForExit(30000)) return 1618;
                    } } catch (ArgumentException) { } // The trigger already exited.
                }
                // The UI thread owns the lock through the final page; concurrent invocations
                // cannot race registry detection, replacement or removal.
                using (var mutex = new Mutex(false, @"Local\Hd2.Setup." + Product.Identifier))
                {
                    bool acquired;
                    try { acquired = mutex.WaitOne(0); }
                    catch (AbandonedMutexException) { acquired = true; }
                    if (!acquired) throw new Win32Exception(1618);
                    try { return Run(options); }
                    finally { mutex.ReleaseMutex(); }
                }
            }
            catch (Exception error)
            {
                if (!options.Silent) MessageBox.Show(error.Message, Product.Name, MessageBoxButton.OK, MessageBoxImage.Error);
                var native = error as Win32Exception;
                return native == null ? 1603 : native.NativeErrorCode;
            }
        }

        private static int Run(Options options)
        {
            var installed = Installation.Read();
#if UNINSTALLER
            var mode = SetupMode.Uninstall;
            string location = Path.GetDirectoryName(Executable);
#else
            var mode = installed.Registered ? SetupMode.Upgrade : SetupMode.Install;
            if (options.Silent && options.Update && !installed.Registered && Environment.GetEnvironmentVariable("HD2_UPDATE_PARENT") != null)
                return 1605;
            string location = options.Directory ?? installed.Location;
            if (location == null)
                location = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Product.Name);
#endif
            string launchDirectory = null;
            bool removalComplete = false;
            Action launch = delegate {
                var app = Path.Combine(launchDirectory, Product.Binary + ".exe");
                using (Process.Start(new ProcessStartInfo(app, options.ApplicationArguments ?? "") {
                    WorkingDirectory = launchDirectory, UseShellExecute = false
                })) { }
            };
            Func<string, bool, bool, int> perform = delegate(string directory, bool desktop, bool purge) {
                if (!ResolveDirectory(directory, out directory)) return 267;
                if (mode == SetupMode.Uninstall && (!installed.Registered || !SameDirectory(installed.Location, directory)
                    || (options.Directory != null && !SameDirectory(options.Directory, directory)))) return 1605;
                if (mode == SetupMode.Upgrade && !SameDirectory(installed.Location, directory))
                {
                    Relocation.Finish(installed.Location);
                    Relocation.Check(installed.Location, directory);
                }
                int code = removalComplete ? 0 : RunEngine(mode, directory, options, desktop, purge);
                if (code == 0)
                {
                    if (mode == SetupMode.Uninstall)
                    {
                        removalComplete = true;
                        try { RemovalCleanup.AfterExit(Executable); }
                        catch (Exception error) {
                            throw new IOException("应用已卸载，无法清理卸载器文件。 / Could not clean up the uninstaller. " + error.Message, error);
                        }
                    }
                    else
                    {
                        Relocation.Finish(directory);
                        launchDirectory = directory;
                    }
                    RecordAutomaticUpgrade(mode, options, installed.Version);
                }
                return code;
            };
            bool defaultDesktop = !options.SkipShortcuts && !options.SkipDesktop;
            if (options.Silent)
            {
                int code = perform(location, defaultDesktop, options.Purge);
                if (code != 0 && mode == SetupMode.Upgrade && options.Update && options.Run &&
                    Environment.GetEnvironmentVariable("HD2_UPDATE_PARENT") != null)
                    return Shell.Show(mode, location, installed.Version, Product.Version, defaultDesktop,
                        (p, d, purge) => Task.Run(() => perform(p, d, purge)), launch, code);
                if (code == 0 && options.Run && mode != SetupMode.Uninstall) launch();
                return code;
            }
            return Shell.Show(mode, location, installed.Version, Product.Version, defaultDesktop,
                (p, d, purge) => Task.Run(() => perform(p, d, purge)), mode == SetupMode.Uninstall ? null : launch);
        }

        // Only the new installer knows whether replacement actually succeeded.
        // Older clients already pass HD2_UPDATE_PARENT but have no notes cache.
        private static void RecordAutomaticUpgrade(SetupMode mode, Options options, string previous)
        {
            try
            {
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (string.IsNullOrEmpty(local)) return;
                string directory = Path.Combine(local, Product.Identifier, "updates");
                string pending = Path.Combine(directory, "pending-release.txt");
                int parent;
                Version from;
                if (mode == SetupMode.Upgrade && options.Silent && options.Update &&
                    int.TryParse(Environment.GetEnvironmentVariable("HD2_UPDATE_PARENT"), out parent) && parent > 0 &&
                    Version.TryParse(previous, out from) && from < new Version(Product.Version))
                {
                    Directory.CreateDirectory(directory);
                    File.WriteAllText(pending, Product.Version);
                }
                else if (File.Exists(pending)) File.Delete(pending);
            }
            // An optional notification must never turn a successful install into a failure.
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (System.Security.SecurityException) { }
        }

        internal static bool ResolveDirectory(string value, out string path)
        {
            path = (value ?? "").Trim().Replace('/', '\\');
            if (path.StartsWith(@"\\?\", StringComparison.Ordinal) || path.StartsWith(@"\\.\", StringComparison.Ordinal)
                || path.IndexOfAny(Path.GetInvalidPathChars()) >= 0 || path.IndexOfAny(new[] {'*','?'}) >= 0) return false;
            if (!(path.StartsWith(@"\\", StringComparison.Ordinal) ||
                (path.Length > 2 && char.IsLetter(path[0]) && path[1] == ':' && path[2] == '\\'))) return false;
            try {
                path = Path.GetFullPath(path).TrimEnd('\\');
                return !string.Equals(path, Path.GetPathRoot(path + "\\").TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
            }
            catch (ArgumentException) { return false; }
            catch (NotSupportedException) { return false; }
            catch (IOException) { return false; }
        }

        private static bool SameDirectory(string a, string b)
        {
            return ResolveDirectory(a, out a) && ResolveDirectory(b, out b) && string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        }

        private static int RunEngine(SetupMode mode, string directory, Options options, bool desktop, bool purge)
        {
            var temp = Path.Combine(Path.GetTempPath(), "hd2-setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temp);
            string payload = Path.Combine(temp, "engine.exe");
            try
            {
                var flags = new List<string> { "/S" };
                if (mode == SetupMode.Upgrade || options.Update) flags.Add("/UPDATE");
                if (mode == SetupMode.Uninstall)
                {
                    File.Copy(Path.Combine(directory, UninstallEngine), payload);
                    if (purge && !options.Update) flags.Add("/PURGE");
                    flags.Add("/KEEPSHELL");
                    flags.Add("_?=" + directory);
                }
                else
                {
                    using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("InstallEngine.exe"))
                    using (var output = new FileStream(payload, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        if (source == null) throw new InvalidDataException("InstallEngine.exe is missing.");
                        source.CopyTo(output);
                    }
                    if (options.SkipShortcuts) flags.Add("/NS");
                    if (!desktop && mode == SetupMode.Install) flags.Add("/NODESKTOP");
                    flags.Add("/D=" + directory);
                }
                // NSIS reads the directory from the raw tail, including spaces, without quotes.
                var start = new ProcessStartInfo(payload, string.Join(" ", flags)) {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = temp
                };
                using (var child = Process.Start(start))
                {
                    child.WaitForExit();
                    return child.ExitCode;
                }
            }
            finally
            {
                try { File.Delete(payload); Directory.Delete(temp); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }
}
