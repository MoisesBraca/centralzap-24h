using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("CentralZap 24h")]
[assembly: AssemblyDescription("CentralZap 24h — Central Multi-WhatsApp para Portaria Remota")]
[assembly: AssemblyCompany("Fox Protege")]
[assembly: AssemblyProduct("CentralZap 24h")]
[assembly: AssemblyVersion("1.4.2.0")]
[assembly: AssemblyFileVersion("1.4.2.0")]

namespace CentralZap24hLauncher
{
    static class Program
    {
        private const string MutexName = "Local\\CentralZap24hWppSingleInstance";
        private const string RunRegKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string RunRegValue = "CentralZap24h";

        private static string _exeDir;
        private static string _dataDir;
        private static string _internalToken;
        private static int _port = 3456;
        private static Process _nodeProc;
        private static NotifyIcon _tray;
        private static bool _exiting;
        private static int _restarting;
        private static StreamWriter _logWriter;
        private static readonly object _logLock = new object();

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _exeDir = AppDomain.CurrentDomain.BaseDirectory;
            _dataDir = ResolveDataDir();
            _internalToken = GenerateInternalToken();
            SystemEvents.SessionEnding += OnSessionEnding;

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    int runningPort = ReadRunningPort();
                    OpenAppWindow("http://127.0.0.1:" + runningPort);
                    return;
                }

                _port = FindAvailablePort(3456);
                File.WriteAllText(Path.Combine(_dataDir, "port.txt"), _port.ToString());

                SetupTray();
                if (!StartNodeServer())
                {
                    Cleanup();
                    return;
                }

