<p align="center">
  <img src="docs/logo.png" width="96" alt="Tomato-Novel-Read 的红果与书页图标">
</p>

<h1 align="center">Tomato-Novel-Read</h1>

<p align="center">把分享文案粘进来，选一章开始读。下次打开，回到上次读过的那一段。</p>
<p align="center">
  <a href="https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/zhuu8546-beep/Tomato-Novel-Read?color=17665b&label=Release"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/License-MIT-29635c"></a>
  <img alt="Windows x64 与 macOS" src="https://img.shields.io/badge/Windows%20x64%20%7C%20macOS-14%2B-445165">
</p>

<p align="center"><a href="#download">直接下载</a> · <a href="#read">开始阅读</a> · <a href="#export">下载电子书</a> · <a href="#build">从源码构建</a> · <a href="#faq">常见问题</a></p>

<a id="download"></a>

## 直接下载

| 系统 | 下载最新稳定版 | 使用方式 |
| --- | --- | --- |
| Windows 10 / 11，64 位 Intel 或 AMD | [下载 Windows x64 版 · EXE](https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases/latest/download/Tomato-Novel-Read-Windows-x64.exe) | 保存后双击运行 |
| macOS 14 及以上，Apple 芯片 | [下载 Apple 芯片版 · ZIP](https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases/latest/download/Tomato-Novel-Read-macOS-arm64.zip) | 解压后拖入「应用程序」 |
| macOS 14 及以上，Intel 处理器 | [下载 Intel Mac 版 · ZIP](https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases/latest/download/Tomato-Novel-Read-macOS-amd64.zip) | 解压后拖入「应用程序」 |

在 Mac 的「苹果菜单 → 关于本机」中，看到 Apple M 系列就选 Apple 芯片版，看到 Intel 就选 Intel 版。

