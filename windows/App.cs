using System;
using System.IO;
using System.Net;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using System.Text;
using System.Reflection;
using System.Drawing;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map=System.Collections.Generic.Dictionary<string,object>;

/// <summary>桌面入口。将自己的依赖与下载器副本部署到当前用户目录，原下载器及书籍只读。</summary>
internal static class App
{
    internal static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TomatoNovelRead");
    private const string Runtime="runtime-2.4.16";
    internal static string Folder {get{return Path.Combine(Root,Runtime);}}
    /// <summary>允许读者指定已有下载器目录，缺省时查找本程序同级或上一级的书库。</summary>
    private const string LegacyFolderVariable="TOMATO_READER_LIBRARY";

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr handle);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr handle,int command);
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern IntPtr FindWindow(string className,string title);

    /// <summary>按名称读取嵌入文件。缺失时报告程序包不完整；仅接受程序内定义的资源名。</summary>
    internal static byte[] Bytes(string name)
    {
        using(Stream stream=Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if(stream==null)throw new FileNotFoundException("缺少程序资源",name);
            using(var memory=new MemoryStream()){stream.CopyTo(memory);return memory.ToArray();}
        }
    }

    /// <summary>将内置可执行文件部署到专属版本目录；内容一致时复用，写入失败抛出 IO 异常。</summary>
    private static void Install(string name)
    {
        var path=Path.Combine(Folder,name);
        var bytes=Bytes(name);
        if(File.Exists(path)&&System.Linq.Enumerable.SequenceEqual(File.ReadAllBytes(path),bytes))return;
        File.WriteAllBytes(path,bytes);
    }

    /// <summary>只从本机程序资源解析 WebView2 托管程序集；其他程序集沿用 .NET 默认加载方式。</summary>
    private static Assembly Resolve(object sender,ResolveEventArgs args)
    {
        string name=new AssemblyName(args.Name).Name;
        if(name=="Microsoft.Web.WebView2.Core" || name=="Microsoft.Web.WebView2.WinForms")
            return Assembly.Load(Bytes(name+".dll"));
        return null;
    }

    /// <summary>启动单实例阅读器，重复双击时激活原窗口。遇到缺失运行库或写权限问题时展示中文提示。</summary>
    [STAThread]
    private static void Main()
    {
        bool first;
        using(var mutex=new Mutex(true,@"Local\TomatoNovelReadDesktop",out first))
        {
            if(!first)
            {
                IntPtr existing=FindWindow(null,"Tomato-Novel-Read");
                if(existing!=IntPtr.Zero){ShowWindowAsync(existing,9);SetForegroundWindow(existing);}
                return;
            }
            try
            {
                SetProcessDPIAware();
                ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
                Directory.CreateDirectory(Folder);
                Install("WebView2Loader.dll"); Install("ReaderEngine.exe");
                AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                StartWindow();
            }
            catch(Exception e){MessageBox.Show("无法启动阅读器。\n"+e.GetBaseException().Message,"Tomato-Novel-Read");}
        }
    }

    /// <summary>在程序集解析事件挂载后才创建主窗体。没有工作目录依赖，窗口退出时释放阅读引擎。</summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static void StartWindow()
    {
        var here=AppDomain.CurrentDomain.BaseDirectory;
        var locations=new[]{
            Environment.GetEnvironmentVariable(LegacyFolderVariable),
            Path.Combine(here,"TomatoNovelDownloader"),
            Path.GetFullPath(Path.Combine(here,"..","TomatoNovelDownloader")),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads","TomatoNovelDownloader")
        };
        var legacy=Array.Find(locations,Directory.Exists)??"";
        // 单文件分发时保留第三方许可，便于用户在本地查阅。
        Data.Save(Path.Combine(Root,"LICENSES.txt"),Encoding.UTF8.GetString(Bytes("LICENSES.txt")));
        using(var library=new Library(Root,legacy,Path.Combine(Folder,"ReaderEngine.exe")))
        using(var window=new ReaderWindow(library)) Application.Run(window);
    }
}

/// <summary>Tomato-Novel-Read 桌面阅读窗口。内嵌界面只与当前进程通信，书籍文本不作为 HTML 或脚本执行。</summary>
internal sealed class ReaderWindow:Form
{
    private readonly Library library;
    private readonly WebView2 view=new WebView2();
    private readonly string state=Path.Combine(App.Root,"reading.json");
    private bool ready,closing;
    /// <summary>传入共享书库，按显示器可用区域选择初始大小，小窗口允许收起侧栏。窗口销毁由入口管理。</summary>
    internal ReaderWindow(Library service)
    {
        library=service; Text="Tomato-Novel-Read";
        Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        appearance=new WindowAppearance(this);
        Disposed+=(sender,args)=>appearance.Dispose();
        StartPosition=FormStartPosition.CenterScreen;
        Rectangle area=Screen.PrimaryScreen.WorkingArea;
        float scale;
        using(var g=Graphics.FromHwnd(IntPtr.Zero))scale=g.DpiX/96f;
        MinimumSize=new Size((int)(710*scale),(int)(480*scale));
        Size=new Size(Math.Min((int)(1250*scale),area.Width-32),Math.Min((int)(846*scale),area.Height-32));
        BackColor=Color.FromArgb(248,247,242);
        view.Dock=DockStyle.Fill; Controls.Add(view);
        Shown+=Initialize;
        FormClosing+=BeforeClose;
    }

