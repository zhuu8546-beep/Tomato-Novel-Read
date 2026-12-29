package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

// engine 管理此阅读器独占的本地下载器，所有任务串行提交，工作目录与原书库分离。
type engine struct {
	binary, directory string
	mu                sync.Mutex
	process           *exec.Cmd
	finished          chan struct{}
	client            *http.Client
	endpoint          string
	closed            bool
}

// localAddress 向操作系统申请回环端口。返回已释放的地址或监听错误；引擎启动时另行验证服务。
func localAddress() (string, error) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	addr := listener.Addr().String()
	return addr, listener.Close()
}

// request 向本次引擎实例提交 JSON；空负载表示查询。上下文取消、响应非成功或 JSON 无效时返回错误。
func (e *engine) request(ctx context.Context, path string, payload, result any) error {
	method := http.MethodGet
	var buffer bytes.Buffer
	if payload != nil {
		method = http.MethodPost
		if err := json.NewEncoder(&buffer).Encode(payload); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, e.endpoint+path, &buffer)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := e.client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusCreated && response.StatusCode != http.StatusAccepted {
		return fmt.Errorf("引擎返回状态 %d", response.StatusCode)
	}
	if result == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(result)
}

// start 在持锁状态下按需启动本地引擎，用随机密码建立单次登录。已有进程直接复用，超时或启动失败返回错误。
func (e *engine) start(ctx context.Context) error {
	if e.closed {
		return context.Canceled
	}
	if e.process != nil {
		select {
		case <-e.finished:
			e.process = nil
		default:
			return nil
		}
	}
	addr, err := localAddress()
	if err != nil {
		return err
	}
	password := rand.Text() + rand.Text()
	jar, err := cookiejar.New(nil)
	if err != nil {
		return err
	}
	e.client = &http.Client{Jar: jar, Timeout: 25 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	e.endpoint = "http://" + addr
	cmd := exec.Command(e.binary, "--server", "--data-dir", e.directory)
	cmd.Dir = e.directory
	cmd.Env = append(os.Environ(), "TOMATO_WEB_ADDR="+addr, "TOMATO_WEB_PASSWORD="+password, "TOMATO_WEB_BASE_PATH=")
	if err := cmd.Start(); err != nil {
		return err
	}
	e.process = cmd
	done := make(chan struct{})
	e.finished = done
	go func() { _ = cmd.Wait(); close(done) }()
	loginCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	for {
		select {
		case <-loginCtx.Done():
			e.stop()
			return loginCtx.Err()
		case <-done:
			return errors.New("本地引擎启动失败")
		case <-time.After(150 * time.Millisecond):
			if e.request(loginCtx, "/api/login", map[string]string{"password": password}, nil) == nil {
				return nil
			}
		}
	}
}

// stop 仅终止由当前程序启动的进程，必须在锁内调用。已退出或尚未启动时可重复执行。
func (e *engine) stop() {
	if e.process == nil {
		return
	}
	e.client.CloseIdleConnections()
	_ = e.process.Process.Kill()
	select {
	case <-e.finished:
	case <-time.After(2 * time.Second):
	}
	e.process = nil
}

// close 拒绝后续任务并回收本地服务，关闭前调用者已取消全局上下文。
func (e *engine) close() { e.mu.Lock(); defer e.mu.Unlock(); e.closed = true; e.stop() }

// configure 创建独立目录并写入固定的非交互配置。覆盖范围仅限阅读器自有目录，权限不足时返回文件错误。
func (e *engine) configure(format string) error {
	if err := os.MkdirAll(e.directory, 0700); err != nil {
		return err
	}
	config := "novel_format: txt\nmax_workers: 1\nrequest_timeout: 12\nmax_retries: 2\nauto_open_downloaded_files: false\nauto_clear_dump: false\nallow_overwrite_files: true\nuse_official_api: true\nenable_audiobook: false\nask_format_after_download: false\npreferred_book_name_field: book_name\nsave_path: ''\n"
	if format == "bulk_txt" {
		config += "bulk_files: true\n"
	} else if format == "pdf" || format == "epub" {
		config = formatConfig(config, format)
	}
	return os.WriteFile(filepath.Join(e.directory, "config.yml"), []byte(config), 0600)
}

// preview 只在目录网页不可用时获取书籍概要，输入经校验的书号，返回元数据或请求错误。
func (e *engine) preview(ctx context.Context, id string) (metadata, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	var book metadata
	if err := e.start(ctx); err != nil {
		return book, err
	}
	err := e.request(ctx, "/api/preview/"+id, nil, &book)
	return book, err
}

// fetch 提交一基闭区间并报告已保存数量。检测无进度超时，长篇只要还在写入就保持运行。
func (e *engine) fetch(ctx context.Context, id string, n, end int, report func(int)) error {
	if n < 1 || end < n || !validID.MatchString(id) {
		return errors.New("无效章节")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.start(ctx); err != nil {
		return err
	}
	var job struct{ ID json.Number }
	if err := e.request(ctx, "/api/jobs", map[string]any{"book_id": id, "range_start": n, "range_end": end}, &job); err != nil {
		return err
	}
	if job.ID == "" {
		return errors.New("未创建章节任务")
	}
	saved, last := 0, time.Now()
	for {
		if time.Since(last) > 2*time.Minute {
			e.stop()
			return context.DeadlineExceeded
		}
		select {
		case <-ctx.Done():
			e.stop()
			return ctx.Err()
		case <-time.After(850 * time.Millisecond):
			var result struct {
				Items []struct {
					State    string
					Progress struct {
						Saved int `json:"saved_chapters"`
					}
				}
			}
			if err := e.request(ctx, "/api/jobs?id="+job.ID.String(), nil, &result); err != nil {
				e.stop()
				return err
			}
			if len(result.Items) != 1 {
				return errors.New("未找到章节任务")
			}
			if count := result.Items[0].Progress.Saved; count > saved {
				saved, last = count, time.Now()
				if report != nil {
					report(count)
				}
			}
			switch result.Items[0].State {
			case "done":
				return nil
			case "failed", "cancelled", "canceled":
				return errors.New("书源未返回本章")
			}
		}
	}
}