[全部版本与更新记录](https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases) · [文件 SHA-256 校验值](https://github.com/zhuu8546-beep/Tomato-Novel-Read/releases/latest/download/SHA256SUMS.txt)

> Windows 需要 .NET Framework 4.8 和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。macOS 使用系统 WebKit。Windows 版本未做发布者签名，Mac 版本使用临时签名，未经过 Apple 公证。首次打开可能出现系统安全提示。请通过本仓库取得文件并核对校验值，无需关闭系统安全防护。

![默认主题下的阅读界面，左边是可搜索的章节目录，右边是正文和续读开关](docs/preview.png)

<a id="read"></a>

## 开始阅读

1. 打开应用，将书籍 ID、书籍链接或整段分享文案粘进首页输入框，再点 **开始阅读**。
2. 在左侧目录输入序号或章名，按回车打开第一项。点 **当前章** 会清除筛选并定位到正在读的章节。
3. 在右上方切换字号或主题。默认界面点 **目录** 可以收起边栏，编辑器界面可以点左侧第一个图标收起文件树。
4. 下次打开首页，点 **继续阅读**，或从 **阅读历史** 找回一本书。阅读位置、字号和主题保存在当前电脑。

**可以直接粘贴的内容**

| 输入 | 如何识别 |
| --- | --- |
| 纯数字书籍 ID | 作为字符串处理，保留长整数精度 |
| 书籍详情页 `…/page/书号` | 提取路径中的书号 |
| `https://changdunovel.com/t/短码/` | 联网读取短链接的跳转目标 |
| `推荐一部好书《书名》https://changdunovel.com/t/短码/` | 自动从文案中找出短链 |
| `…/ug/pages/book-share?…&book_id=书号&…` | 提取 `book_id`，忽略用户、设备和章节参数 |

示例中的“书号”和“短码”代表实际数字与短码。短链接需要联网才能展开。分享文案与链接参数不会写入阅读历史。

### 连续阅读和主题

- **按需阅读**　打开书籍时先取目录，再读取当前章。已有正文会优先从本机缓存读取。
- **自动下一章**　开启后，向下滚动至章末附近会在正文下接上下一章。关掉后可用上一章、下一章或目录手动切换。开关会随阅读设置保留。
- **键盘**　`←` 和 `→` 切换章节，`Page Up` 和 `Page Down` 翻页。弹窗中按 `Esc` 关闭弹窗，正文中按 `Esc` 返回书架。
- **六种主题**　在右上方点 **主题** 可看预览。默认暖纸、白色排版和黑色夜读保留常规阅读布局。IDEA 和 VS Code 共用独立字号，切回常规阅读时恢复原来的大小。

![阅读主题选择面板，左下方可直接打开数据目录](docs/themes.png)

| 风格 | 读书时怎么用 |
| --- | --- |
| [IDEA](docs/idea.png) | 在项目树展开「正文」，点文件名切章。通过工具窗口搜索、查看历史或导出，顶栏绿色三角形进入下一章。 |
| [VS Code](docs/vscode.png) | 用资源管理器选章，顶栏搜索框定位章名或序号。正文右侧缩略图可拖动，在较窄窗口中自动隐藏。 |
| [浏览器](docs/browser.png) | 把书号、链接或分享文案粘贴到地址栏，回车打开。点加号回到新书输入页，前进和后退键分别进入下一章和上一章。 |

这三种界面均可切换或关闭已打开的章节标签，滚轮可以横向移动标签栏。最多保留 8 个会话标签，关闭标签不会删除历史。编辑器的行号和文件扩展名仅用于显示，导出格式在下载面板另选。浏览器主题的 `reader://` 地址仅用于本应用内部定位，不能浏览任意网页。

编辑器中按 `Ctrl+P` 搜索、`Ctrl+B` 切换侧栏，浏览器主题中按 `Ctrl+L` 定位地址栏。Mac 使用 `⌘` 代替 `Ctrl`。工具栏、窗口图标随主题变化，程序文件保留红果书页图标。

<details>
<summary>展开三种布局的完整阅读窗口</summary>

![IDEA 风格项目窗口、文本标签与段落行号](docs/idea.png)

![VS Code 风格阅读界面](docs/vscode.png)

![浏览器风格的标签、地址栏和阅读界面](docs/browser.png)

</details>

<a id="export"></a>

## 下载电子书

在阅读页点 **下载**，选择格式和起止章节，再点 **开始下载**。默认范围是整本。可以只下载其中几章，例如第 1 至第 10 章。关闭下载面板后可继续阅读，完成后点 **打开文件夹**。

| 格式 | 输出 |
| --- | --- |
| TXT | 一份纯文本文件 |
| EPUB | 适合导入电子书阅读器的文件 |
| PDF | 固定版式的文档，包含字体时文件可能较大 |
| 分章 TXT | 一个文件夹，每章单独保存 |

文件保存在系统下载目录下的 `Tomato-Novel-Read` 子目录。一次运行一个手动下载任务。退出应用会中断未完成的任务，已导出的文件不会被覆盖。遇到缺章，先确认书源能正常提供该章，再单独选择缺失的范围。

## 版本更新与本地数据

程序启动后在后台查询本仓库的 GitHub 最新正式版。检查失败时不弹窗。发现新版本时，窗口会显示 **下载新版**。点击后由系统浏览器打开适合当前平台的下载链接，用户自行退出旧版并替换应用。应用不会自行安装更新。

**查找我的数据**　点右上方 **主题 → 打开数据目录**，Windows 会打开资源管理器，Mac 会打开访达。迁移进度可在退出程序后复制 `reading.json`，在目标电脑上替换前请先备份对应文件。手动导出的电子书另存于下载文件夹。

| 数据 | Windows | macOS |
| --- | --- | --- |
| 阅读数据根目录 | `%LOCALAPPDATA%\TomatoNovelRead` | `~/Library/Application Support/TomatoNovelRead` |
| 阅读进度与偏好 | `reading.json`，上次保存的备份为 `reading.json.bak` | `reading.json` |
| 章节和导出缓存 | `Books/`、`Exports/` | `Books/`、`Exports/` |
| 目录快照 | `Catalogs/` | 根目录内的 `catalog-*.json` |

阅读数据在本地以明文保存。目录、正文和短链解析需要访问对应书源，更新检查访问 GitHub。应用使用只绑定本机回环地址的服务。提问题时请勿上传整份数据目录、书籍正文或带设备参数的完整分享链接。

<a id="faq"></a>

## 常见问题

**为什么能看到目录却读不到某一章？**

目录和正文通过不同请求获取。书籍下架、网络超时、书源调整或访问限制都可能影响结果。先点“刷新目录”，再尝试重新加载。软件不保证每本书的全部章节都可用。

**可以打开以前的本地书库吗？**

可以。把环境变量 `TOMATO_READER_LIBRARY` 指向包含各书 ID 子目录的书库根目录，再启动应用。应用会读取子目录中的 `status.json` 和 `downloaded_chapters.jsonl`。默认也会查找下载文件夹中的 `TomatoNovelDownloader`。Windows 还会查找程序所在目录及其上一级的同名书库。原书库只读，新增缓存单独保存。

**为什么没有自动下载整本？**

打开书籍只会读当前章节。完整导出需要在阅读界面主动点击“下载”。自动续章只控制滚动阅读时的行为。

<a id="build"></a>

## 从源码构建

两端共享 `ui/` 中的 HTML、CSS 和 JavaScript。Windows 宿主位于 `windows/`，使用 C# 与 WebView2。macOS 宿主位于 `macos/`，使用 Go、AppKit 与 WebKit。构建脚本会下载指定版本的依赖并验证 SHA-256，生成物在 `dist/`。

```bash
git clone https://github.com/zhuu8546-beep/Tomato-Novel-Read.git
cd Tomato-Novel-Read
```

**Windows x64**　使用 Python 3.10+ 和 .NET Framework 4.8 自带编译器。

```powershell
python tools/build.py windows
```

**macOS**　使用 Python 3.10+、Go 1.25+ 和 Xcode Command Line Tools。按目标架构选择一条命令。

```bash
python3 tools/build.py arm64
python3 tools/build.py amd64
```

[GitHub Actions](https://github.com/zhuu8546-beep/Tomato-Novel-Read/actions/workflows/release.yml) 构建三个平台的文件。只修改 README 或文档图片时跳过打包。日常和发布构建在 Intel Mac 上校验两种架构和临时签名，并验证 WebKit 窗口启动。维护者可以在 **Run workflow** 中勾选 **在 Apple 芯片上验证原生窗口启动**，使用 Apple 芯片另行验证。

发布前更新 `ui/reader.js` 中的版本号和 [发布说明](docs/RELEASE.md)，推送对应的 `v主版本.次版本.修订号` 标签后自动创建 Release，并附带三个文件及校验清单。如果首次发布中断，维护者可以推送 `release/v主版本.次版本.修订号` 分支，使用最新工作流重新构建原标签的源码。已有发行版不会被覆盖。

## 项目说明和致谢

本项目是独立的非官方阅读工具，与内容平台及其官方应用无隶属关系。图标为本项目自行绘制，界面截图使用虚构示例文本。

阅读器界面、桌面宿主、阅读进度、主题和发布脚本按 [MIT 许可](LICENSE) 开源。正文获取与电子书导出调用 [Tomato-Novel-Downloader v2.4.16](https://github.com/zhongbai2333/Tomato-Novel-Downloader/releases/tag/v2.4.16) 发布的独立可执行文件。感谢上游作者的工作。上游说明部分第三方接口实现没有公开，本仓库不包含这些实现。其他依赖及版权信息见 [第三方说明](licenses/README.md)。

请仅阅读和保存你有权访问的作品，遵守相关平台的使用条件。代码许可证不授予小说、封面或其他内容的传播权。

[反馈问题](https://github.com/zhuu8546-beep/Tomato-Novel-Read/issues) · [查看源码](https://github.com/zhuu8546-beep/Tomato-Novel-Read)
