using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace Hd2.Setup
{
    internal static class RemovalCleanup
    {
        // Values travel in the child process environment, including paths containing
        // quotes, dollar signs or PowerShell metacharacters. The script is constant.
        private const string CleanupScript = @"
$ErrorActionPreference = 'Stop'
$path = [IO.Path]::GetFullPath($env:HD2_CLEAN_SHELL)
$dir = [IO.Path]::GetDirectoryName($path)
if ([IO.Path]::GetFileName($path) -ine 'uninstall.exe' -or
    [string]::IsNullOrEmpty($dir) -or $dir -eq [IO.Path]::GetPathRoot($dir)) { exit 1 }
try {
    $owner = [Diagnostics.Process]::GetProcessById([int]$env:HD2_CLEAN_PID)
} catch [ArgumentException] { $owner = $null }
if ($null -ne $owner) {
    try {
        if ($owner.StartTime.ToUniversalTime().Ticks -eq [long]$env:HD2_CLEAN_STARTED) {
            $owner.WaitForExit()
        }
    } catch [InvalidOperationException] {
        if (-not $owner.HasExited) { throw }
    } finally { $owner.Dispose() }
}
$lock = [Threading.Mutex]::new($false, $env:HD2_CLEAN_MUTEX)
$held = $false
try {
    try { $held = $lock.WaitOne() }
    catch [Threading.AbandonedMutexException] { $held = $true }
    $registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
        [Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryView]::Registry64)
    try {
        $installed = $registry.OpenSubKey($env:HD2_CLEAN_REGKEY)
        if ($null -ne $installed) { $installed.Dispose(); return }
    } finally { $registry.Dispose() }
    $parent = [IO.DirectoryInfo]::new($dir)
    while ($null -ne $parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { return }
        $parent = $parent.Parent
    }
    if (-not [IO.File]::Exists($path)) { return }
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { return }
    $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)) }
        finally { $sha.Dispose() }
    } finally { $stream.Dispose() }
    if ($digest -cne $env:HD2_CLEAN_DIGEST) { return }
    [IO.File]::Delete($path)
    try { [IO.Directory]::Delete($dir, $false) }
    catch [IO.IOException] { } # Another file in the install directory belongs to the user.
} finally {
    if ($held) { $lock.ReleaseMutex() }
    $lock.Dispose()
}";

        public static void AfterExit(string installedShell)
        {
            if (string.IsNullOrWhiteSpace(installedShell) || !Path.IsPathRooted(installedShell))
                throw new ArgumentException("Expected the installed uninstaller's absolute path.", "installedShell");

            string path = Path.GetFullPath(installedShell);
            string directory = Path.GetDirectoryName(path);
            if (!string.Equals(Path.GetFileName(path), "uninstall.exe", StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrEmpty(directory)
                || string.Equals(directory, Path.GetPathRoot(directory), StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Invalid installed uninstaller location.", "installedShell");

            string digest;
            using (var source = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var sha = SHA256.Create())
                digest = BitConverter.ToString(sha.ComputeHash(source));

            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoLogo -NoProfile -NonInteractive -EncodedCommand " +
                    Convert.ToBase64String(Encoding.Unicode.GetBytes(CleanupScript)),
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                WorkingDirectory = Environment.SystemDirectory
            };
            using (var current = Process.GetCurrentProcess())
            {
                start.EnvironmentVariables["HD2_CLEAN_PID"] = current.Id.ToString(CultureInfo.InvariantCulture);
                start.EnvironmentVariables["HD2_CLEAN_STARTED"] =
                    current.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture);
            }
            start.EnvironmentVariables["HD2_CLEAN_SHELL"] = path;
            start.EnvironmentVariables["HD2_CLEAN_DIGEST"] = digest;
            start.EnvironmentVariables["HD2_CLEAN_MUTEX"] = @"Local\Hd2.Setup." + Product.Identifier;
            start.EnvironmentVariables["HD2_CLEAN_REGKEY"] =
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Product.Name;
            using (var child = Process.Start(start))
            {
                if (child == null) throw new IOException("The uninstaller cleanup process could not start.");
            }
        }
    }
}
