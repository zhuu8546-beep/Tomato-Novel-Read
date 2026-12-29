package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sync"
	"time"
)

// request 只接受固定操作和已知参数，所有用户路径均在宿主侧构造。
type request struct {
	Format                      string
	First, Last                 int
	Seq, Action, ID, State, URL string
	Position                    int
	Theme                       string // 固定主题键，不接受图标文件路径。
}

// application 连接系统 WebKit 与书库。更新地址只来自受信任的 GitHub 发布信息。
type application struct {
	export          exporter
	library         *library
	progress        string
	mu              sync.Mutex
	download        string
	applyAppearance func(string) // 主线程完成窗口初始化后注册，未注册时仅使用网页主题。
}

const project = "zhuu8546-beep/Tomato-Novel-Read"

var (
	shortURL  = regexp.MustCompile(`(?i)^https://(?:www\.)?changdunovel\.com/t/[a-z0-9_-]{1,96}/?$`)
	shareHost = regexp.MustCompile(`(?i)^(?:www\.)?(changdunovel|fanqienovel)\.com$`)
	stableTag = regexp.MustCompile(`^v\d{1,6}\.\d{1,6}\.\d{1,6}$`)
)

// resolve 只请求允许的短链，检查跳转头里的 book_id，解析成功后不再访问带分享者信息的完整地址。
func resolve(ctx context.Context, link string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for i := 0; i < 4 && shortURL.MatchString(link); i++ {
		req, err := http.NewRequestWithContext(ctx, "GET", link, nil)
		if err != nil {
			break
		}
		response, err := client.Do(req)
		if err != nil {
			break
		}
		next, err := response.Location()
		response.Body.Close()
		if err != nil || next.Scheme != "https" || !shareHost.MatchString(next.Host) || next.User != nil {
			break
		}
		if id := next.Query().Get("book_id"); validID.MatchString(id) {
			return id, nil
		}
		link = (&url.URL{Scheme: next.Scheme, Host: next.Host, Path: next.Path}).String()
	}
	return "", errors.New("未识别到书籍 ID")
}

// version 检查最新稳定版并选择本机架构资产。失败返回空串，无下载、启动安装程序或写盘副作用。
func (a *application) version(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/"+project+"/releases/latest", nil)
	if err != nil {
		return ""
	}
	req.Header.Set("User-Agent", "TomatoNovelRead/1.0")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return ""
	}
	defer res.Body.Close()
	var release struct {
		Tag    string `json:"tag_name"`
		Assets []struct{ Name string }
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&release) != nil || !stableTag.MatchString(release.Tag) {
		return ""
	}
	asset := "Tomato-Novel-Read-macOS-" + runtime.GOARCH + ".zip"
	root := "https://github.com/" + project + "/releases/"
	link := root + "tag/" + release.Tag
	for _, file := range release.Assets {
		if file.Name == asset {
			link = root + "download/" + release.Tag + "/" + asset
			break
		}
	}
	a.mu.Lock()
	a.download = link
	a.mu.Unlock()
	return release.Tag
}

// dispatch 分派单条界面消息。返回可序列化结果或读者可理解的错误，阅读和联网不会阻塞进度保存。
func (a *application) dispatch(ctx context.Context, q request) (any, error) {
	switch q.Action {
	case "resolve":
		return resolve(ctx, q.URL)
	case "version":
		return a.version(ctx), nil
	case "progress":
		return a.export.status(), nil
	case "export":
		return a.export.start(a.library.root, a.library.engine.binary, q)
	case "folder":
		return nil, a.export.openFolder()
	case "storage":
		// 只允许打开既定的应用数据目录，页面无法传入任意文件或网址。
		return nil, exec.Command("/usr/bin/open", a.library.root).Run()
	case "shelf":
		return a.library.shelf(), nil
	case "open":
		return a.library.open(ctx, q.ID)
	case "read":
		return a.library.read(ctx, q.ID, q.Position)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	switch q.Action {
	case "appearance":
		if a.applyAppearance != nil {
			a.applyAppearance(q.Theme)
		}
		return nil, nil
	case "init":
		if data, err := os.ReadFile(a.progress); err == nil && json.Valid(data) {
			return json.RawMessage(data), nil
		}
		if _, err := os.Stat(a.progress); os.IsNotExist(err) {
			_ = atomicWrite(a.progress, []byte(`{"history":{}}`))
		}
		return map[string]any{}, nil
	case "save":
		var state struct{ History map[string]any }
		if json.Unmarshal([]byte(q.State), &state) != nil || state.History == nil {
			return nil, errors.New("进度格式无效")
		}
		if atomicWrite(a.progress, []byte(q.State)) != nil {
			return nil, errors.New("无法保存阅读进度，请检查磁盘空间")
		}
		return nil, nil
	case "download":
		if a.download != "" {
			return nil, exec.Command("/usr/bin/open", a.download).Run()
		}
		return nil, nil
	}
	return nil, errors.New("无效操作")
}

// serve 启动仅当前应用可用的回环界面。使用每次随机的路径、固定 Host、同源 JSON 请求和有限请求体；失败返回监听错误。
func (a *application) serve(ctx context.Context, markup []byte) (string, func(), error) {

	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return "", nil, err
	}
	host := ln.Addr().String()
	prefix := "/" + rand.Text() + "/"
	origin := "http://" + host
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		if r.Host != host {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == prefix && r.Method == "GET" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(markup)
			return
		}
		if r.URL.Path != prefix+"api" || r.Method != "POST" || r.Header.Get("Origin") != origin || r.Header.Get("Content-Type") != "application/json" {
			http.NotFound(w, r)
			return
		}
		var q request
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20)).Decode(&q) != nil {
			http.Error(w, "参数无效", 400)
			return
		}
		value, err := a.dispatch(r.Context(), q)
		msg := ""
		if err != nil {
			msg = err.Error()
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"seq": q.Seq, "value": value, "error": msg})
	})
	server := http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second, BaseContext: func(net.Listener) context.Context { return ctx }}
	go func() { _ = server.Serve(ln) }()
	return origin + prefix, func() { _ = server.Close() }, nil
}

// newApp 接收独立可写目录、旧书库目录和内置程序位置，返回初始化结果；创建缓存失败时不启动窗口。
func newApp(root, old, binary string) (*application, error) {
	reader := &engine{directory: filepath.Join(root, "Books"), binary: binary}
	if err := reader.configure("txt"); err != nil {
		return nil, err
	}
	return &application{library: &library{engine: reader, old: old, root: root}, progress: filepath.Join(root, "reading.json")}, nil
}
