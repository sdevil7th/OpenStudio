// Current-user, disposable MSIX acceptance harness. Loaded by PowerShell Add-Type.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace OpenStudio.Qualification
{
    public static class VideoPackageActivation
    {
        // Exact v4 GUID in Guid.ToString("N") form used by test-video-msix.ps1.
        private const string Identity = @"OpenStudioVideoQA[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}";
        private const string Publisher = @"[0-9a-hjkmnp-tv-z]{13}";
        private static readonly Regex FullIdentity = new Regex(@"\A" + Identity + @"_(\d{1,5}(?:\.\d{1,5}){3})_x64__" + Publisher + @"\z", RegexOptions.CultureInvariant);
        private static readonly Regex AppIdentity = new Regex(@"\A" + Identity + "_" + Publisher + @"!OpenStudio\z", RegexOptions.CultureInvariant);

        // Leading vtable entries from the Windows SDK ShObjIdl_core.h.
        [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IApplicationActivationManager
        {
            [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,
                [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
        }

        [ComImport, Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c")]
        private class ActivationManager { }

        [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern SafeProcessHandle OpenProcess(uint access, bool inheritHandle, uint processId);
        [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern int GetPackageFullName(SafeProcessHandle process, ref uint length, [Out] StringBuilder name);

        public static void RequireTestPackage(string fullName)
        {
            Match match = FullIdentity.Match(fullName ?? "");
            Version version;
            if (!match.Success || !Version.TryParse(match.Groups[1].Value, out version)
                || version.Major > 65535 || version.Minor > 65535 || version.Build > 65535 || version.Revision > 65535)
                throw new ArgumentException("Expected the generated OpenStudio video QA package identity.", "fullName");
        }

        public static uint Launch(string appUserModelId, string args)
        {
            if (!AppIdentity.IsMatch(appUserModelId ?? "") || (args != null && args.IndexOf('\0') >= 0))
                throw new ArgumentException("Expected the disposable QA package's OpenStudio application ID and valid arguments.");
            var manager = (IApplicationActivationManager)new ActivationManager();
            try
            {
                uint pid;
                Marshal.ThrowExceptionForHR(manager.ActivateApplication(appUserModelId, args, 0, out pid));
                if (pid == 0) throw new InvalidOperationException("Windows did not return an activation process ID.");
                return pid;
            }
            finally { Marshal.ReleaseComObject(manager); }
        }

        public static string FullName(uint processId)
        {
            const uint QueryLimitedInformation = 0x1000;
            const int InsufficientBuffer = 122;
            using (var process = OpenProcess(QueryLimitedInformation, false, processId))
            {
                if (process.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
                uint length = 0;
                int result = GetPackageFullName(process, ref length, null);
                if (result != InsufficientBuffer) throw new Win32Exception(result);
                if (length < 2 || length > 1024) throw new InvalidOperationException("Unexpected package identity length.");
                var name = new StringBuilder((int)length);
                result = GetPackageFullName(process, ref length, name);
                if (result != 0) throw new Win32Exception(result);
                return name.ToString();
            }
        }

    }
}