                // Wait for health in background, then open window
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    if (WaitForServer(30000))
                    {
                        StartTrayNotificationListener();
                        OpenAppWindow("http://127.0.0.1:" + _port);
                    }
                    else
                    {
                        ShowBalloon("CentralZap 24h", "O servidor demorou para responder. Verifique data\\server.log.", ToolTipIcon.Warning);
                    }
                });

                Application.Run();
                Cleanup();
            }
        }

        private static string GenerateInternalToken()
        {
            byte[] bytes = new byte[32];
            using (var rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(bytes);
            }
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private static string ResolveDataDir()
        {
            string portable = Path.Combine(_exeDir, "data");
            try
            {
                Directory.CreateDirectory(portable);
                string probe = Path.Combine(portable, ".write_test");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return portable;
            }
            catch
            {
                string localApp = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "CentralZap24h",
                    "data"
                );
                Directory.CreateDirectory(localApp);
                return localApp;
            }
        }

        private static int ReadRunningPort()
        {
            try
            {
                string p = Path.Combine(_dataDir, "port.txt");
                int port;
                if (File.Exists(p) && int.TryParse(File.ReadAllText(p).Trim(), out port))
                    return port;
            }
            catch { }
            return 3456;
        }

        private static int FindAvailablePort(int start)
        {
            for (int p = start; p < start + 40; p++)
            {
                try
                {
                    var listener = new TcpListener(IPAddress.Loopback, p);
                    listener.Start();
                    listener.Stop();
                    return p;
                }
                catch { }
            }
            return start;
        }

        private static void SetupTray()
        {
            Icon appIcon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            var menu = new ContextMenuStrip();

            var openApp = new ToolStripMenuItem("Abrir CentralZap 24h");
            openApp.Font = new Font(openApp.Font, FontStyle.Bold);
            openApp.Click += (s, e) => OpenAppWindow("http://127.0.0.1:" + _port);
            menu.Items.Add(openApp);

            var openBrowser = new ToolStripMenuItem("Abrir no Navegador Padrão");
            openBrowser.Click += (s, e) =>
            {
                try { Process.Start("http://127.0.0.1:" + _port); } catch { }
            };
            menu.Items.Add(openBrowser);

            var openData = new ToolStripMenuItem("Abrir Pasta de Dados (Backup / Logs)");
            openData.Click += (s, e) =>
            {
                try { Process.Start("explorer.exe", _dataDir); } catch { }
            };
            menu.Items.Add(openData);

            menu.Items.Add(new ToolStripSeparator());

            var autoStartItem = new ToolStripMenuItem("Iniciar junto com o Windows");
            autoStartItem.CheckOnClick = true;
            autoStartItem.Checked = IsAutoStartEnabled();
            autoStartItem.Click += (s, e) => SetAutoStart(autoStartItem.Checked);
            menu.Items.Add(autoStartItem);

            var shortcutItem = new ToolStripMenuItem("Criar Atalho na Área de Trabalho");
            shortcutItem.Click += (s, e) => CreateDesktopShortcut();
            menu.Items.Add(shortcutItem);

            var updateItem = new ToolStripMenuItem("Verificar Atualizações...");
            updateItem.Click += (s, e) => TriggerOpenUpdateModal();
            menu.Items.Add(updateItem);

            menu.Items.Add(new ToolStripSeparator());

            var restartItem = new ToolStripMenuItem("Reiniciar Servidor");
            restartItem.Click += (s, e) => RestartServer();
            menu.Items.Add(restartItem);

            var exitItem = new ToolStripMenuItem("Sair (Encerrar CentralZap 24h)");
            exitItem.Click += (s, e) =>
            {
                _exiting = true;
                StopNodeServer();
                Application.Exit();
            };
            menu.Items.Add(exitItem);

            _tray = new NotifyIcon
            {
                Icon = appIcon,
                Text = "CentralZap 24h (porta " + _port + ")",
                ContextMenuStrip = menu,
                Visible = true
            };
            _tray.DoubleClick += (s, e) => OpenAppWindow("http://127.0.0.1:" + _port);
            _tray.BalloonTipClicked += (s, e) => OpenAppWindow("http://127.0.0.1:" + _port);
        }

        private static void StartTrayNotificationListener()
        {
            var t = new Thread(() =>
            {
                while (!_exiting)
                {
                    try
                    {
                        var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/api/events?source=tray");
                        req.Headers["X-Internal-Token"] = _internalToken;
                        req.Timeout = Timeout.Infinite;
                        req.ReadWriteTimeout = Timeout.Infinite;
                        using (var resp = (HttpWebResponse)req.GetResponse())
                        using (var sr = new StreamReader(resp.GetResponseStream()))
                        {
                            string currentEvent = "";
                            string line;
                            while (!_exiting && (line = sr.ReadLine()) != null)
                            {
                                if (line.StartsWith("event:"))
                                {
                                    currentEvent = line.Substring(6).Trim();
                                }
                                else if (line.StartsWith("data:") && currentEvent == "tray-notify")
                                {
                                    string json = line.Substring(5).Trim();
                                    string title = ExtractJsonField(json, "title");
                                    string body = ExtractJsonField(json, "body");
                                    if (!string.IsNullOrEmpty(body))
                                    {
                                        ShowBalloon(string.IsNullOrEmpty(title) ? "Nova mensagem" : title, body, ToolTipIcon.Info);
                                    }
                                    currentEvent = "";
                                }
                                else if (line.StartsWith("data:") && currentEvent == "tray-exit-for-update")
                                {
                                    _exiting = true;
                                    ShowBalloon("CentralZap 24h", "Aplicando atualização... O sistema será reaberto em instantes.", ToolTipIcon.Info);
                                    ThreadPool.QueueUserWorkItem(__ =>
                                    {
                                        Thread.Sleep(300);
                                        StopNodeServer();
                                        try { Application.Exit(); } catch { }
                                    });
                                    return;
                                }
                            }
                        }
                    }
                    catch { }
                    Thread.Sleep(4000);
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        private static string ExtractJsonField(string json, string field)
        {
            string key = "\"" + field + "\":\"";
            int start = json.IndexOf(key);
            if (start < 0) return "";
            start += key.Length;
            var sb = new System.Text.StringBuilder();
            for (int i = start; i < json.Length; i++)
            {
                char c = json[i];
                if (c == '\\' && i + 1 < json.Length)
                {
                    char next = json[++i];
                    if (next == 'n') sb.Append(' ');
                    else if (next == '"' || next == '\\' || next == '/') sb.Append(next);
                }
                else if (c == '"') break;
                else sb.Append(c);
            }
            return sb.ToString();
        }

        private static bool StartNodeServer()
        {
            string bundledNode = Path.Combine(_exeDir, "runtime", "node.exe");
            string nodeExe = File.Exists(bundledNode) ? bundledNode : "node.exe";
            string serverJs = Path.Combine(_exeDir, "app", "src", "server.js");
            if (!File.Exists(serverJs))
            {
                serverJs = Path.Combine(_exeDir, "src", "server.js");
            }
            if (!File.Exists(serverJs))
            {
                MessageBox.Show(
                    "Arquivo do servidor não encontrado:\n" + serverJs,
                    "CentralZap 24h",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }

            try
            {
                EnsureLogWriter();
                WriteLog("=== Iniciando CentralZap 24h na porta " + _port + " ===");

                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "--no-warnings \"" + serverJs + "\"",
                    WorkingDirectory = Path.GetDirectoryName(Path.GetDirectoryName(serverJs)),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                psi.EnvironmentVariables["PORT"] = _port.ToString();
                psi.EnvironmentVariables["WPP_DATA_DIR"] = _dataDir;
                psi.EnvironmentVariables["WPP_INTERNAL_TOKEN"] = _internalToken;
                psi.EnvironmentVariables["WPP_INSTALL_DIR"] = _exeDir.TrimEnd('\\');
                psi.EnvironmentVariables["WPP_LAUNCHER_PID"] = Process.GetCurrentProcess().Id.ToString();

                _nodeProc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                _nodeProc.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) WriteLog(e.Data); };
                _nodeProc.ErrorDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) WriteLog("[ERR] " + e.Data); };
                _nodeProc.Exited += (s, e) =>
                {
                    WriteLog("Processo Node encerrado.");
                    if (!_exiting && Interlocked.CompareExchange(ref _restarting, 0, 0) == 0)
                    {
                        ShowBalloon("CentralZap 24h", "O servidor parou inesperadamente. Reiniciando...", ToolTipIcon.Warning);
                        KillOrphanTokenBrowsers();
                        Thread.Sleep(2500);
                        if (!_exiting) StartNodeServer();
                    }
                };

                _nodeProc.Start();
                _nodeProc.BeginOutputReadLine();
                _nodeProc.BeginErrorReadLine();
                return true;
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Não foi possível iniciar o servidor:\n" + ex.Message,
                    "CentralZap 24h",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }
        }

        private static void EnsureLogWriter()
        {
            lock (_logLock)
            {
                if (_logWriter != null) return;
                try
                {
                    string logPath = Path.Combine(_dataDir, "server.log");
                    try
                    {
                        var fi = new FileInfo(logPath);
                        if (fi.Exists && fi.Length > 5 * 1024 * 1024)
                        {
                            for (int i = 2; i >= 1; i--)
                            {
                                string src = logPath + "." + i;
                                string dst = logPath + "." + (i + 1);
                                if (File.Exists(src))
                                {
                                    if (File.Exists(dst)) File.Delete(dst);
                                    File.Move(src, dst);
                                }
                            }
                            string firstBak = logPath + ".1";
                            if (File.Exists(firstBak)) File.Delete(firstBak);
                            File.Move(logPath, firstBak);
                        }
                    }
                    catch { }
                    var fs = new FileStream(logPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
                    _logWriter = new StreamWriter(fs) { AutoFlush = true };
                }
                catch { }
            }
        }

        private static void RestartServer()
        {
            if (Interlocked.Exchange(ref _restarting, 1) == 1) return;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    StopNodeServer();
                    Thread.Sleep(400);
                    if (StartNodeServer() && WaitForServer(15000))
                    {
                        ShowBalloon("CentralZap 24h", "Servidor reiniciado com sucesso!", ToolTipIcon.Info);
                    }
                }
                finally
                {
                    Interlocked.Exchange(ref _restarting, 0);
                }
            });
        }

        private static void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            _exiting = true;
            StopNodeServer();
        }

        private static void KillOrphanTokenBrowsers()
        {
            try
            {
                if (string.IsNullOrEmpty(_dataDir)) return;
                string tokensPrefix = Path.Combine(_dataDir, "tokens") + "\\";
                string escaped = tokensPrefix.Replace("'", "''");
                string ps = "$t='" + escaped + "'; Get-CimInstance Win32_Process -Filter \"Name='chrome.exe' OR Name='msedge.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($t, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
                var proc = Process.Start(new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command \"" + ps.Replace("\"", "\\\"") + "\"",
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                if (proc != null)
                {
                    proc.WaitForExit(5000);
                    proc.Dispose();
                }
            }
            catch { }
        }

        private static void StopNodeServer()
        {
            if (_nodeProc != null)
            {
                try
                {
                    if (!_nodeProc.HasExited)
                    {
                        // Graceful shutdown so WPPConnect closes Chrome sessions cleanly
                        try
                        {
                            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/api/system/shutdown");
                            req.Method = "POST";
                            req.Headers["X-Internal-Token"] = _internalToken;
                            req.Timeout = 2500;
                            req.ContentLength = 0;
                            using (var resp = req.GetResponse()) { }
                        }
                        catch { }

                        if (!_nodeProc.WaitForExit(8000))
                        {
                            try { _nodeProc.Kill(); } catch { }
                        }
                    }
                }
                catch { }
                finally
                {
                    try { _nodeProc.Dispose(); } catch { }
                    _nodeProc = null;
                }
            }
            KillOrphanTokenBrowsers();
        }

        private static bool WaitForServer(int timeoutMs)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs && !_exiting)
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/api/health");
                    req.Timeout = 1000;
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    {
                        if (resp.StatusCode == HttpStatusCode.OK) return true;
                    }
                }
                catch { }
                Thread.Sleep(350);
            }
            return false;
        }

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);

        private static bool FocusExistingAppWindow()
        {
            IntPtr target = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len <= 0) return true;
                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.IndexOf("CentralZap 24h", StringComparison.OrdinalIgnoreCase) < 0) return true;
                if (title.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.IndexOf("Visual Studio", StringComparison.OrdinalIgnoreCase) >= 0) return true;

                var cls = new StringBuilder(128);
                GetClassName(hWnd, cls, cls.Capacity);
                bool hasBrowserSuffix =
                    title.EndsWith(" - Google Chrome", StringComparison.OrdinalIgnoreCase) ||
                    title.EndsWith(" - Microsoft Edge", StringComparison.OrdinalIgnoreCase) ||
                    title.IndexOf("Microsoft\u200b Edge", StringComparison.OrdinalIgnoreCase) >= 0;

                if (cls.ToString() == "Chrome_WidgetWin_1" && !hasBrowserSuffix)
                {
                    target = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (target == IntPtr.Zero) return false;
            try
            {
                ShowWindow(target, IsIconic(target) ? 9 : 5);
                BringWindowToTop(target);
                SetForegroundWindow(target);
                return true;
            }
            catch { return false; }
        }

        private static void OpenAppWindow(string url)
        {
            if (FocusExistingAppWindow()) return;
            string browser = FindAppBrowser();
            if (!string.IsNullOrEmpty(browser))
            {
                try
                {
                    string uiProfile = Path.Combine(_dataDir, "ui-window");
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

        private static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunRegKey, false))
                {
                    return key != null && key.GetValue(RunRegValue) != null;
                }
            }
            catch { return false; }
        }

        private static void SetAutoStart(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunRegKey, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue(RunRegValue, "\"" + Assembly.GetExecutingAssembly().Location + "\"");
                        key.DeleteValue("PortariaRemota", false);
                    }
                    else
                    {
                        key.DeleteValue(RunRegValue, false);
                        key.DeleteValue("PortariaRemota", false);
                    }
                }
                ShowBalloon("CentralZap 24h", enable ? "Início automático com o Windows ativado." : "Início automático desativado.", ToolTipIcon.Info);
            }
            catch { }
        }

        private static void TriggerOpenUpdateModal()
        {
            OpenAppWindow("http://127.0.0.1:" + _port);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    Thread.Sleep(500);
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/api/ui-open-update");
                    req.Method = "POST";
                    req.Headers["X-Internal-Token"] = _internalToken;
                    req.Timeout = 2500;
                    req.ContentLength = 0;
                    using (var resp = req.GetResponse()) { }
                }
                catch { }
            });
        }

        private static void CreateDesktopShortcut()
        {
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnk = Path.Combine(desktop, "CentralZap 24h.lnk");
                string exe = Assembly.GetExecutingAssembly().Location;
                string ps = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('" + lnk.Replace("'", "''") +
                            "');$s.TargetPath='" + exe.Replace("'", "''") +
                            "';$s.WorkingDirectory='" + _exeDir.TrimEnd('\\').Replace("'", "''") +
                            "';$s.IconLocation='" + exe.Replace("'", "''") + ",0';$s.Save()";
                Process.Start(new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -WindowStyle Hidden -Command \"" + ps + "\"",
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                ShowBalloon("CentralZap 24h", "Atalho criado na Área de Trabalho!", ToolTipIcon.Info);
            }
            catch { }
        }

        private static void ShowBalloon(string title, string text, ToolTipIcon icon)
        {
            try
            {
                if (_tray != null) _tray.ShowBalloonTip(3500, title, text, icon);
            }
            catch { }
        }

        private static void WriteLog(string line)
        {
            lock (_logLock)
            {
                try
                {
                    if (_logWriter != null)
                        _logWriter.WriteLine("[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + line);
                }
                catch { }
            }
        }

        private static void Cleanup()
        {
            _exiting = true;
            SystemEvents.SessionEnding -= OnSessionEnding;
            StopNodeServer();
            if (_tray != null)
            {
                _tray.Visible = false;
                _tray.Dispose();
            }
            lock (_logLock)
            {
                if (_logWriter != null) { try { _logWriter.Dispose(); } catch { } _logWriter = null; }
            }
        }
    }
}
