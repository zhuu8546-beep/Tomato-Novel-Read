using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using Map=System.Collections.Generic.Dictionary<string,object>;

/// <summary>目录的最小条目，ID 保持字符串以避免浏览器转换长整数丢失精度。</summary>
internal sealed class Chapter
{
    public string id {get;set;}
    public string title {get;set;}
}

/// <summary>书籍、作者及有序目录。来源标记帮助读者区分在线、缓存和离线状态。</summary>
internal sealed class Catalog
{
    public string id {get;set;}
    public string title {get;set;}
    public string author {get;set;}
    public string source {get;set;}
    public List<Chapter> chapters {get;set;}
}

/// <summary>本地书架和在线目录的统一入口。原下载器的文件只读，新的章节、索引和进度保存在独立目录。</summary>
internal sealed class Library : IDisposable
{
    private readonly string original, cache, index;
    private readonly Engine engine;
    /// <summary>手动导出有独立队列，阅读时不创建任何整本下载任务。</summary>
    internal readonly Exporter Export;
    private readonly HttpClient site;
    private readonly SemaphoreSlim updates=new SemaphoreSlim(1,1);
    /// <summary>只保留最近打开书籍的正文，避免将整个书架读入内存。</summary>
    private string current="";
    private Catalog catalog;
    private readonly Dictionary<string,string> texts=new Dictionary<string,string>();
    private readonly Dictionary<string,Chapter> local=new Dictionary<string,Chapter>();
    private const string LinesFile="downloaded_chapters.jsonl";
    private static readonly Regex JsonHeader=new Regex(@"^\s*""(book_name|author|chapter_count)""\s*:\s*(.+?)\s*,?\s*$");
    private static readonly Regex BodyHeading=new Regex(@"^\s*第\s*(\d+)\s*[回章节话]");
    private static readonly Regex DirectoryLink=new Regex(@"<a\b[^>]*href=[""']/reader/([0-9]{6,22})[""'][^>]*>(.*?)</a>",RegexOptions.Singleline|RegexOptions.IgnoreCase);
    private static readonly Regex Tags=new Regex("<[^>]*>");
    private static readonly Regex Breaks=new Regex(@"<(?:/p|/div|br\s*/?)\s*>",RegexOptions.IgnoreCase);

    /// <summary>指定专属数据目录、旧书库和下载器副本。初始化不联网，文件权限异常原样抛出。</summary>
    internal Library(string root,string originalFolder,string executable)
    {
        original=originalFolder;
        cache=Path.Combine(root,"Books");
        index=Path.Combine(root,"Catalogs");
        Directory.CreateDirectory(index);
        engine=new Engine(cache,executable);
        Export=new Exporter(root,executable);
        site=new HttpClient(new HttpClientHandler{AutomaticDecompression=DecompressionMethods.GZip|DecompressionMethods.Deflate});
        site.Timeout=TimeSpan.FromSeconds(8);
        site.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Reader/1.0");
    }

    /// <summary>从状态文件开头读取简短字段，遇到正文区立即停止。缺少状态文件时返回空字典。</summary>
    private static Map Header(string directory)
    {
        var result=new Map();
        string file=Path.Combine(directory,"status.json");
        if(!File.Exists(file))return result;
        foreach(string line in File.ReadLines(file).Take(15))
        {
            if(line.TrimStart().StartsWith("\"downloaded\""))break;
            Match m=JsonHeader.Match(line);
            if(m.Success) result[m.Groups[1].Value]=Data.Json.DeserializeObject(m.Groups[2].Value);
        }
        return result;
    }

    /// <summary>只读取本地小尺寸封面。过大、缺失或占用时省略，由页面显示书名占位。</summary>
    private static string Cover(string directory)
    {
        foreach(string ext in new[]{"jpg","png","webp","jpeg"})
        {
            var file=new FileInfo(Path.Combine(directory,"cover."+ext));
            if(file.Exists && file.Length>0 && file.Length<900000)
                return "data:image/"+(ext=="jpg"?"jpeg":ext)+";base64,"+Convert.ToBase64String(File.ReadAllBytes(file.FullName));
        }
        return "";
    }

