using System;
using System.Diagnostics;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Map=System.Collections.Generic.Dictionary<string,object>;

/// <summary>处理明确允许的分享域名和本仓库发布信息。分享参数均不写入记录或日志。</summary>
internal static class Links
{
    private const string Project="zhuu8546-beep/Tomato-Novel-Read";
    private const string Asset="Tomato-Novel-Read-Windows-x64.exe";
    private static readonly Regex ShortLink=new Regex(@"\Ahttps://(?:www\.)?changdunovel\.com/t/[a-zA-Z0-9_-]{1,96}/?\z",RegexOptions.IgnoreCase);
    /// <summary>只缓存本次检查得到的可信下载地址，绝不把页面输入作为启动命令。</summary>
    private static string download;

    /// <summary>输入受限的 HTTPS 分享短链，读取跳转目标中的书号，不访问含个人参数的最终页面。无效或超时报错。</summary>
    internal static async Task<string> Resolve(string url)
    {
        using(var client=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false,UseCookies=false}))
        {
            client.Timeout=TimeSpan.FromSeconds(8);
            for(int i=0;i<4&&ShortLink.IsMatch(url);i++)
            {
                using(var response=await client.GetAsync(url,HttpCompletionOption.ResponseHeadersRead))
                {
                    var location=response.Headers.Location;
                    if(location==null)break;
                    var target=new Uri(new Uri(url),location);
                    if(target.Scheme!="https"||!target.IsDefaultPort||!Regex.IsMatch(target.Host,@"^(?:www\.)?(?:changdunovel|fanqienovel)\.com$",RegexOptions.IgnoreCase))break;
                    var match=Regex.Match(target.Query,@"[?&]book_id=([0-9]{6,22})(?:&|$)");
                    if(match.Success)return match.Groups[1].Value;
                    url=target.GetLeftPart(UriPartial.Path);
                }
            }
        }
        throw new ArgumentException("未识别到书籍 ID");
    }

    /// <summary>获取最新稳定发行版。请求失败返回空值，由界面静默处理。地址只由预设项目和经校验的版本号组成。</summary>
    internal static async Task<string> Version()
    {
        try
        {
            using(var client=new HttpClient())
            {
                client.Timeout=TimeSpan.FromSeconds(7);
                client.DefaultRequestHeaders.UserAgent.ParseAdd("TomatoNovelRead/1.0");
                var release=Data.Json.Deserialize<Map>(await client.GetStringAsync("https://api.github.com/repos/"+Project+"/releases/latest"));
                string tag=release.Get("tag_name");
                if(!Regex.IsMatch(tag,@"^v\d{1,6}\.\d{1,6}\.\d{1,6}$"))return "";
                string root="https://github.com/"+Project+"/releases/";
                download=root+"tag/"+tag;
                foreach(Map item in (System.Collections.IList)release["assets"])
                    if(item.Get("name")==Asset)download=root+"download/"+tag+"/"+Asset;
                return tag;
            }
        }
        catch(Exception){return "";}
    }

    /// <summary>用户主动请求时才用系统默认浏览器打开下载链接。没有有效更新时不执行任何操作。</summary>
    internal static void Download()
    {
        if(download!=null)Process.Start(new ProcessStartInfo(download){UseShellExecute=true});
    }
}
