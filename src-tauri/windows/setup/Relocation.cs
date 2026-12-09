using System;
using System.IO;
using System.Linq;
using System.Reflection;
using Microsoft.Win32;

namespace Hd2.Setup
{
    internal static class Relocation
    {
        private const string Pending = "PreviousInstallLocation";
        private static readonly string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Product.Name;

        private static bool Within(string path, string parent)
        {
            return path.StartsWith(parent + "\\", StringComparison.OrdinalIgnoreCase);
        }

        private static void RejectLinks(string path)
        {
            for (var entry = new DirectoryInfo(path); entry != null; entry = entry.Parent)
                if (entry.Exists && (entry.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("迁移路径包含链接。 / Cannot relocate through a linked directory: " + entry.FullName);
        }

        public static void Check(string source, string destination)
        {
            if (!Program.ResolveDirectory(source, out source) || !Program.ResolveDirectory(destination, out destination)
                || string.Equals(source, destination, StringComparison.OrdinalIgnoreCase)
                || Within(source, destination) || Within(destination, source))
                throw new IOException("请选择与原安装目录分开的位置。 / Choose a separate installation folder.");
            RejectLinks(source);
            RejectLinks(destination);
        }

        // The engine records the old location only after copying the new payload.
        // Keep the marker on failure so a repair in the new directory can finish.
        public static void Finish(string destination)
        {
            using (var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (var reg = user.OpenSubKey(Key, true))
            {
                if (reg == null) return;
                var old = reg.GetValue(Pending) as string;
                if (string.IsNullOrEmpty(old)) return;
                var active = (reg.GetValue("InstallLocation") as string ?? "").Trim('"');
                if (!string.Equals(active, destination, StringComparison.OrdinalIgnoreCase)) return;
                Check(old, destination);
                using (var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("InstalledFiles.txt")))
                {
                    var files = reader.ReadToEnd().Split(new[] {'\n'}, StringSplitOptions.RemoveEmptyEntries);
                    var dirs = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var name in files)
                    {
                        var file = Path.GetFullPath(Path.Combine(old, name.Trim()));
                        if (!Within(file, old)) throw new InvalidDataException("Invalid package path.");
                        var parent = Path.GetDirectoryName(file);
                        RejectLinks(parent);
                        // Missing files are normal when upgrading from an older package or retrying.
                        if (File.Exists(file)) File.Delete(file);
                        for (var dir = parent; Within(dir, old); dir = Path.GetDirectoryName(dir)) dirs.Add(dir);
                    }
                    dirs.Add(old);
                    foreach (var dir in dirs.OrderByDescending(d => d.Length))
                        if (Directory.Exists(dir) && !Directory.EnumerateFileSystemEntries(dir).Any())
                            Directory.Delete(dir, false);
                }
                reg.DeleteValue(Pending, false);
            }
        }
    }
}
