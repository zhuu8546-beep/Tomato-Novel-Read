// Tomato-Novel-Read的 macOS 原生宿主。使用系统 AppKit 和 WebKit，书库任务在独立协程运行。
package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"structs"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

// size 和 rect 与 Cocoa 的 64 位窗口几何结构保持一致。
type size struct {
	_             structs.HostLayout
	Width, Height float64
}
type point struct {
	_    structs.HostLayout
	X, Y float64
}
type rect struct {
	_      structs.HostLayout
	Origin point
	Size   size
}

// init 将程序固定到主线程，满足 AppKit 的事件循环要求。
func init() { runtime.LockOSThread() }

// send 调用系统 Objective-C 方法并返回对象。仅使用代码中固定的选择器；向 nil 发送消息返回零值。
func send(receiver objc.ID, name string, args ...any) objc.ID {
	return receiver.Send(objc.RegisterName(name), args...)
}

// class 返回系统类对象，不存在时返回零值。所需框架由 run 在调用前载入。
func class(name string) objc.ID { return objc.ID(objc.GetClass(name)) }

// stringObject 将 UTF-8 文本复制为 Cocoa 字符串，空文本也可作为菜单快捷键传入。
func stringObject(s string) objc.ID { return send(class("NSString"), "stringWithUTF8String:", s) }

// menu 向应用添加标准编辑键位和退出操作。菜单交由系统主菜单持有，快捷键由首个响应者处理。
func menu(app objc.ID) {
	bar := send(class("NSMenu"), "new")
	for _, group := range []struct {
		title    string
		commands [][3]string
	}{
		{"Tomato-Novel-Read", [][3]string{{"关闭窗口", "performClose:", "w"}, {"退出Tomato-Novel-Read", "terminate:", "q"}}},
		{"编辑", [][3]string{{"撤销", "undo:", "z"}, {"剪切", "cut:", "x"}, {"复制", "copy:", "c"}, {"粘贴", "paste:", "v"}, {"全选", "selectAll:", "a"}}},
	} {
		entry := send(class("NSMenuItem"), "new")
		send(bar, "addItem:", entry)
		sub := send(send(class("NSMenu"), "alloc"), "initWithTitle:", stringObject(group.title))
		for _, item := range group.commands {
			send(sub, "addItemWithTitle:action:keyEquivalent:", stringObject(item[0]), objc.RegisterName(item[1]), stringObject(item[2]))
		}
		send(entry, "setSubmenu:", sub)
	}
	send(app, "setMainMenu:", bar)
}

