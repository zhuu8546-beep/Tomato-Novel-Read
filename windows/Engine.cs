using System;
using System.IO;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Text;
using System.Collections.Generic;
using System.Web.Script.Serialization;

using Map = System.Collections.Generic.Dictionary<string,object>;

/// <summary>供本地阅读器使用的 JSON 文件和原子写入工具。所有文件均为 UTF-8。</summary>
internal static class Data
{
    /// <summary>返回当前操作独享的序列化器。仅扩大章节目录与长章节的长度限额，不启用自定义类型解析。</summary>
    internal static JavaScriptSerializer Json { get { return new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 }; } }

    /// <summary>从 JSON 对象中取指定键的字符串；对象、键或值为空均返回空串。</summary>
    internal static string Get(this Map obj, string key)
    {
        object value;
        return obj != null && obj.TryGetValue(key, out value) && value != null ? value.ToString() : "";
    }

    /// <summary>以临时文件替换目标。可选保留上一版；目录权限或空间不足时抛出 IO 异常。</summary>
    internal static void Save(string path, string text, bool backup = false)
    {
        string tmp = path + ".new";
        File.WriteAllText(tmp, text, new UTF8Encoding(false));
        if (File.Exists(path)) File.Replace(tmp, path, backup ? path + ".bak" : null);
        else File.Move(tmp, path);
    }

    /// <summary>仅允许书籍和章节的十进制 ID 进入路径；缺失、越界或非数字时抛出参数异常。</summary>
    internal static string Id(string id)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(id ?? "", @"\A[0-9]{6,22}\z"))
            throw new ArgumentException("请输入正确的书籍 ID。");
        return id;
    }
}

/// <summary>按需启动随程序复制的下载器，通过其本地 Web UI 接口请求单章。只操作专用目录。</summary>
internal sealed class Engine : IDisposable
{
    private readonly string folder;
    private readonly string file;
    private Process process;
    private HttpClient http;
    private volatile bool closed;
    /// <summary>限制同时只有一个写入任务，防止跳章与预取并发写入同一缓存。</summary>
    private readonly SemaphoreSlim queue = new SemaphoreSlim(1, 1);
    private readonly object gate = new object();

    /// <summary>指定专用缓存目录与已复制的引擎路径，不访问原下载目录。创建目录失败时抛出 IO 异常。</summary>
    internal Engine(string cache, string executable, string format="txt")
    {
        folder = cache; file = executable;
        Directory.CreateDirectory(folder);
        // 只保存按章缓存，禁用自动打开文件、音频和交互式格式选择。
        Data.Save(Path.Combine(folder, "config.yml"),
            "novel_format: "+(format=="bulk_txt"?"txt":format)+"\nbulk_files: "+(format=="bulk_txt"?"true":"false")+"\nmax_workers: 1\nrequest_timeout: 12\nmax_retries: 2\n"+
            "auto_open_downloaded_files: false\nauto_clear_dump: false\nallow_overwrite_files: true\n"+
            "use_official_api: true\nenable_audiobook: false\nask_format_after_download: false\n"+
            "preferred_book_name_field: book_name\nsave_path: ''\n");
    }

    /// <summary>在回环地址选择临时端口并用每次启动独立的密码开启服务。启动超时或鉴权失败时抛出异常。</summary>
    private async Task Connect()
    {
        if (process != null && !process.HasExited && http != null) return;
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        string address = "127.0.0.1:" + port;
        string password = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
        var start = new ProcessStartInfo(file, "--server --data-dir \"" + folder + "\"") {
            CreateNoWindow = true, WorkingDirectory = folder, UseShellExecute = false
        };
        start.EnvironmentVariables["TOMATO_WEB_ADDR"] = address;
        start.EnvironmentVariables["TOMATO_WEB_PASSWORD"] = password;
        start.EnvironmentVariables.Remove("TOMATO_WEB_BASE_PATH");
        lock (gate)
        {
            if (closed) throw new OperationCanceledException();
            Stop();
            process = Process.Start(start);
            http = new HttpClient(new HttpClientHandler { UseProxy=false, AllowAutoRedirect=false, UseCookies=true })
            { BaseAddress = new Uri("http://" + address), Timeout = TimeSpan.FromSeconds(28) };
        }
        try
        {
            for (int i=0; i<18 && !process.HasExited; ++i)
            {
                await Task.Delay(120);
                try
                {
                    await Call("/api/login", new { password });
                    return;
                }
                catch (HttpRequestException) { if (closed) throw; }
            }
            throw new InvalidOperationException("本地阅读引擎没有启动，请重试。");
        }
        catch { lock(gate) Stop(); throw; }
    }

