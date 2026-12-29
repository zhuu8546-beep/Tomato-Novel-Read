using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

/// <summary>同步桌面窗口的图标和标题栏颜色。仅影响当前实例，磁盘中的程序图标和系统配色保持原样。</summary>
internal sealed class WindowAppearance : IDisposable
{
    // Windows DWM 公开属性编号，旧系统不支持时忽略该项并保留系统默认边框。
    private const int ImmersiveDarkMode=20, CaptionColor=35, DefaultColor=-1;
    private readonly Form window;
    private readonly Icon original;
    /// <summary>每种主题最多解码一次，避免每次切换产生新的系统句柄。</summary>
    private readonly Dictionary<string,Icon> icons=new Dictionary<string,Icon>();

    /// <summary>调用系统窗口管理器，传入句柄、属性编号与四字节颜色或开关。返回 HRESULT，旧系统失败不影响正文显示。</summary>
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle,int attribute,ref int value,int length);

    /// <summary>传入已设好默认图标的主窗体。生命周期由所属窗体统一管理。</summary>
    internal WindowAppearance(Form owner)
    {
        window=owner;
        original=owner.Icon;
    }

    /// <summary>根据固定主题名切换窗口资源。未知名称还原默认图标，缺失或损坏的图标由消息处理器捕获。</summary>
    internal void Apply(string theme)
    {
        Color background;
        switch(theme)
        {
            case "idea": background=Color.FromArgb(43,45,48);break;
            case "vscode": background=Color.FromArgb(50,50,51);break;
            case "browser": background=Color.FromArgb(220,231,250);break;
            case "black": background=Color.FromArgb(16,16,16);break;
            default: background=Color.Empty;break;
        }
        Icon themeIcon=original;
        if(theme=="idea"||theme=="vscode"||theme=="browser")
        {
            if(!icons.TryGetValue(theme,out themeIcon))
            {
                using(var bytes=new MemoryStream(App.Bytes(theme+".ico")))
                using(var image=new Icon(bytes,SystemInformation.IconSize))
                    themeIcon=(Icon)image.Clone();
                icons.Add(theme,themeIcon);
            }
        }
        window.Icon=themeIcon;
        int dark=theme=="black"||theme=="idea"||theme=="vscode"?1:0;
        int color=background.IsEmpty?DefaultColor:ColorTranslator.ToWin32(background);
        if(SystemInformation.HighContrast){dark=0;color=DefaultColor;}
        DwmSetWindowAttribute(window.Handle,ImmersiveDarkMode,ref dark,sizeof(int));
        DwmSetWindowAttribute(window.Handle,CaptionColor,ref color,sizeof(int));
    }

    /// <summary>在窗体销毁后释放缓存图标和初始图标。重复释放已清空的缓存无副作用。</summary>
    public void Dispose()
    {
        foreach(var image in icons.Values)image.Dispose();
        icons.Clear();
        if(original!=null)original.Dispose();
    }
}