// show 使用本机服务地址与包内资源建立 WebKit 窗口。返回初始化错误，退出时通过 cleanup 回收书库。
func show(address, resources string, reader *application, cleanup func()) error {
	pool := send(class("NSAutoreleasePool"), "new")
	defer send(pool, "drain")
	app := send(class("NSApplication"), "sharedApplication")
	send(app, "setActivationPolicy:", 0)
	delegate, err := objc.RegisterClass("TomatoNovelReadDelegate", objc.GetClass("NSObject"), nil, nil, []objc.MethodDef{
		{Cmd: objc.RegisterName("applicationShouldTerminateAfterLastWindowClosed:"), Fn: func(self objc.ID, cmd objc.SEL, application objc.ID) bool { return true }},
		{Cmd: objc.RegisterName("applicationWillTerminate:"), Fn: func(self objc.ID, cmd objc.SEL, notification objc.ID) { cleanup() }},
	})
	if err != nil {
		return err
	}
	send(app, "setDelegate:", send(objc.ID(delegate), "new"))
	menu(app)
	// 标题栏、关闭、最小化、缩放，以及 Cocoa 的缓冲绘制模式。
	const styles = 1 | 2 | 4 | 8
	const buffered = 2
	frame := rect{Size: size{Width: 1120, Height: 740}}
	window := send(send(class("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:", frame, styles, buffered, false)
	send(window, "setTitle:", stringObject("Tomato-Novel-Read"))
	send(window, "setContentMinSize:", size{Width: 740, Height: 480})
	send(window, "setReleasedWhenClosed:", false)
	configuration := send(class("WKWebViewConfiguration"), "new")
	web := send(send(class("WKWebView"), "alloc"), "initWithFrame:configuration:", frame, configuration)
	if window == 0 || web == 0 {
		return errors.New("无法创建 WebKit 窗口")
	}
	send(window, "setContentView:", web)
	reader.mu.Lock()
	reader.applyAppearance = makeAppearanceHandler(app, window, resources)
	reader.mu.Unlock()
	send(window, "center")
	url := send(class("NSURL"), "URLWithString:", stringObject(address))
	send(web, "loadRequest:", send(class("NSURLRequest"), "requestWithURL:", url))
	send(window, "makeKeyAndOrderFront:", objc.ID(0))
	send(app, "activateIgnoringOtherApps:", true)
	send(app, "run")
	return nil
}

// run 解析 .app 内的引擎和界面文件，使用当前用户的 Application Support 目录保存数据，启动失败时返回错误。
func run() error {
	for _, name := range []string{"Cocoa", "WebKit"} {
		if _, err := purego.Dlopen("/System/Library/Frameworks/"+name+".framework/"+name, purego.RTLD_LAZY|purego.RTLD_GLOBAL); err != nil {
			return err
		}
	}
	binary, err := os.Executable()
	if err != nil {
		return err
	}
	binDir := filepath.Dir(binary)
	resources := filepath.Join(binDir, "..", "Resources")
	markup, err := os.ReadFile(filepath.Join(resources, "reader.html"))
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	root := filepath.Join(home, "Library", "Application Support", "TomatoNovelRead")
	old := os.Getenv("TOMATO_READER_LIBRARY")
	if old == "" {
		old = filepath.Join(home, "Downloads", "TomatoNovelDownloader")
	}
	reader, err := newApp(root, old, filepath.Join(binDir, "ReaderEngine"))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	address, stop, err := reader.serve(ctx, markup)
	if err != nil {
		cancel()
		return err
	}
	cleanup := sync.OnceFunc(func() { cancel(); stop(); reader.export.close(); reader.library.engine.close() })
	defer cleanup()
	return show(address, resources, reader, cleanup)
}

// main 为启动错误提供系统提示。服务线程不直接操作 AppKit。
func main() {
	if err := run(); err != nil {
		alert := send(class("NSAlert"), "new")
		send(alert, "setMessageText:", stringObject("无法启动Tomato-Novel-Read"))
		send(alert, "setInformativeText:", stringObject(err.Error()))
		send(alert, "runModal")
	}
}

// makeAppearanceHandler 在主线程预载本机资源，返回供服务调用的外观切换函数。
// 仅使用固定文件名。缺失图标时使用原图，关闭程序后不会改变磁盘中的应用包。
func makeAppearanceHandler(app, window objc.ID, resources string) func(string) {
	original := send(app, "applicationIconImage")
	icons := make(map[string]objc.ID)
	for _, theme := range []string{"idea", "vscode", "browser"} {
		file := stringObject(filepath.Join(resources, theme+".png"))
		icons[theme] = send(send(class("NSImage"), "alloc"), "initWithContentsOfFile:", file)
	}
	light := send(class("NSAppearance"), "appearanceNamed:", stringObject("NSAppearanceNameAqua"))
	dark := send(class("NSAppearance"), "appearanceNamed:", stringObject("NSAppearanceNameDarkAqua"))
	return func(theme string) {
		// 由 HTTP 协程投递到 AppKit 主线程，禁止在工作线程直接改动 Dock 或窗口。
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		pool := send(class("NSAutoreleasePool"), "new")
		defer send(pool, "drain")
		icon := icons[theme]
		if icon == 0 {
			icon = original
		}
		appearance := light
		if theme == "black" || theme == "idea" || theme == "vscode" {
			appearance = dark
		}
		const onMain = "performSelectorOnMainThread:withObject:waitUntilDone:"
		send(app, onMain, objc.RegisterName("setApplicationIconImage:"), icon, false)
		send(window, onMain, objc.RegisterName("setAppearance:"), appearance, false)
	}
}
