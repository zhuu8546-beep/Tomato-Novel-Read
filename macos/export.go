package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// exporter 仅响应用户明确发起的下载。专用引擎独立于阅读缓存，退出时通过上下文取消任务。
type exporter struct {
	mu              sync.Mutex
	job             *engine
	cancel          context.CancelFunc
	saved, total    int
	message, output string
	closed          bool
}

// formatConfig 只替换固定的格式字段。调用前已校验格式，不接受自由输入的配置行。
func formatConfig(config, format string) string {
	return strings.Replace(config, "novel_format: txt", "novel_format: "+format, 1)
}

// status 返回进度快照，进度和文件地址总是对应同一任务。
func (e *exporter) status() any {
	e.mu.Lock()
	defer e.mu.Unlock()
	return map[string]any{"running": e.job != nil, "saved": e.saved, "total": e.total, "message": e.message, "output": e.output}
}

// start 校验一基区间和文件格式。任务在窗口会话中独立执行，已有导出时返回提示。
func (e *exporter) start(root, binary string, q request) (any, error) {
	if !validID.MatchString(q.ID) || q.First < 1 || q.Last < q.First || q.Last > 100000 {
		return nil, errors.New("章节范围无效")
	}
	switch q.Format {
	case "epub", "txt", "pdf", "bulk_txt":
	default:
		return nil, errors.New("文件格式无效")
	}
	e.mu.Lock()
	if e.job != nil || e.closed {
		e.mu.Unlock()
		return nil, errors.New("已有下载正在进行")
	}
	job := &engine{directory: filepath.Join(root, "Exports", q.ID, q.Format), binary: binary}
	if err := job.configure(q.Format); err != nil {
		e.mu.Unlock()
		return nil, errors.New("创建下载目录失败")
	}
	ctx, cancel := context.WithCancel(context.Background())
	e.job = job
	e.cancel = cancel
	e.saved = 0
	e.total = q.Last - q.First + 1
	e.output = ""
	e.message = "正在准备下载"
	e.mu.Unlock()
	go func() {
		defer cancel()
		started := time.Now().Add(-2 * time.Second)
		err := job.fetch(ctx, q.ID, q.First, q.Last, func(count int) { e.mu.Lock(); e.saved = count; e.message = "正在下载"; e.mu.Unlock() })
		job.close()
		e.mu.Lock()
		defer e.mu.Unlock()
		e.job = nil
		if err == nil && e.saved > 0 {
			e.output, err = saveOutput(job.directory, q, started)
		}
		if err != nil || e.output == "" {
			e.message = "下载未完成，请检查网络、空间和书源后重试。"
			return
		}
		if e.saved == e.total {
			e.message = "下载完成"
		} else {
			e.message = "部分章节未取得，已保存可用内容"
		}
	}()
	return e.status(), nil
}

// saveOutput 将新生成的成品复制到下载文件夹，避免覆盖。找不到目标、没有写入权限或磁盘空间不足时返回错误。
func saveOutput(directory string, q request, started time.Time) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	base := filepath.Join(home, "Downloads", "Tomato-Novel-Read")
	if err = os.MkdirAll(base, 0700); err != nil {
		return "", err
	}
	pattern := "*." + q.Format
	if q.Format == "bulk_txt" {
		pattern = filepath.Join("*", "*.txt")
	}
	files, err := filepath.Glob(filepath.Join(directory, pattern))
	if err != nil {
		return "", err
	}
	output := ""
	for _, path := range files {
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.ModTime().Before(started) {
			continue
		}
		if output == "" {
			output, err = os.MkdirTemp(base, fmt.Sprintf("%s_%d-%d_", q.ID, q.First, q.Last))
			if err != nil {
				return "", err
			}
		}
		if err := copyBook(path, filepath.Join(output, filepath.Base(path))); err != nil {
			return "", err
		}
	}
	if output == "" {
		return "", errors.New("未找到生成的电子书")
	}
	return output, nil
}

// copyBook 把一本电子书或一章复制到新文件。发生错误时删除本次未完成的副本，保留引擎缓存。
func copyBook(from, to string) error {
	source, err := os.Open(from)
	if err != nil {
		return err
	}
	defer source.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, source)
	err = out.Close()
	if copyErr != nil {
		err = copyErr
	}
	if err != nil {
		_ = os.Remove(to)
	}
	return err
}

// openFolder 仅打开上一次成功导出时生成的固定路径，尚无输出时不执行命令。
func (e *exporter) openFolder() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.output == "" {
		return nil
	}
	return exec.Command("/usr/bin/open", e.output).Run()
}

// close 取消进行中的任务并释放应用启动的引擎，重复关闭安全。
func (e *exporter) close() {
	e.mu.Lock()
	e.closed = true
	if e.cancel != nil {
		e.cancel()
	}
	job := e.job
	e.mu.Unlock()
	if job != nil {
		job.close()
	}
}
