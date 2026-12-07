using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.Http;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Voxloom")]
[assembly: AssemblyProduct("Voxloom")]
[assembly: AssemblyDescription("Local voice studio for Windows")]
[assembly: AssemblyVersion(AppPaths.Version + ".0")]
[assembly: AssemblyFileVersion(AppPaths.Version + ".0")]

internal static class EntryPoint
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool created;
        using (var instance = new System.Threading.Mutex(true, "Local\\VoxloomVoiceStudio", out created))
        {
            if (!created)
            {
                MessageBox.Show("Voxloom is already running.", "Voxloom");
                return;
            }
            Application.Run(new StudioWindow());
        }
    }
}

internal sealed class StudioWindow : Form
{
    private readonly Label status = new Label();
    private readonly Button retry = new Button();
    private Process engine;
    private Control view;
    private bool closing;
    private bool releaseBuild;
    private string appRoot;
    private string logPath;

    public StudioWindow()
    {
        Text = "Voxloom";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        Size = new Size(1240, 850);
        MinimumSize = new Size(390, 420);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(248, 247, 242);
        status.Dock = DockStyle.Fill;
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.ForeColor = Color.FromArgb(33, 60, 48);
        status.Font = new Font("Segoe UI", 15);
        status.Padding = new Padding(28);
        retry.Dock = DockStyle.Bottom;
        retry.Height = 48;
        retry.BackColor = Color.FromArgb(33, 60, 48);
        retry.ForeColor = Color.White;
        retry.FlatStyle = FlatStyle.Flat;
        retry.Text = "Try again";
        retry.Visible = false;
        retry.Click += async (sender, args) => await StartEngine();
        Controls.Add(status);
        Controls.Add(retry);
        Shown += async (sender, args) => await StartEngine();
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        closing = true;
        if (view != null) view.Dispose();
        StopEngine();
        base.OnFormClosing(args);
    }

    private void StopEngine()
    {
        var child = engine;
        engine = null;
        if (child == null) return;
        try { if (!child.HasExited) child.Kill(); }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
        child.Dispose();
    }

