using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Media;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace WppToastPopup
{
    static class NativeWindowHelper
    {
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        private const int SW_SHOW = 5;
        private const int SW_RESTORE = 9;

        public static bool FocusAppWindow(IntPtr selfHandle)
        {
            IntPtr exactApp = IntPtr.Zero;
            IntPtr fallbackMatch = IntPtr.Zero;

            EnumWindows((hWnd, lParam) =>
            {
                if (hWnd == selfHandle || !IsWindowVisible(hWnd)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len <= 0) return true;

                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.IndexOf("CentralZap 24h", StringComparison.OrdinalIgnoreCase) < 0)
                    return true;

                // Ignore code editors / IDEs that might have project files open
                if (title.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.IndexOf("Visual Studio", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;

                var cls = new StringBuilder(128);
                GetClassName(hWnd, cls, cls.Capacity);
                string className = cls.ToString();

                bool hasBrowserSuffix =
                    title.EndsWith(" - Google Chrome", StringComparison.OrdinalIgnoreCase) ||
                    title.EndsWith(" - Microsoft Edge", StringComparison.OrdinalIgnoreCase) ||
                    title.IndexOf("Microsoft\u200b Edge", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.EndsWith(" - Brave", StringComparison.OrdinalIgnoreCase) ||
                    title.EndsWith(" - Opera", StringComparison.OrdinalIgnoreCase) ||
                    title.EndsWith(" - Mozilla Firefox", StringComparison.OrdinalIgnoreCase);

                if (className == "Chrome_WidgetWin_1" && !hasBrowserSuffix)
                {
                    exactApp = hWnd;
                    return false; // Found the native --app= window!
                }

                if (fallbackMatch == IntPtr.Zero)
                    fallbackMatch = hWnd;

                return true;
            }, IntPtr.Zero);

            IntPtr target = exactApp != IntPtr.Zero ? exactApp : fallbackMatch;
            if (target == IntPtr.Zero) return false;

            try
            {
                if (IsIconic(target))
                    ShowWindow(target, SW_RESTORE);
                else
                    ShowWindow(target, SW_SHOW);

                IntPtr fg = GetForegroundWindow();
                uint dummy;
                uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
                uint targetThread = GetWindowThreadProcessId(target, out dummy);
                uint curThread = GetCurrentThreadId();

                if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, true);
                if (targetThread != 0 && targetThread != curThread) AttachThreadInput(curThread, targetThread, true);

                BringWindowToTop(target);
                SetForegroundWindow(target);

                if (targetThread != 0 && targetThread != curThread) AttachThreadInput(curThread, targetThread, false);
                if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, false);
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static void OpenNativeAppWindow(string url, string dataDir)
        {
            string browser = FindAppBrowser();
            if (!string.IsNullOrEmpty(browser))
            {
                try
                {
                    string baseData = !string.IsNullOrEmpty(dataDir)
                        ? dataDir
                        : Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "CentralZap24h",
                            "data"
                        );
                    string uiProfile = Path.Combine(baseData, "ui-window");
                    Directory.CreateDirectory(uiProfile);
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = browser,
                        Arguments = "--app=\"" + url + "\" --user-data-dir=\"" + uiProfile + "\" --window-size=1360,820",
                        UseShellExecute = false
                    });
                    return;
                }
                catch { }
            }
            try { Process.Start(url); } catch { }
        }

        private static string FindAppBrowser()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pfx86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates =
            {
                Path.Combine(pf, "Google\\Chrome\\Application\\chrome.exe"),
                Path.Combine(pfx86, "Google\\Chrome\\Application\\chrome.exe"),
                Path.Combine(local, "Google\\Chrome\\Application\\chrome.exe"),
                Path.Combine(pfx86, "Microsoft\\Edge\\Application\\msedge.exe"),
                Path.Combine(pf, "Microsoft\\Edge\\Application\\msedge.exe")
            };

            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }
    }

    class ToastForm : Form
    {
        private readonly string _title;
        private readonly string _subtitle;
        private readonly string _body;
        private readonly string _imagePath;
        private readonly string _clickUrl;
        private readonly string _ticketId;
        private readonly string _dataDir;
        private readonly string _internalToken;
        private readonly bool _isEmergency;
        private readonly int _slot;
        private Image _avatar;
        private Rectangle _closeRect;
        private System.Windows.Forms.Timer _closeTimer;
        private bool _hovering;

        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_TOPMOST = 0x00000008;

        public ToastForm(string title, string subtitle, string body, string imagePath, string clickUrl, string ticketId, string dataDir, string internalToken, int slot)
        {
            _title = string.IsNullOrEmpty(title) ? "Nova mensagem" : title;
            _subtitle = subtitle ?? "";
            _body = string.IsNullOrEmpty(body) ? "[Nova mensagem]" : body;
            _imagePath = imagePath ?? "";
            _clickUrl = clickUrl ?? "http://127.0.0.1:3456";
            _ticketId = ticketId ?? "";
            _dataDir = dataDir ?? "";
            _internalToken = internalToken ?? "";
            _isEmergency = _title.Contains("EMERG") || _title.Contains("🚨");
            _slot = slot;

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            DoubleBuffered = true;
            Width = 365;
            Height = 96;
            BackColor = Color.FromArgb(27, 40, 48);
            Cursor = Cursors.Hand;

            var area = Screen.PrimaryScreen.WorkingArea;
            Left = area.Right - Width - 16;
            Top = area.Bottom - Height - 16 - (_slot * (Height + 10));
            _closeRect = new Rectangle(Width - 28, 8, 20, 20);

            using (var gp = RoundedRect(new Rectangle(0, 0, Width, Height), 12))
            {
                Region = new Region(gp);
            }

            if (!string.IsNullOrEmpty(_imagePath) && File.Exists(_imagePath))
            {
                try
                {
                    using (var fs = new FileStream(_imagePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                    {
                        _avatar = Image.FromStream(fs);
                    }
                }
                catch { }
            }

            MouseEnter += (s, e) => { _hovering = true; BackColor = Color.FromArgb(35, 51, 61); Invalidate(); };
            MouseLeave += (s, e) => { _hovering = false; BackColor = Color.FromArgb(27, 40, 48); Invalidate(); };
            MouseClick += OnToastClick;

            _closeTimer = new System.Windows.Forms.Timer { Interval = 6500 };
            _closeTimer.Tick += (s, e) =>
            {
                if (_hovering) return;
                _closeTimer.Stop();
                Close();
            };
            _closeTimer.Start();

            try { SystemSounds.Asterisk.Play(); } catch { }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
                return cp;
            }
        }

        private void NotifyServerOpenTicket()
        {
            if (string.IsNullOrEmpty(_ticketId) || string.IsNullOrEmpty(_clickUrl)) return;
            try
            {
                string endpoint = _clickUrl.TrimEnd('/') + "/api/ui-open-ticket";
                byte[] payload = Encoding.UTF8.GetBytes("{\"ticketId\":" + _ticketId + "}");
                var req = (HttpWebRequest)WebRequest.Create(endpoint);
                req.Method = "POST";
                req.ContentType = "application/json";
                if (!string.IsNullOrEmpty(_internalToken))
                    req.Headers["X-Internal-Token"] = _internalToken;
                req.Timeout = 1500;
                req.ContentLength = payload.Length;
                using (var st = req.GetRequestStream()) st.Write(payload, 0, payload.Length);
                using (var resp = req.GetResponse()) { }
            }
            catch { }
        }

        private void OnToastClick(object sender, MouseEventArgs e)
        {
            if (_closeRect.Contains(e.Location))
            {
                Close();
                return;
            }

            try
            {
                bool focused = NativeWindowHelper.FocusAppWindow(this.Handle);
                if (focused)
                {
                    NotifyServerOpenTicket();
                }
                else if (!string.IsNullOrEmpty(_clickUrl))
                {
                    string targetUrl = _clickUrl;
                    if (!string.IsNullOrEmpty(_ticketId))
                    {
                        targetUrl = _clickUrl.TrimEnd('/') + "/?ticket=" + Uri.EscapeDataString(_ticketId);
                    }
                    NativeWindowHelper.OpenNativeAppWindow(targetUrl, _dataDir);
                }
            }
            catch { }
            Close();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            Color bg = _isEmergency ? Color.FromArgb(52, 22, 28) : BackColor;
            using (var bgBrush = new SolidBrush(bg))
                g.FillRectangle(bgBrush, ClientRectangle);

            Color accent = _isEmergency ? Color.FromArgb(241, 92, 109) : Color.FromArgb(37, 211, 102);
            using (var accBrush = new SolidBrush(accent))
                g.FillRectangle(accBrush, 0, 0, 5, Height);

            using (var pen = new Pen(Color.FromArgb(52, 70, 80), 1))
                g.DrawPath(pen, RoundedRect(new Rectangle(0, 0, Width - 1, Height - 1), 12));

            var avRect = new Rectangle(16, 22, 50, 50);
            if (_avatar != null)
            {
                var state = g.Save();
                using (var clip = new GraphicsPath())
                {
                    clip.AddEllipse(avRect);
                    g.SetClip(clip);
                    g.DrawImage(_avatar, avRect);
                }
                g.Restore(state);
            }
            else
            {
                using (var b = new SolidBrush(accent))
                    g.FillEllipse(b, avRect);
                string init = _title.Length > 0 ? _title.Substring(0, 1).ToUpper() : "C";
                using (var f = new Font("Segoe UI", 16f, FontStyle.Bold))
                using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                using (var tb = new SolidBrush(Color.FromArgb(17, 27, 33)))
                    g.DrawString(init, f, tb, avRect, sf);
            }

            int textX = 78;
            int textW = Width - textX - 30;

            using (var sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
            using (var titleFont = new Font("Segoe UI", 10.5f, FontStyle.Bold))
            using (var subFont = new Font("Segoe UI", 8.5f, FontStyle.Bold))
            using (var bodyFont = new Font("Segoe UI", 9.2f, FontStyle.Regular))
            using (var whiteBrush = new SolidBrush(Color.FromArgb(238, 242, 245)))
            using (var greenBrush = new SolidBrush(accent))
            using (var bodyBrush = new SolidBrush(Color.FromArgb(209, 215, 219)))
            {
                g.DrawString(_title, titleFont, whiteBrush, new RectangleF(textX, 12, textW, 20), sf);
                g.DrawString(_subtitle, subFont, greenBrush, new RectangleF(textX, 32, textW, 17), sf);
                var bodySf = new StringFormat { Trimming = StringTrimming.EllipsisWord };
                g.DrawString(_body, bodyFont, bodyBrush, new RectangleF(textX, 50, textW + 12, 36), bodySf);
            }

            using (var xFont = new Font("Segoe UI", 9.5f, FontStyle.Bold))
            using (var xBrush = new SolidBrush(Color.FromArgb(139, 156, 167)))
            using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.DrawString("✕", xFont, xBrush, _closeRect, sf);
            }
        }

        private static GraphicsPath RoundedRect(Rectangle b, int r)
        {
            int d = r * 2;
            var p = new GraphicsPath();
            p.AddArc(b.X, b.Y, d, d, 180, 90);
            p.AddArc(b.Right - d, b.Y, d, d, 270, 90);
            p.AddArc(b.Right - d, b.Bottom - d, d, d, 0, 90);
            p.AddArc(b.X, b.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_avatar != null) _avatar.Dispose();
                if (_closeTimer != null) _closeTimer.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    static class Program
    {
        private static string Decode(string b64)
        {
            if (string.IsNullOrEmpty(b64)) return "";
            try { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
            catch { return b64; }
        }

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string title = args.Length > 0 ? Decode(args[0]) : "Nova mensagem";
            string subtitle = args.Length > 1 ? Decode(args[1]) : "CentralZap 24h • WhatsApp";
            string body = args.Length > 2 ? Decode(args[2]) : "Você recebeu uma nova mensagem.";
            string img = args.Length > 3 ? Decode(args[3]) : "";
            string url = args.Length > 4 ? Decode(args[4]) : "http://127.0.0.1:3456";
            string ticketId = args.Length > 5 ? Decode(args[5]) : "";
            string dataDir = args.Length > 6 ? Decode(args[6]) : "";
            string internalToken = args.Length > 7 ? Decode(args[7]) : "";

            Mutex slotMutex = null;
            int slot = 0;
            for (int i = 0; i < 4; i++)
            {
                bool created;
                var m = new Mutex(true, "Local\\WppToastSlot_" + i, out created);
                if (created)
                {
                    slotMutex = m;
                    slot = i;
                    break;
                }
                m.Dispose();
            }

            try
            {
                Application.Run(new ToastForm(title, subtitle, body, img, url, ticketId, dataDir, internalToken, slot));
            }
            finally
            {
                if (slotMutex != null)
                {
                    try { slotMutex.ReleaseMutex(); } catch { }
                    slotMutex.Dispose();
                }
            }
        }
    }
}
