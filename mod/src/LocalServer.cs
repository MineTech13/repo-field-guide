using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace RepoFieldGuide.Companion
{
    /// <summary>
    /// Tiny HTTP server on 127.0.0.1 only. Serves the latest snapshot at GET /state.
    /// The one thing it takes in is POST /bingo: an encrypted bingo card to pass on to
    /// the other players' companions. Only websites in the allow-list get CORS access;
    /// anything else (other sites) can't read the response or post a card.
    /// </summary>
    internal sealed class LocalServer
    {
        private readonly int port;
        private readonly Func<string> allowedOrigins;
        private TcpListener listener;
        private Thread thread;
        private volatile bool running;

        private string latest = "{}";
        private int version;
        private int streams;
        private const int MaxStreams = 8;

        /// <summary>Latest snapshot JSON. Setting a different value bumps the version so streams push it.</summary>
        public string Latest
        {
            get => latest;
            set
            {
                if (value == null || value == latest) return;
                latest = value;
                Interlocked.Increment(ref version);
            }
        }
        public int Streams => streams;
        public volatile bool Running;
        public volatile int Requests;
        public string Error;
        /// <summary>Last bingo state a page sent: "room|tag|data". Read by the game thread.</summary>
        public volatile string BingoState;
        private long bingoAtTicks;
        public DateTime BingoAt => new DateTime(Interlocked.Read(ref bingoAtTicks), DateTimeKind.Utc);
        /// <summary>Retries after a failed start: only log when it finally works.</summary>
        public bool Quiet;
        public int Port => port;

        public LocalServer(int port, Func<string> allowedOrigins)
        {
            this.port = port;
            this.allowedOrigins = allowedOrigins;
        }

        public void Start()
        {
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                running = true;
                Running = true;
                thread = new Thread(Loop) { IsBackground = true, Name = "RepoFieldGuide.LocalServer" };
                thread.Start();
                Plugin.Log.LogInfo($"Live link on http://127.0.0.1:{port}/state" + (Quiet ? " (port was busy before, now free)" : ""));
            }
            catch (Exception e)
            {
                Error = e.Message;
                Running = false;
                if (!Quiet) Plugin.Log.LogWarning($"Live link could not start on port {port} (is another program using it?). Retrying every 5 s. {e.Message}");
            }
        }

        public void Stop()
        {
            running = false;
            Running = false;
            try { listener?.Stop(); } catch { }
        }

        private void Loop()
        {
            while (running)
            {
                TcpClient client;
                try
                {
                    client = listener.AcceptTcpClient();
                }
                catch (Exception e)
                {
                    if (running) Plugin.Log.LogDebug("Live link accept failed: " + e.Message);
                    continue;
                }
                // Each connection on its own worker so a long-lived event stream never blocks others.
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try
                    {
                        client.ReceiveTimeout = 2000;
                        client.SendTimeout = 5000;
                        Handle(client);
                    }
                    catch (Exception e)
                    {
                        if (running) Plugin.Log.LogDebug("Live link request failed: " + e.Message);
                    }
                    finally
                    {
                        try { client.Close(); } catch { }
                    }
                });
            }
        }

        private void Handle(TcpClient client)
        {
            var stream = client.GetStream();
            var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, leaveOpen: true);
            var requestLine = reader.ReadLine();
            if (string.IsNullOrEmpty(requestLine)) return;

            string origin = null, host = null, contentType = null;
            int contentLength = -1;
            string line;
            int headerCount = 0;
            while (!string.IsNullOrEmpty(line = reader.ReadLine()) && headerCount++ < 100)
            {
                int colon = line.IndexOf(':');
                if (colon <= 0) continue;
                var key = line.Substring(0, colon).Trim();
                var value = line.Substring(colon + 1).Trim();
                if (key.Equals("Origin", StringComparison.OrdinalIgnoreCase)) origin = value;
                else if (key.Equals("Host", StringComparison.OrdinalIgnoreCase)) host = value;
                else if (key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase)) contentType = value;
                else if (key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase)) int.TryParse(value, out contentLength);
            }

            var parts = requestLine.Split(' ');
            var method = parts.Length > 0 ? parts[0] : "";
            var path = parts.Length > 1 ? parts[1].Split('?')[0] : "/";
            Requests++;

            var cors = new StringBuilder();
            if (origin != null && IsAllowed(origin))
            {
                cors.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
                cors.Append("Vary: Origin\r\n");
                cors.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
                cors.Append("Access-Control-Allow-Headers: *\r\n");
                cors.Append("Access-Control-Allow-Private-Network: true\r\n");
            }

            if (method == "OPTIONS")
            {
                Write(stream, "204 No Content", cors.ToString(), null, null);
                return;
            }
            if (method == "POST" && path == "/bingo")
            {
                Receive(stream, reader, cors.ToString(), origin, host, contentType, contentLength);
                return;
            }
            if (method != "GET")
            {
                Write(stream, "405 Method Not Allowed", cors.ToString(), "text/plain", "not supported");
                return;
            }

            switch (path)
            {
                case "/state":
                    Write(stream, "200 OK", cors.ToString(), "application/json", Latest);
                    break;
                case "/content":
                    var list = Content.Request();
                    if (list != null) Write(stream, "200 OK", cors.ToString(), "application/json", list);
                    else Write(stream, "503 Service Unavailable", cors.ToString(), "text/plain", "game busy");
                    break;
                case "/events":
                    Stream(stream, cors.ToString());
                    break;
                case "/":
                case "/health":
                    Write(stream, "200 OK", cors.ToString(), "application/json",
                        "{\"ok\":true,\"name\":\"" + Plugin.Name + "\",\"version\":\"" + Plugin.Version + "\"}");
                    break;
                default:
                    Write(stream, "404 Not Found", cors.ToString(), "text/plain", "not found");
                    break;
            }
        }

        /// <summary>
        /// A bingo card from the website. Refused before the body is read unless it comes from
        /// an allowed website, is addressed to this PC by name and is small JSON.
        /// </summary>
        private void Receive(NetworkStream stream, StreamReader reader, string cors, string origin, string host, string contentType, int length)
        {
            bool local = host == "127.0.0.1:" + port || host == "localhost:" + port;
            if (origin == null || !IsAllowed(origin) || !local)
            {
                Write(stream, "403 Forbidden", "", "text/plain", "forbidden");
                return;
            }
            if (contentType == null || !contentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) || length <= 0 || length > 65536)
            {
                BingoState = null; // a card we can't pass on: drop the old one, so the page stays on web sync
                Write(stream, "400 Bad Request", cors, "text/plain", "bad request");
                return;
            }
            var buffer = new char[length];
            int read = reader.ReadBlock(buffer, 0, length);
            string state = null;
            try
            {
                var body = Newtonsoft.Json.Linq.JObject.Parse(new string(buffer, 0, read));
                state = (string)body["room"] + "|" + (string)body["tag"] + "|" + (string)body["data"];
            }
            catch (Exception) { /* not JSON: refused below */ }
            if (!BingoLink.Valid(state))
            {
                BingoState = null;
                Write(stream, "400 Bad Request", cors, "text/plain", "bad request");
                return;
            }
            BingoState = state;
            Interlocked.Exchange(ref bingoAtTicks, DateTime.UtcNow.Ticks);
            Write(stream, "204 No Content", cors, null, null);
        }

        /// <summary>
        /// Server-Sent Events: one long-lived connection; a message is sent only when the
        /// snapshot changes, plus a tiny keep-alive every 15 s. Far fewer requests than polling.
        /// </summary>
        private void Stream(NetworkStream stream, string cors)
        {
            if (Interlocked.Increment(ref streams) > MaxStreams)
            {
                Interlocked.Decrement(ref streams);
                Write(stream, "503 Service Unavailable", cors, "text/plain", "too many streams");
                return;
            }
            try
            {
                var head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n" + cors + "\r\nretry: 3000\n\n";
                Send(stream, head);
                int sent = -1;
                var lastWrite = DateTime.UtcNow;
                while (running)
                {
                    int v = version;
                    if (v != sent)
                    {
                        sent = v;
                        Send(stream, "data: " + latest + "\n\n");
                        lastWrite = DateTime.UtcNow;
                    }
                    else if ((DateTime.UtcNow - lastWrite).TotalSeconds >= 15)
                    {
                        Send(stream, ": ping\n\n");
                        lastWrite = DateTime.UtcNow;
                    }
                    Thread.Sleep(150);
                }
            }
            finally
            {
                Interlocked.Decrement(ref streams);
            }
        }

        private static void Send(NetworkStream stream, string text)
        {
            var bytes = Encoding.UTF8.GetBytes(text);
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }

        /// <summary>
        /// The official guide sites are always allowed, so an old config file never locks them out.
        /// The "Allowed websites" setting adds more (e.g. a self-hosted copy).
        /// </summary>
        internal const string BuiltInOrigins =
            "https://repo-field-guide.pages.dev,https://*.repo-field-guide.pages.dev,https://minetech13.github.io,http://localhost:5173";

        private bool IsAllowed(string origin)
        {
            foreach (var raw in (BuiltInOrigins + "," + (allowedOrigins() ?? "")).Split(','))
            {
                var pattern = raw.Trim();
                if (pattern.Length == 0) continue;
                if (pattern == origin) return true;
                if (pattern.Contains("*"))
                {
                    // "https://*.example.dev" → one subdomain label
                    var regex = "^" + Regex.Escape(pattern).Replace("\\*", "[a-z0-9-]+") + "$";
                    if (Regex.IsMatch(origin, regex, RegexOptions.IgnoreCase)) return true;
                }
            }
            return false;
        }

        private static void Write(NetworkStream stream, string status, string extraHeaders, string contentType, string body)
        {
            var bytes = body == null ? new byte[0] : Encoding.UTF8.GetBytes(body);
            var header = new StringBuilder();
            header.Append("HTTP/1.1 ").Append(status).Append("\r\n");
            if (contentType != null) header.Append("Content-Type: ").Append(contentType).Append("; charset=utf-8\r\n");
            header.Append("Content-Length: ").Append(bytes.Length).Append("\r\n");
            header.Append("Cache-Control: no-store\r\n");
            header.Append("Connection: close\r\n");
            header.Append(extraHeaders);
            header.Append("\r\n");
            var h = Encoding.ASCII.GetBytes(header.ToString());
            stream.Write(h, 0, h.Length);
            if (bytes.Length > 0) stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }
    }
}
