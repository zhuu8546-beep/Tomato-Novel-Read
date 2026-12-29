"""从固定版本的依赖构建 Windows 单文件版或 macOS 应用包，仅使用 Python 标准库。"""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / ".build"
DIST = ROOT / "dist"
CACHE = Path(os.getenv("READER_BUILD_CACHE", str(BUILD / "downloads")))
BASE = "https://github.com/zhongbai2333/Tomato-Novel-Downloader/releases/download/v2.4.16/"
# 发布依赖与上游固定摘要。下载失败或文件不同即停止，不使用系统目录里的同名程序。
ASSETS = {
    "windows": ("TomatoNovelDownloader-Win64-v2.4.16.exe", "7ad4ce3d4b104edac8fbba83a646fc687b6e2da3b7ca3880cfdfa1f363b05041"),
    "amd64": ("TomatoNovelDownloader-macOS_amd64-v2.4.16", "8350d426bb161a3cbb6fee380af2796f26c335706c195a08162f773251e78c7a"),
    "arm64": ("TomatoNovelDownloader-macOS_arm64-v2.4.16", "7f9ebdf2adcbe5be8bad173879cf44d559cf98833234cfc024505a9e5b5ba643"),
    "webview": ("webview.zip", "ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74"),
}
SDK_URL = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg"
# 仅在运行时覆盖窗口图标，安装文件和默认主题保留阅读器原图。
WINDOW_THEMES = ("idea", "vscode", "browser")


def dependency(key):
    """从本地构建缓存或官方发行页获取指定依赖，返回已验证路径；未知键、网络或校验错误直接终止。"""
    name, expected = ASSETS[key]
    dest = CACHE / name
    if not dest.exists():
        address = SDK_URL if key == "webview" else BASE + name
        tmp = dest.with_suffix(".partial")
        with urllib.request.urlopen(address, timeout=150) as response, tmp.open("wb") as output:
            shutil.copyfileobj(response, output)
        tmp.replace(dest)
    if hashlib.sha256(dest.read_bytes()).hexdigest() != expected:
        raise ValueError(f"依赖校验未通过，请检查 {dest}")
    return dest


def prepare():
    """生成共享 HTML 与许可文件，返回界面版本号，拒绝未同步的发布标签。"""
    for folder in (BUILD, DIST, CACHE):
        folder.mkdir(exist_ok=True, parents=True)
    code = (ROOT / "ui/reader.js").read_text(encoding="utf-8")
    html = (ROOT / "ui/reader.html").read_text(encoding="utf-8")
    # 发布前验证入口和版本，避免误用缺失界面资源的旧模板。
    versions = re.findall(r"const version='v(\d+\.\d+\.\d+)'", code)
    if len(versions) != 1 or html.count("/*SCRIPT*/") != 1:
        raise ValueError("Tomato-Novel-Read 的版本号和界面脚本入口必须唯一")
    version = versions[0]
    ref = os.getenv("GITHUB_REF", "")
    if ref.startswith("refs/tags/") and ref != "refs/tags/v" + version:
        raise ValueError("版本号与 Git 标签不一致")
    # 两个宿主都读取同一份离线文档，主题和工具图标不依赖网络。
    ui = ROOT / "ui"
    if code.count("/*WORKSPACE*/") != 1:
        raise ValueError("无法定位主题脚本入口")
    code = code.replace("/*WORKSPACE*/", (ui / "workspace.js").read_text(encoding="utf-8"))
    for marker, name in (("/*THEME_STYLES*/", "workspace.css"), ("<!--ICON_SET-->", "icons.svg"),
                         ("<!--TOOLBARS-->", "workspace.html")):
        if html.count(marker) != 1:
            raise ValueError(f"缺少或重复使用了界面入口 {marker}")
        html = html.replace(marker, (ui / name).read_text(encoding="utf-8"))
    preview_folder = ui / "previews"
    previews = {image.stem: base64.b64encode(image.read_bytes()).decode("ascii")
                for image in sorted(preview_folder.glob("*.png"))}
    if set(previews) != {"default", "white", "black", *WINDOW_THEMES} or code.count("/*PREVIEWS*/{}") != 1:
        raise ValueError("阅读主题预览不完整，或缺少预览入口")
    code = code.replace("/*PREVIEWS*/{}", json.dumps(previews))
    document = html.replace("/*SCRIPT*/", code)
    if len(document.encode("utf-16-le")) >= 2 * 1024 * 1024:
        raise ValueError("页面超过 WebView2 内嵌文档大小限制，请压缩主题预览")
    (BUILD / "reader.html").write_text(document, encoding="utf-8")
    notices = [ROOT / "LICENSE", *sorted((ROOT / "licenses").glob("*.txt"))]
    combined = "\n\n".join(f"{p.name}\n{p.read_text(encoding='utf-8')}" for p in notices)
    (BUILD / "LICENSES.txt").write_text(combined, encoding="utf-8")
    return version