    /// <summary>读取有正文的书籍概要，按最近修改排序、按 ID 去重。单本残缺时跳过，不阻塞其余书籍。</summary>
    internal object Shelf()
    {
        var entries=new Dictionary<string,object>();
        foreach(string root in new[]{original,cache})
        {
            if(!Directory.Exists(root))continue;
            foreach(var dir in new DirectoryInfo(root).GetDirectories().OrderByDescending(d=>d.LastWriteTimeUtc))
            {
                if(!Regex.IsMatch(dir.Name,@"^\d{6,22}$")||entries.ContainsKey(dir.Name)||!File.Exists(Path.Combine(dir.FullName,LinesFile)))continue;
                try
                {
                    var head=Header(dir.FullName);
                    if(head.Get("book_name")=="")continue;
                    entries[dir.Name]=new {id=dir.Name,title=head.Get("book_name"),author=head.Get("author"),cover=Cover(dir.FullName)};
                }
                catch(IOException){}
                catch(ArgumentException){}
                catch(InvalidOperationException){}
            }
        }
        return entries.Values.ToArray();
    }

    /// <summary>提取公开书籍页的纯文本字段。未匹配返回空串，不解释或执行网页中的脚本。</summary>
    private static string Field(string html,string pattern)
    {
        return WebUtility.HtmlDecode(Tags.Replace(Regex.Match(html,pattern,RegexOptions.Singleline).Groups[1].Value,"")).Trim();
    }

    /// <summary>按网页实际目录顺序提取标题及章节 ID。忽略目录外的最新章节链接，章节数不完整时交由缓存回退。</summary>
    private async Task<Catalog> Online(string id)
    {
        string html=await site.GetStringAsync("https://fanqienovel.com/page/"+Data.Id(id));
        int start=html.IndexOf("page-directory-content",StringComparison.Ordinal);
        if(start<0) return null;
        var list=new List<Chapter>();
        var seen=new HashSet<string>();
        foreach(Match link in DirectoryLink.Matches(html,start))
        {
            string key=link.Groups[1].Value;
            if(seen.Add(key)) list.Add(new Chapter{id=key,title=WebUtility.HtmlDecode(Tags.Replace(link.Groups[2].Value,"")).Trim()});
        }
        int count;
        var total=Regex.Match(html,@"directory-dot.{0,85}?(\d{1,6})(?:<!-- -->)?章");
        if(list.Count==0 || (Int32.TryParse(total.Groups[1].Value,out count)&&count>list.Count))return null;
        return new Catalog {id=id,title=Field(html,@"<h1[^>]*>(.*?)</h1>"),author=Field(html,@"author-name-text""[^>]*>(.*?)</span>"),source="在线目录",chapters=list};
    }

