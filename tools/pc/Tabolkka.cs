// 타볼까 PC판 (2026-12-18 사용자 "exe 파일은 못 만드나?", "인터넷 없이도 열리게").
// 옆 폴더 web\ 에 든 웹 화면·자료(deploy.ps1 이 만든 pages\dist 복사본)를 이 컴퓨터 안(127.0.0.1)에서 열어 줌 → 인터넷이 없어도 화면과 자료(정류장·노선·시간표·길찾기 조각)가 열림.
// - 실시간 정보(/w/ 등 서버 길)는 인터넷이 되면 타볼까 서버로 이어 주고, 안 되면 503
// - 브이월드 지도 그림(/vw/)은 한 번 본 것을 %LOCALAPPDATA%\Tabolkka\tiles 에 저장 → 다음엔 인터넷 없이도 그 지역 지도가 보임
// - 창은 Edge 앱 모드(주소창 없음), 자기 전용 프로필(%LOCALAPPDATA%\Tabolkka\edge). Edge 창이 모두 닫히면 이 프로그램도 끝남
// Windows 기본 .NET Framework 4 의 csc.exe 로 빌드 (tools\pc\build_pc.ps1). C# 5 문법만 씀.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("타볼까")]
[assembly: System.Reflection.AssemblyProduct("타볼까")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

static class Tabolkka
{
    const string Remote = "https://tabolkka.pages.dev";
    const string VWorld = "https://api.vworld.kr";
    static readonly string[] ServerPaths = { "/w/", "/log/", "/appshape/", "/h/", "/dg/", "/health" };
    static string webRoot, appData, tileDir, profileDir;

    [STAThread]
    static void Main()
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
        string exeDir = AppDomain.CurrentDomain.BaseDirectory;
        webRoot = Path.Combine(exeDir, "web");
        appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Tabolkka");
        tileDir = Path.Combine(appData, "tiles");
        profileDir = Path.Combine(appData, "edge");
        Directory.CreateDirectory(tileDir);
        Directory.CreateDirectory(profileDir);
        if (!File.Exists(Path.Combine(webRoot, "index.html")))
        {
            MessageBox.Show("타볼까 화면 파일(web 폴더)을 찾지 못했어요.\n타볼까.exe 와 web 폴더를 같은 곳에 두세요.", "타볼까");
            return;
        }

        bool first;
        using (var mutex = new Mutex(true, "Tabolkka.PC.Server", out first))
        {
            int port = first ? StartServer() : ReadPort();
            if (port <= 0) { MessageBox.Show("타볼까를 열지 못했어요 (이 컴퓨터 안 연결 실패).", "타볼까"); return; }
            if (first) File.WriteAllText(Path.Combine(appData, "port.txt"), port.ToString());
            string url = "http://127.0.0.1:" + port + "/";
            string edge = FindEdge();
            if (edge == null)
            {
                Process.Start(url);
                if (first) MessageBox.Show("브라우저에서 타볼까를 열었어요.\n이 창의 확인을 누르면 타볼까가 닫혀요.", "타볼까");
                return;
            }
            var psi = new ProcessStartInfo(edge, "--app=" + url + " --user-data-dir=\"" + profileDir + "\" --no-first-run --window-size=1200,860");
            psi.UseShellExecute = false;
            Process.Start(psi);
            if (!first) return;
            // Edge 창(우리 프로필)이 모두 닫히면 끝
            Thread.Sleep(8000);
            int empty = 0;
            while (empty < 2)
            {
                Thread.Sleep(3000);
                empty = EdgeRunning() ? 0 : empty + 1;
            }
        }
    }

    static string FindEdge()
    {
        foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) })
        {
            if (string.IsNullOrEmpty(root)) continue;
            string p = Path.Combine(root, @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(p)) return p;
        }
        return null;
    }

    static bool EdgeRunning()
    {
        try
        {
            using (var q = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE Name = 'msedge.exe'"))
                foreach (ManagementObject o in q.Get())
                {
                    var cl = o["CommandLine"] as string;
                    if (cl != null && cl.IndexOf(profileDir, StringComparison.OrdinalIgnoreCase) >= 0) return true;
                }
        }
        catch { return true; }
        return false;
    }

    static int ReadPort()
    {
        try { return int.Parse(File.ReadAllText(Path.Combine(appData, "port.txt")).Trim()); } catch { return 0; }
    }

    /** 같은 주소(포트)여야 즐겨찾기·설정(브라우저 저장소)이 이어지므로 정해 둔 번호부터 */
    static int StartServer()
    {
        for (int port = 47615; port < 47635; port++)
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, port);
                l.Start();
                var t = new Thread(() => Accept(l));
                t.IsBackground = true;
                t.Start();
                return port;
            }
            catch (SocketException) { }
        }
        return 0;
    }

    static void Accept(TcpListener l)
    {
        while (true)
        {
            TcpClient c;
            try { c = l.AcceptTcpClient(); } catch { return; }
            ThreadPool.QueueUserWorkItem(_ => { try { Handle(c); } catch { } finally { c.Close(); } });
        }
    }

    class Req { public string Method, Path, Query; public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase); public byte[] Body = new byte[0]; }

    static Req Read(Stream s)
    {
        var head = new MemoryStream();
        int b, m = 0;
        while ((b = s.ReadByte()) >= 0)
        {
            head.WriteByte((byte)b);
            m = (b == '\r' || b == '\n') ? m + 1 : 0;
            if (m == 4 || head.Length > 65536) break;
        }
        var lines = Encoding.ASCII.GetString(head.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
        var first = lines[0].Split(' ');
        if (first.Length < 2) return null;
        var r = new Req { Method = first[0] };
        int qi = first[1].IndexOf('?');
        r.Path = qi >= 0 ? first[1].Substring(0, qi) : first[1];
        r.Query = qi >= 0 ? first[1].Substring(qi) : "";
        for (int i = 1; i < lines.Length; i++)
        {
            int k = lines[i].IndexOf(':');
            if (k > 0) r.Headers[lines[i].Substring(0, k).Trim()] = lines[i].Substring(k + 1).Trim();
        }
        string cl;
        if (r.Headers.TryGetValue("Content-Length", out cl))
        {
            int n = int.Parse(cl), got = 0;
            r.Body = new byte[n];
            while (got < n) { int x = s.Read(r.Body, got, n - got); if (x <= 0) break; got += x; }
        }
        return r;
    }

    static void Send(Stream s, int code, string type, byte[] body, string extra)
    {
        string head = "HTTP/1.1 " + code + " " + (code == 200 ? "OK" : "Error") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length +
            "\r\nConnection: close\r\nCache-Control: no-cache\r\n" + (extra ?? "") + "\r\n";
        var h = Encoding.ASCII.GetBytes(head);
        s.Write(h, 0, h.Length);
        s.Write(body, 0, body.Length);
    }

    static void Handle(TcpClient c)
    {
        var s = c.GetStream();
        var r = Read(s);
        if (r == null) return;
        string path = Uri.UnescapeDataString(r.Path);
        foreach (var p in ServerPaths)
            if (path.StartsWith(p) || path == p.TrimEnd('/')) { Proxy(s, r, Remote + r.Path + r.Query); return; }
        if (path.StartsWith("/vw/")) { Tile(s, r); return; }
        ServeFile(s, path);
    }

    static void ServeFile(Stream s, string path)
    {
        if (path == "/" || path == "") path = "/index.html";
        string full = Path.GetFullPath(Path.Combine(webRoot, path.TrimStart('/').Replace('/', '\\')));
        if (!full.StartsWith(webRoot, StringComparison.OrdinalIgnoreCase)) { Send(s, 403, "text/plain", new byte[0], null); return; }
        if (Directory.Exists(full)) full = Path.Combine(full, "index.html");
        if (!File.Exists(full))
        {
            // 확장자 없는 길(화면 안의 주소)은 첫 화면, 없는 파일은 404
            if (Path.GetExtension(full) == "") full = Path.Combine(webRoot, "index.html");
            else { Send(s, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("없음"), null); return; }
        }
        byte[] body = File.ReadAllBytes(full);
        if (path == "/config.js")
            body = Concat(body, Encoding.UTF8.GetBytes("\nwindow.TABOLKKA_LOCAL = true;\n"));
        Send(s, 200, TypeOf(full), body, null);
    }

    static byte[] Concat(byte[] a, byte[] b) { var o = new byte[a.Length + b.Length]; Buffer.BlockCopy(a, 0, o, 0, a.Length); Buffer.BlockCopy(b, 0, o, a.Length, b.Length); return o; }

    static string TypeOf(string f)
    {
        switch (Path.GetExtension(f).ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": case ".mjs": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": case ".webmanifest": return "application/json; charset=utf-8";
            case ".tsv": case ".csv": case ".txt": return "text/plain; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": case ".jpeg": return "image/jpeg";
            case ".webp": return "image/webp";
            case ".ico": return "image/x-icon";
            case ".woff2": return "font/woff2";
            case ".xml": return "application/xml";
            default: return "application/octet-stream";
        }
    }

    /** 인터넷 너머로 이어 주기. 안 되면 503 (화면은 "인터넷 연결" 안내를 띄움) */
    static void Proxy(Stream s, Req r, string url)
    {
        try
        {
            var q = (HttpWebRequest)WebRequest.Create(url);
            q.Method = r.Method;
            q.Timeout = 15000;
            q.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            q.UserAgent = "Tabolkka-PC/1.0";
            string v;
            if (r.Headers.TryGetValue("Accept", out v)) q.Accept = v;
            if (r.Body.Length > 0 || r.Method == "POST")
            {
                if (r.Headers.TryGetValue("Content-Type", out v)) q.ContentType = v;
                using (var o = q.GetRequestStream()) o.Write(r.Body, 0, r.Body.Length);
            }
            HttpWebResponse res;
            try { res = (HttpWebResponse)q.GetResponse(); }
            catch (WebException e) { res = e.Response as HttpWebResponse; if (res == null) throw; }
            using (res)
            using (var ms = new MemoryStream())
            {
                res.GetResponseStream().CopyTo(ms);
                Send(s, (int)res.StatusCode, res.ContentType ?? "application/octet-stream", ms.ToArray(), null);
            }
        }
        catch
        {
            Send(s, 503, "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"offline\",\"message\":\"인터넷에 연결되어 있지 않아요\"}"), null);
        }
    }

    /** 지도 그림: 저장본 먼저, 없으면 받아서 저장 (그림일 때만) */
    static void Tile(Stream s, Req r)
    {
        string rest = r.Path.Substring(3);
        string name;
        using (var sha = SHA1.Create())
            name = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(rest))).Replace("-", "").ToLowerInvariant();
        string file = Path.Combine(tileDir, name.Substring(0, 2), name);
        string type = rest.EndsWith(".jpeg") || rest.EndsWith(".jpg") ? "image/jpeg" : "image/png";
        if (File.Exists(file)) { Send(s, 200, type, File.ReadAllBytes(file), null); return; }
        try
        {
            var q = (HttpWebRequest)WebRequest.Create(VWorld + rest);
            q.Timeout = 10000;
            q.UserAgent = "Tabolkka-PC/1.0";
            q.Referer = Remote + "/";
            q.AllowAutoRedirect = false;
            using (var res = (HttpWebResponse)q.GetResponse())
            using (var ms = new MemoryStream())
            {
                res.GetResponseStream().CopyTo(ms);
                var body = ms.ToArray();
                if ((int)res.StatusCode == 200 && (res.ContentType ?? "").StartsWith("image/") && body.Length > 0)
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    File.WriteAllBytes(file, body);
                    Send(s, 200, res.ContentType, body, null);
                    return;
                }
            }
        }
        catch { }
        Send(s, 404, "text/plain", new byte[0], null);
    }
}