def windows():
    """利用 .NET Framework 编译仅含公开依赖和阅读器资源的 x64 程序。需在 Windows 上执行，编译错误上抛。"""
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    target = DIST / "Tomato-Novel-Read-Windows-x64.exe"
    engine = dependency("windows")
    args = [str(compiler), "/nologo", "/utf8output", "/codepage:65001", "/optimize+",
            "/platform:x64", "/target:winexe", "/win32icon:windows/reader.ico", f"/out:{target}"]
    args += ["/r:System." + name + ".dll" for name in ("Net.Http", "Web.Extensions", "Windows.Forms", "Drawing")]
    with zipfile.ZipFile(dependency("webview")) as sdk:
        for name in ("Core", "WinForms"):
            lib = "Microsoft.Web.WebView2." + name + ".dll"
            file = sdk.extract("lib/net462/" + lib, BUILD)
            args.extend([f"/r:{file}", f"/resource:{file},{lib}"])
        loader = sdk.extract("runtimes/win-x64/native/WebView2Loader.dll", BUILD)
    args += [f"/resource:{loader},WebView2Loader.dll", f"/resource:{engine},ReaderEngine.exe"]
    args += [f"/resource:{BUILD / name},{name}" for name in ("reader.html", "LICENSES.txt")]
    args += [f"/resource:ui/window-icons/{theme}.ico,{theme}.ico" for theme in WINDOW_THEMES]
    args += [str(p) for p in sorted((ROOT / "windows").glob("*.cs"))]
    subprocess.run(args, cwd=ROOT, check=True)
    return target


def macos(arch, version):
    """按架构交叉编译 macOS AppKit 宿主，保留 ZIP 内可执行位。在 Mac 构建机执行临时签名和校验。"""
    app = BUILD / arch / "Tomato-Novel-Read.app"
    contents = app / "Contents"
    bin_dir, resources = contents / "MacOS", contents / "Resources"
    for folder in (bin_dir, resources):
        folder.mkdir(parents=True, exist_ok=True)
    exe, engine = bin_dir / "TomatoNovelRead", bin_dir / "ReaderEngine"
    env = dict(os.environ, GOOS="darwin", GOARCH=arch, CGO_ENABLED="0")
    subprocess.run(["go", "build", "-mod=readonly", "-trimpath", "-ldflags=-s -w",
                    "-o", str(exe), "."], cwd=ROOT / "macos", env=env, check=True)
    shutil.copyfile(dependency(arch), engine)
    engine.chmod(0o755)
    shutil.copyfile(ROOT / "macos/reader.icns", resources / "reader.icns")
    for theme in WINDOW_THEMES:
        shutil.copyfile(ROOT / "ui/window-icons" / f"{theme}.png", resources / f"{theme}.png")
    for name in ("reader.html", "LICENSES.txt"):
        shutil.copyfile(BUILD / name, resources / name)
    info = dict(CFBundleName="Tomato-Novel-Read", CFBundleDisplayName="Tomato-Novel-Read",
                CFBundleIdentifier="io.github.zhuu8546-beep.TomatoNovelRead",
                CFBundleExecutable=exe.name, CFBundlePackageType="APPL",
                CFBundleIconFile="reader.icns", CFBundleShortVersionString=version,
                CFBundleVersion=version, LSMinimumSystemVersion="14.0",
                NSHighResolutionCapable=True, NSPrincipalClass="NSApplication",
                NSAppTransportSecurity={"NSAllowsLocalNetworking": True})
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    if sys.platform == "darwin":
        for path in (engine, app):
            subprocess.run(["codesign", "--force", "--sign", "-", str(path)], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    target = DIST / f"Tomato-Novel-Read-macOS-{arch}.zip"
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(app.rglob("*")):
            if path.is_file():
                entry = zipfile.ZipInfo.from_file(path, path.relative_to(app.parent).as_posix())
                entry.create_system = 3
                entry.external_attr = (0o100755 if path.parent == bin_dir else 0o100644) << 16
                archive.writestr(entry, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=["windows", "arm64", "amd64"])
    platform = parser.parse_args().platform
    release = prepare()
    print(windows() if platform == "windows" else macos(platform, release))