    /// <summary>向当前实例发出一次本地请求。空请求体使用 GET，返回 JSON 对象，失败时不把原始错误直接交给页面。</summary>
    private async Task<Map> Call(string route, object body = null)
    {
        HttpClient client = http;
        if (closed || client == null) throw new OperationCanceledException();
        using (var message = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, route))
        {
            if (body != null) message.Content = new StringContent(Data.Json.Serialize(body), Encoding.UTF8, "application/json");
            using (HttpResponseMessage response = await client.SendAsync(message))
            {
                response.EnsureSuccessStatusCode();
                return Data.Json.Deserialize<Map>(await response.Content.ReadAsStringAsync());
            }
        }
    }

    /// <summary>网页目录不可用时请求书名、作者和章节数。传入纯数字 ID，返回元数据，网络或服务失败时抛出请求异常。</summary>
    internal async Task<Map> Preview(string book)
    {
        await queue.WaitAsync();
        try { await Connect(); return await Call("/api/preview/" + Data.Id(book)); }
        finally { queue.Release(); }
    }

    /// <summary>提交从 1 开始的连续范围；首尾相等表示补单章。返回已保存数量，超时或失败保留已写入的缓存。</summary>
    internal async Task<int> Fetch(string book, int number, int end, Action<int> report)
    {
        if (number < 1 || end<number) throw new ArgumentOutOfRangeException("number");
        await queue.WaitAsync();
        try
        {
            await Connect();
            Map created=await Call("/api/jobs", new { book_id=Data.Id(book), range_start=number, range_end=end });
            string id = Uri.EscapeDataString(created.Get("id"));
            if (id.Length == 0) throw new InvalidOperationException("章节请求未能建立，请稍后重试。");
            var timer=Stopwatch.StartNew();
            int saved=0;
            // 对长篇按最后一次成功写入计算超时，避免整本书在一分钟内被截断。
            while (timer.Elapsed.TotalSeconds<120)
            {
                await Task.Delay(number==end?330:850);
                Map result=await Call("/api/jobs?id="+id);
                var items=result["items"] as System.Collections.IList;
                if (items==null || items.Count==0) break;
                Map job=items[0] as Map;
                string state=job.Get("state").ToLowerInvariant();
                object progress;
                int count;
                if(job.TryGetValue("progress",out progress)&&Int32.TryParse((progress as Map).Get("saved_chapters"),out count)&&count>saved)
                {
                    saved=count;timer.Restart();if(report!=null)report(saved);
                }
                if (state=="done") return saved;
                if (state=="failed" || state=="cancelled" || state=="canceled") break;
            }
            if(timer.Elapsed.TotalSeconds>=120) await Call("/api/jobs/"+id+"/cancel",new {});
            throw new InvalidOperationException("本章暂时没有取到，请检查网络或稍后重试。");
        }
        finally { queue.Release(); }
    }

    /// <summary>释放本实例的连接和子进程；子进程已自行退出时忽略状态竞争，不操作其他下载器。</summary>
    private void Stop()
    {
        if (http!=null) { http.Dispose(); http=null; }
        if (process==null) return;
        try { if(!process.HasExited) { process.Kill(); process.WaitForExit(1500); } }
        catch (InvalidOperationException) {}
        finally { process.Dispose(); process=null; }
    }
    /// <summary>关闭窗口时调用。可重复执行，拒绝未启动的排队任务。</summary>
    public void Dispose() { lock(gate) { closed=true; Stop(); } }
}
