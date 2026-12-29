# 第三方组件

应用自身的源代码采用 [MIT](../LICENSE) 许可。发行包中的 LICENSES.txt 汇总了以下版权和许可文件。

| 组件 | 用途 | 许可与来源 |
| --- | --- | --- |
| [Tomato-Novel-Downloader v2.4.16](https://github.com/zhongbai2333/Tomato-Novel-Downloader/releases/tag/v2.4.16) | 以独立进程提供正文和文件导出功能。发布的可执行文件以 ReaderEngine 为本地文件名，内容来自上游发行版。macOS 打包时会重新临时签名。 | [MIT，Copyright © 2025 zhongbai2333](Tomato-Novel-Downloader.txt) · [上游说明](https://github.com/zhongbai2333/Tomato-Novel-Downloader#readme) |
| [WebView2 SDK 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40) | Windows 界面宿主 | [许可](WebView2-LICENSE.txt) · [第三方声明](WebView2-NOTICE.txt) |
| [Go](https://go.dev/) | macOS 程序运行时及标准库 | [BSD](Go-LICENSE.txt) |
| [purego v0.11.3](https://github.com/ebitengine/purego/tree/v0.11.3) | 调用 Mac 系统框架 | [Apache-2.0](purego-LICENSE.txt) |
| [Tabler Icons](https://github.com/tabler/tabler-icons) · Paweł Kuna | IDEA 风格工具图标 | [MIT](tabler-icons.txt) |
| [Codicons](https://github.com/microsoft/vscode-codicons) · Microsoft Corporation | VS Code 风格工具图标 | [CC BY 4.0](vscode-codicons.txt) |
| [Material Symbols](https://github.com/google/material-design-icons) · Google | 浏览器风格工具图标 | [Apache-2.0](material-design-icons.txt) |

工具图标选自 Iconify 的 `@iconify-json/tabler@1.2.55`、`@iconify-json/codicon@1.2.80` 和 `@iconify-json/material-symbols@1.2.103`。本项目将选用的图标合并为离线 SVG 符号，重命名引用并按主题着色。运行时窗口图标使用上述三套资源中的 `terminal-2`、`code` 和 `language-rounded`，加入渐变背景并转换为 PNG 和 ICO。主题名称用于说明界面风格。

上游引擎以固定版本和文件摘要从其 GitHub Release 获取。主仓库不重新发布上游源码，也不将上游引擎表示为本项目自研。
