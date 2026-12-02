using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class FocusExplorer {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    const uint SWP_NOMOVE = 0x0002;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_SHOWWINDOW = 0x0040;
    const int SW_RESTORE = 9;
    const int SW_SHOW = 5;
    const byte VK_MENU = 0x12; // Alt key
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;

    static string NormalizePath(string p) {
        try {
            return Path.GetFullPath(p).TrimEnd('\\', '/').ToLowerInvariant();
        } catch {
            return (p ?? "").TrimEnd('\\', '/').ToLowerInvariant();
        }
    }

    static IntPtr FindExplorerHwnd(string normFolder) {
        try {
            Type shellType = Type.GetTypeFromProgID("Shell.Application");
            if (shellType == null) return IntPtr.Zero;
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic windows = shell.Windows();
            int count = windows.Count;
            // Iterate backwards to prefer the most recently opened Explorer window
            for (int i = count - 1; i >= 0; i--) {
                try {
                    dynamic win = windows.Item(i);
                    if (win == null) continue;
                    string url = win.LocationURL as string;
                    if (string.IsNullOrEmpty(url)) continue;
                    Uri uri;
                    if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || !uri.IsFile) continue;
                    string winPath = NormalizePath(uri.LocalPath);
                    if (winPath == normFolder) {
                        long hwndVal = Convert.ToInt64(win.HWND);
                        return new IntPtr(hwndVal);
                    }
                } catch { }
            }
        } catch { }
        return IntPtr.Zero;
    }

    static void ForceForeground(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return;

        if (IsIconic(hwnd)) {
            ShowWindow(hwnd, SW_RESTORE);
        } else {
            ShowWindow(hwnd, SW_SHOW);
        }

        // Brief topmost toggle guarantees visual Z-order lift above Edge/Antigravity
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);

        // Attach to foreground thread input + Alt-key tap to satisfy Windows Focus Lock
        IntPtr fg = GetForegroundWindow();
        uint fgPid;
        uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
        uint curTid = GetCurrentThreadId();
        bool attached = false;

        try {
            if (fgTid != 0 && fgTid != curTid) {
                attached = AttachThreadInput(curTid, fgTid, true);
            }
            keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY, UIntPtr.Zero);
            keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, UIntPtr.Zero);
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SwitchToThisWindow(hwnd, true);
        } finally {
            if (attached) {
                AttachThreadInput(curTid, fgTid, false);
            }
        }
    }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length < 1 || string.IsNullOrWhiteSpace(args[0])) {
            Console.WriteLine("{\"ok\":false,\"error\":\"missing folder path\"}");
            return 1;
        }
        string targetFolder = NormalizePath(args[0]);
        IntPtr hwnd = IntPtr.Zero;

        // Poll up to 2.5s for newly spawned Explorer window/tab
        for (int attempt = 0; attempt < 25; attempt++) {
            hwnd = FindExplorerHwnd(targetFolder);
            if (hwnd != IntPtr.Zero) break;
            Thread.Sleep(100);
        }

        if (hwnd == IntPtr.Zero) {
            Console.WriteLine("{\"ok\":false,\"found\":false,\"foreground\":false}");
            return 2;
        }

        ForceForeground(hwnd);
        Thread.Sleep(120);
        IntPtr fgAfter = GetForegroundWindow();
        bool isFg = (fgAfter == hwnd);

        // One quick retry if first raise was racing Edge activation
        if (!isFg) {
            Thread.Sleep(180);
            ForceForeground(hwnd);
            Thread.Sleep(120);
            fgAfter = GetForegroundWindow();
            isFg = (fgAfter == hwnd);
        }

        Console.WriteLine(string.Format(
            "{{\"ok\":true,\"found\":true,\"hwnd\":{0},\"fgHwnd\":{1},\"foreground\":{2}}}",
            hwnd.ToInt64(),
            fgAfter.ToInt64(),
            isFg ? "true" : "false"
        ));
        return isFg ? 0 : 0;
    }
}
