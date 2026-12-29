using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

/// <summary>用户主动发起的离线导出。独立实例负责格式和章节范围，绝不改变在线阅读缓存的格式。</summary>
internal sealed class Exporter : IDisposable
{
    private readonly string root,executable,destination;
    private readonly object gate=new object();
    private Engine worker;
    private string message="",output="";
    private int saved,total;
    private bool closed;

    /// <summary>记录数据目录和引擎路径，优先使用系统配置的下载文件夹。尚未导出时不创建文件。</summary>
    internal Exporter(string directory,string binary)
    {
        root=directory;executable=binary;
        string downloads=Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            "{374DE290-123F-4565-9164-39C4925E467B}",null) as string;
        if(String.IsNullOrWhiteSpace(downloads))downloads=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads");
        destination=Path.Combine(Environment.ExpandEnvironmentVariables(downloads),"Tomato-Novel-Read");
    }

    /// <summary>返回当前导出状态和实际保存位置，使用同一把锁保证界面读到一致的进度。</summary>
    internal object Status()
    {
        lock(gate)return new {running=worker!=null,message,output,saved,total};
    }

    /// <summary>按用户所选格式和一基闭区间启动导出。参数越界或另一任务未完成时拒绝重复提交。</summary>
    internal object Start(string id,string format,int first,int last)
    {
        Data.Id(id);
        if(!new[]{"txt","epub","pdf","bulk_txt"}.Contains(format)||first<1||last<first||last>100000)
            throw new ArgumentException("无效的下载范围或格式");
        lock(gate)
        {
            if(closed||worker!=null)throw new InvalidOperationException("已有下载正在进行。");
            string directory=Path.Combine(root,"Exports",id,format);
            worker=new Engine(directory,executable,format);
            saved=0;total=last-first+1;message="正在准备下载";output="";
            Task.Run(()=>Run(worker,directory,id,format,first,last));
            return Status();
        }
    }

    /// <summary>等待引擎生成成品，再复制到新目录，避免同名覆盖。失败时保存已下载章节以供下次重试。</summary>
    private async Task Run(Engine engine,string directory,string id,string format,int first,int last)
    {
        try
        {
            // 旧任务的成品已保存在用户下载目录；本次只接收刚生成的格式文件。
            var started=DateTime.UtcNow.AddSeconds(-2);
            int count=await engine.Fetch(id,first,last,n=>{lock(gate){saved=n;message="正在下载";}});
            if(count==0)throw new InvalidOperationException();
            string target=Path.Combine(destination,id+"_"+first+"-"+last+"_"+DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"));
            if(format=="bulk_txt")
            {
                var files=new DirectoryInfo(directory).GetDirectories().Where(d=>d.Name!=id&&d.Name!="logs")
                    .SelectMany(d=>d.GetFiles("*.txt")).Where(f=>f.LastWriteTimeUtc>=started).ToArray();
                if(files.Length==0)throw new FileNotFoundException();
                Directory.CreateDirectory(target);
                foreach(var f in files)f.CopyTo(Path.Combine(target,f.Name),false);
            }
            else
            {
                var result=new DirectoryInfo(directory).GetFiles("*."+format).Where(f=>f.LastWriteTimeUtc>=started)
                    .OrderByDescending(f=>f.LastWriteTimeUtc).First();
                Directory.CreateDirectory(target);
                result.CopyTo(Path.Combine(target,result.Name),false);
            }
            lock(gate){saved=count;output=target;message=count==total?"下载完成":"部分章节未取得，已保存可用内容";}
        }
        catch(Exception){lock(gate)message="下载未完成，请检查网络、可用空间和书源后重试。";}
        finally{lock(gate){engine.Dispose();worker=null;}}
    }

    /// <summary>由用户按钮打开最近一次成功导出的目录，无输出时忽略。系统关联损坏时抛出启动异常。</summary>
    internal void OpenFolder()
    {
        lock(gate)if(Directory.Exists(output))Process.Start(new ProcessStartInfo(output){UseShellExecute=true});
    }

    /// <summary>关闭本实例的下载任务并保留用户已导出的文件，允许重复调用。</summary>
    public void Dispose(){lock(gate){closed=true;if(worker!=null)worker.Dispose();}}
}