    /// <summary>读取旧版或新版 JSONL，按 ID 关联正文；忽略半行和缺失内容。返回此次首次出现的章节。</summary>
    private List<Chapter> ReadLines(string directory)
    {
        var added=new List<Chapter>();
        string path=Path.Combine(directory,LinesFile);
        if(!File.Exists(path))return added;
        var parser=Data.Json;
        using(var reader=new StreamReader(new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete),Encoding.UTF8))
        {
            string line;
            while((line=reader.ReadLine())!=null)
            {
                if(line.Length==0)continue;
                Map row;
                try { row=parser.Deserialize<Map>(line); }
                catch(ArgumentException){ continue; }
                catch(InvalidOperationException){ continue; }
                string key=row.Get("id"),body=row.Get("content");
                if(key==""||String.IsNullOrWhiteSpace(body))continue;
                var item=new Chapter{id=key,title=row.Get("title")};
                if(!texts.ContainsKey(key))added.Add(item);
                texts[key]=body;local[key]=item;
            }
        }
        return added;
    }

    /// <summary>为没有网络及目录快照的旧书推断顺序，优先使用明确的章号。重复章号或非数字标题按原始章节标识排序。</summary>
    private List<Chapter> Offline()
    {
        var chapters=local.Values.OrderBy(x=>x.id,StringComparer.Ordinal).ToList();
        var numbers=chapters.Select(x=>BodyHeading.Match(x.title).Groups[1].Value).ToArray();
        if(numbers.All(s=>s.Length>0&&s.Length<=8)&&numbers.Distinct().Count()==chapters.Count)
            return chapters.OrderBy(x=>Int32.Parse(BodyHeading.Match(x.title).Groups[1].Value)).ToList();
        return chapters;
    }

    /// <summary>首选网站目录，其次使用上次的完整快照或旧缓存。有书籍元数据但缺失目录时仍按序号选章。全部失败则提示读者。</summary>
    internal async Task<Catalog> Open(string id)
    {
        Data.Id(id);
        await updates.WaitAsync();
        try
        {
            string oldDir=Path.Combine(original,id),newDir=Path.Combine(cache,id),snapshot=Path.Combine(index,id+".json");
            Catalog book=null;
            var head=Header(oldDir);
            if(head.Count==0)head=Header(newDir);
            var pending=Online(id);
            if(current!=id)
            {
                current="";catalog=null;texts.Clear();local.Clear();
                ReadLines(oldDir);ReadLines(newDir);
            }
            try{book=await pending;}
            catch(HttpRequestException){}
            catch(TaskCanceledException){}
            if(book==null&&File.Exists(snapshot))
            {
                try{book=Data.Json.Deserialize<Catalog>(File.ReadAllText(snapshot));}
                catch(ArgumentException){}
                catch(InvalidOperationException){}
                if(book!=null)book.source="缓存目录";
            }
            if(book==null&&texts.Count>0)
                book=new Catalog{id=id,source="本地目录",chapters=Offline()};
            if(book==null)
            {
                Map meta=await engine.Preview(id);
                int count;
                if(!Int32.TryParse(meta.Get("chapter_count"),out count)||count<1||count>100000)
                    throw new InvalidOperationException("未找到目录，请检查书籍 ID 或网络。");
                book=new Catalog{id=id,title=meta.Get("book_name"),author=meta.Get("author"),source="按序号阅读",
                    chapters=Enumerable.Range(1,count).Select(n=>new Chapter{id="",title="第 "+n+" 章"}).ToList()};
            }
            if(!String.IsNullOrEmpty(head.Get("book_name")))book.title=head.Get("book_name");
            if(String.IsNullOrEmpty(book.title))book.title="书籍 "+id;
            if(String.IsNullOrEmpty(book.author))book.author=head.Get("author");
            if(book.source=="在线目录"||book.source=="按序号阅读") Data.Save(snapshot,Data.Json.Serialize(book));
            catalog=book;current=id;
            return book;
        }
        finally{updates.Release();}
    }

    /// <summary>读取目录中的零基下标，先查缓存，缺失才请求该章。若书目变动导致 ID 不符则拒绝显示错章，提示刷新。</summary>
    internal async Task<object> Read(string id,int position)
    {
        await updates.WaitAsync();
        try
        {
            if(id!=current||catalog==null||position<0||position>=catalog.chapters.Count)
                throw new InvalidOperationException("目录已变更，请重新打开该书。");
            Chapter item=catalog.chapters[position];
            string body;
            if(!texts.TryGetValue(item.id,out body))
            {
                await engine.Fetch(id,position+1,position+1,null);
                var added=ReadLines(Path.Combine(cache,id));
                if(item.id==""&&added.Count==1)
                {
                    item=added[0];catalog.chapters[position]=item;
                    Data.Save(Path.Combine(index,id+".json"),Data.Json.Serialize(catalog));
                }
                if(!texts.TryGetValue(item.id,out body))
                    throw new InvalidOperationException("未取得对应章节，可能目录已更新。请刷新目录后再试。");
            }
            string clean=Tags.Replace(Breaks.Replace(body,"\n"),"");
            var paragraphs=WebUtility.HtmlDecode(clean).Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries)
                .Select(s=>s.Trim()).Where(s=>s.Length>0).ToArray();
            if(paragraphs.Length==0)throw new InvalidOperationException("本章暂无文字内容，请稍后重试。");
            return new {item.id,item.title,paragraphs};
        }
        finally{updates.Release();}
    }

    /// <summary>窗口关闭时释放网络资源和副本进程，不删除阅读进度。</summary>
    public void Dispose(){ Export.Dispose();site.Dispose();engine.Dispose(); }
}