    private static string FindRoot()
    {
        var path = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
        for (int level = 0; path != null && level < 4; level++, path = path.Parent)
            if (File.Exists(Path.Combine(path.FullName, "desktop", "server.py"))) return path.FullName;
        throw new IOException("The local voice engine could not be found. Download Voxloom.exe again from Releases.");
    }

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try { return ((IPEndPoint)listener.LocalEndpoint).Port; }
        finally { listener.Stop(); }
    }

    private async Task StartEngine()
    {
        retry.Visible = false;
        status.Visible = true;
        status.Text = "Opening Voxloom…";
        if (view != null) { view.Dispose(); view = null; }
        StopEngine();
        try
        {
            if (appRoot == null)
            {
                string installed = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "engine");
                if (File.Exists(Path.Combine(installed, "desktop", "server.py")))
                {
                    appRoot = installed;
                }
                else
                {
                    var progress = new Progress<int>(percent =>
                    {
                        if (!closing) status.Text = "Preparing Voxloom… " + percent + "%\nSetting up the local voice engine for first use.";
                    });
                    appRoot = await Task.Run(() => AppBundle.Prepare(Application.ExecutablePath, progress));
                }
                releaseBuild = appRoot != null;
                if (releaseBuild) AppBundle.RegisterWebViewAssemblies(appRoot);
                else appRoot = FindRoot();
            }
            if (closing) return;
            status.Text = "Starting the local voice engine…";
            string root = appRoot;
            string runtime = Path.Combine(root, "runtime");
            string local = AppPaths.DataDirectory;
            Directory.CreateDirectory(local);
            logPath = Path.Combine(local, "engine.log");
            File.WriteAllText(logPath, "");
            string token = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
            string port = FreePort().ToString();
            string origin = "http://127.0.0.1:" + port;
            var config = new ProcessStartInfo {
                FileName = Path.Combine(runtime, "python", "python.exe"),
                Arguments = "-u \"" + Path.Combine(root, "desktop", "server.py") + "\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            config.EnvironmentVariables["VOXLOOM_PORT"] = port;
            config.EnvironmentVariables["VOXLOOM_TOKEN"] = token;
            using (var host = Process.GetCurrentProcess())
                config.EnvironmentVariables["VOXLOOM_PARENT_PID"] = host.Id.ToString();
            config.EnvironmentVariables["VOXLOOM_DATA"] = releaseBuild ? local : Path.Combine(runtime, "voxloom-data");
            config.EnvironmentVariables["PYTHONNOUSERSITE"] = "1";
            config.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"] = "1";
            config.EnvironmentVariables["PYTHONPATH"] = Path.Combine(runtime, "chatterbox-env", "Lib", "site-packages") + ";" + Path.Combine(runtime, "chatterbox-source", "src");
            engine = new Process { StartInfo = config };
            engine.OutputDataReceived += (sender, args) => AppendLog(args.Data);
            engine.ErrorDataReceived += (sender, args) => AppendLog(args.Data);
            engine.Start();
            engine.BeginOutputReadLine();
            engine.BeginErrorReadLine();
            await WaitForEngine(origin);
            if (closing) return;
            await AttachBrowser(origin, token, local);
            if (closing) return;
            status.Visible = false;
            var running = engine;
            running.SynchronizingObject = this;
            running.Exited += (sender, args) => {
                if (engine == running) ShowFailure("The local voice engine closed. Restart it below.");
            };
            running.EnableRaisingEvents = true;
        }
        catch (Exception error)
        {
            if (closing) return;
            AppendLog(error.ToString());
            StopEngine();
            ShowFailure("Voxloom couldn't start.\n" + error.Message);
        }
    }

    // Resolve the WebView2 SDK after the installed or embedded engine is available.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private async Task AttachBrowser(string origin, string token, string local)
    {
        if (releaseBuild) CoreWebView2Environment.SetLoaderDllFolderPath(appRoot);
        var browserView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        view = browserView;
        Controls.Add(browserView);
        browserView.BringToFront();
        var browser = await CoreWebView2Environment.CreateAsync(null, Path.Combine(local, "WebView"));
        if (closing) return;
        await browserView.EnsureCoreWebView2Async(browser);
        if (closing) return;
        browserView.CoreWebView2.Settings.AreDevToolsEnabled = false;
        browserView.CoreWebView2.Settings.IsStatusBarEnabled = false;
        browserView.CoreWebView2.NavigationStarting += (_, args) =>
        {
            if (!args.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) args.Cancel = true;
        };
        browserView.CoreWebView2.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            Uri link;
            if (Uri.TryCreate(args.Uri, UriKind.Absolute, out link) && link.Scheme == "https" &&
                link.Host == "huggingface.co" && link.AbsolutePath.StartsWith("/ResembleAI/", StringComparison.Ordinal))
                Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true });
        };
        browserView.CoreWebView2.ProcessFailed += (_, args) =>
        {
            if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                ShowFailure("The display process closed. Restart the studio below.");
        };
        await browserView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.voxloomToken='" + token + "';");
        browserView.Source = new Uri(origin);
    }

    private async Task WaitForEngine(string origin)
    {
        using (var http = new HttpClient(new HttpClientHandler { UseProxy = false }))
        {
            http.Timeout = TimeSpan.FromSeconds(2);
            for (int attempt = 0; attempt < 60 && !closing; attempt++)
            {
                if (engine.HasExited) throw new IOException("The local engine exited during startup. See the engine log.");
                try
                {
                    string reply = await http.GetStringAsync(origin + "/health");
                    if (reply.Contains("\"app\":\"Voxloom\"")) return;
                }
                catch (HttpRequestException) { }
                catch (TaskCanceledException) { }
                await Task.Delay(300);
            }
        }
        if (!closing) throw new IOException("The local engine took too long to start.");
    }

    private void ShowFailure(string message)
    {
        if (closing) return;
        if (view != null) view.Visible = false;
        status.Text = message;
        status.Visible = true;
        retry.Visible = true;
    }

    private readonly object logLock = new object();
    private void AppendLog(string line)
    {
        if (line == null || logPath == null) return;
        lock (logLock)
        {
            try { File.AppendAllText(logPath, line + Environment.NewLine); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