    /// <summary>启动 WebView2 并注入内嵌页面。禁止跳往外部地址和弹窗，运行库异常时提示并关闭。</summary>
    private async void Initialize(object sender,EventArgs e)
    {
        try
        {
            CoreWebView2Environment.SetLoaderDllFolderPath(App.Folder);
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(App.Root,"WebView"));
            await view.EnsureCoreWebView2Async(env);
            var core=view.CoreWebView2;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.NewWindowRequested+=(s,args)=>args.Handled=true;
            core.NavigationStarting+=(s,args)=>{if(args.Uri!="about:blank"&&!args.Uri.StartsWith("data:text/html"))args.Cancel=true;};
            core.WebMessageReceived+=Receive;
            core.NavigateToString(Encoding.UTF8.GetString(App.Bytes("reader.html")));
        }
        catch(Exception ex){ MessageBox.Show("无法显示阅读界面，请确认已安装 Microsoft Edge WebView2 运行时。\n"+ex.GetBaseException().Message,Text);Close(); }
    }

    /// <summary>读取上次阅读进度；主文件破损时读取备份，无可用历史返回空对象，首次启动无需初始化文件。</summary>
    private Map LoadState()
    {
        foreach(string file in new[]{state,state+".bak"})
        {
            if(!File.Exists(file))continue;
            try{return Data.Json.Deserialize<Map>(File.ReadAllText(file));}
            catch(ArgumentException){}
            catch(InvalidOperationException){}
        }
        return new Map();
    }

    /// <summary>校验页面提交的状态并原子写入，禁止页面指定文件路径。超出 8 MB 拒绝写入并报告异常。</summary>
    private void SaveState(string json)
    {
        if(String.IsNullOrEmpty(json)||json.Length>8*1024*1024||!json.StartsWith("{"))throw new InvalidDataException();
        if(!Data.Json.Deserialize<Map>(json).ContainsKey("history"))throw new InvalidDataException();
        Data.Save(state,json,true);
    }

    /// <summary>处理书架、书籍、正文和保存请求。后台解析与联网，界面线程回传匹配序号的结果；无效请求仅返回提示。</summary>
    private async void Receive(object sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        if(closing)return;
        string seq="";
        object value=null;
        string error="";
        try
        {
            var request=Data.Json.Deserialize<Map>(e.WebMessageAsJson);
            seq=request.Get("seq");
            string action=request.Get("action"),id=request.Get("id");
            switch(action)
            {
                case "init": value=LoadState();ready=true;break;
                case "resolve": value=await Links.Resolve(request.Get("url"));break;
                case "version": value=await Links.Version();break;
                case "download": Links.Download();break;
                case "appearance": appearance.Apply(request.Get("theme"));break;
                case "save": SaveState(request.Get("state"));break;
                case "shelf": value=await Task.Run(()=>library.Shelf());break;
                case "progress": value=library.Export.Status();break;
                case "export": value=library.Export.Start(Data.Id(id),request.Get("format"),Int32.Parse(request.Get("first")),Int32.Parse(request.Get("last")));break;
                case "folder": library.Export.OpenFolder();break;
                // 仅打开本程序自己的数据目录，路径完全由桌面端决定。
                case "storage":
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(App.Root){UseShellExecute=true});
                    break;
                case "open": value=await Task.Run(()=>library.Open(Data.Id(id)));break;
                case "read":
                    int pos=Int32.Parse(request.Get("position"));
                    value=await Task.Run(()=>library.Read(Data.Id(id),pos));break;
                default: throw new ArgumentException();
            }
        }
        catch(System.Net.Http.HttpRequestException){error="暂时无法获取内容，请核对书籍 ID 和网络后重试。";}
        catch(OperationCanceledException){error="本次请求超时，请稍后重试。";}
        catch(UnauthorizedAccessException){error="阅读数据目录没有写入权限。";}
        catch(IOException){error="本地文件读写失败，请检查可用空间或文件占用。";}
        catch(InvalidOperationException ex){error=ex.Message.Length<100?ex.Message:"内容暂时不可用，请稍后重试。";}
        catch(Exception){error="没有取得可用内容，请核对书籍 ID 或重新打开本书。";}
        if(!closing && !view.IsDisposed)
            view.CoreWebView2.PostWebMessageAsJson(Data.Json.Serialize(new {seq,value,error}));
    }

    /// <summary>关闭前直接取回最后一个可见段落，避免在滚动防抖时间内退出丢失进度。页面尚未就绪时沿用旧记录。</summary>
    private async void BeforeClose(object sender,FormClosingEventArgs e)
    {
        if(!ready||closing)return;
        e.Cancel=true;closing=true;
        try
        {
            var final=view.CoreWebView2.ExecuteScriptAsync("window.captureState()");
            if(await Task.WhenAny(final,Task.Delay(1200))==final) SaveState(await final);
        }
        catch(Exception){/* 进度在滚动结束时也已独立保存，关闭阶段故障不覆盖上次有效记录。 */}
        finally{BeginInvoke((Action)Close);}
    }

    /// <summary>当前窗口专属的标题栏与图标管理器，关闭时释放所有图标句柄。</summary>
    private readonly WindowAppearance appearance;
}
