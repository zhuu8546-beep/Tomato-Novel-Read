package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"html"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"

	"time"
)

// metadata 对应引擎状态文件的轻量概要，不将下载正文载入书架。
type metadata struct {
	Title  string `json:"book_name"`
	Author string `json:"author"`
	Count  int    `json:"chapter_count"`
}

// chapter 用字符串保存长 ID。返回目录时只有 ID 与书名，读取单章后才附带段落。
type chapter struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Content    string   `json:"content,omitempty"`
	Paragraphs []string `json:"paragraphs,omitempty"`
}

// catalog 同时用于本地书架和章节列表，source 让页面区分缓存与在线目录。
type catalog struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Author   string    `json:"author"`
	Source   string    `json:"source,omitempty"`
	Cover    string    `json:"cover,omitempty"`
	Chapters []chapter `json:"chapters,omitempty"`
}

// library 只维护当前书的章节正文。目录和历史记录独立持久化，旧书库保持只读。
type library struct {
	mu        sync.Mutex
	engine    *engine
	old, root string
	active    catalog
	texts     map[string]chapter
}

const chapterFile = "downloaded_chapters.jsonl"

var (
	validID       = regexp.MustCompile("^[0-9]{6,22}$")
	links         = regexp.MustCompile(`(?is)<a\b[^>]*href=["']/reader/([0-9]{6,22})["'][^>]*>(.*?)</a>`)
	tags          = regexp.MustCompile(`<[^>]*>`)
	breaks        = regexp.MustCompile(`(?i)<(?:/p|/div|br\s*/?)\s*>`)
	bookName      = regexp.MustCompile(`(?s)<h1[^>]*>(.*?)</h1>`)
	authorName    = regexp.MustCompile(`(?s)author-name-text"[^>]*>(.*?)</span>`)
	countPattern  = regexp.MustCompile(`directory-dot.{0,85}?(\d{1,6})(?:<!-- -->)?章`)
	numberPattern = regexp.MustCompile(`^\s*第\s*(\d{1,8})\s*[回章节话]`)
)

// atomicWrite 在同一目录内换名写入，失败保留原记录并清理临时文件。传入受控路径及 JSON 内容，返回文件错误。
func atomicWrite(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

// header 只读取下载器状态文件开头的书目信息。缺少或损坏的文件返回零值，避免订阅大段正文。
func header(folder string) metadata {
	var out metadata
	f, err := os.Open(filepath.Join(folder, "status.json"))
	if err != nil {
		return out
	}
	defer f.Close()
	decoder := json.NewDecoder(io.LimitReader(f, 128<<10))
	if _, err := decoder.Token(); err != nil {
		return out
	}
	for decoder.More() {
		name, err := decoder.Token()
		if err != nil || name == "downloaded" {
			break
		}
		switch name {
		case "author":
			err = decoder.Decode(&out.Author)
		case "book_name":
			err = decoder.Decode(&out.Title)
		case "chapter_count":
			err = decoder.Decode(&out.Count)
		default:
			var ignored json.RawMessage
			err = decoder.Decode(&ignored)
		}
		if err != nil {
			break
		}
	}
	return out
}

// folders 按优先级列出只读原书库与本应用缓存。未指定原书库时不访问当前工作目录。
func (l *library) folders() []string {
	if l.old == "" || l.old == l.engine.directory {
		return []string{l.engine.directory}
	}
	return []string{l.old, l.engine.directory}
}

// shelf 从本地文件组装书架，不访问网络。重复 ID 合并，封面过大及不完整条目自动跳过。
func (l *library) shelf() []catalog {
	entries := []catalog{}
	seen := map[string]bool{}
	for _, root := range l.folders() {
		books, _ := os.ReadDir(root)
		for _, dir := range books {
			id := dir.Name()
			if !dir.IsDir() || !validID.MatchString(id) || seen[id] {
				continue
			}
			path := filepath.Join(root, id)
			if info, err := os.Stat(filepath.Join(path, chapterFile)); err != nil || info.Size() == 0 {
				continue
			}
			data := header(path)
			if data.Title == "" {
				continue
			}
			book := catalog{ID: id, Title: data.Title, Author: data.Author}
			for _, ext := range []string{"jpg", "png", "webp", "jpeg"} {
				name := filepath.Join(path, "cover."+ext)
				if info, err := os.Stat(name); err == nil && info.Size() < 900000 {
					if b, err := os.ReadFile(name); err == nil {
						book.Cover = "data:" + http.DetectContentType(b) + ";base64," + base64.StdEncoding.EncodeToString(b)
						break
					}
				}
			}
			seen[id] = true
			entries = append(entries, book)
		}
	}
	return entries
}

// field 提取首个匹配的纯文本字段，找不到时返回空串，不执行来源页面中的代码。
func field(source string, re *regexp.Regexp) string {
	match := re.FindStringSubmatch(source)
	if len(match) < 2 {
		return ""
	}
	return strings.TrimSpace(html.UnescapeString(tags.ReplaceAllString(match[1], "")))
}

// online 从书籍页的目录区域提取顺序。遇到部分目录、重定向失败或超时，返回空目录供调用者回退。
func online(ctx context.Context, id string) catalog {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "https://fanqienovel.com/page/"+id, nil)
	if err != nil {
		return catalog{}
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X) Reader/1.0")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		return catalog{}
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return catalog{}
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 12<<20))
	if err != nil {
		return catalog{}
	}
	page := string(data)
	_, directory, found := strings.Cut(page, "page-directory-content")
	if !found {
		return catalog{}
	}
	book := catalog{ID: id, Title: field(page, bookName), Author: field(page, authorName), Source: "在线目录"}
	seen := map[string]bool{}
	for _, item := range links.FindAllStringSubmatch(directory, -1) {
		if seen[item[1]] {
			continue
		}
		seen[item[1]] = true
		title := html.UnescapeString(tags.ReplaceAllString(item[2], ""))
		book.Chapters = append(book.Chapters, chapter{ID: item[1], Title: strings.TrimSpace(title)})
	}
	expected, _ := strconv.Atoi(field(page, countPattern))
	if expected > len(book.Chapters) {
		return catalog{}
	}
	return book
}

// readLines 解析独立的 JSON 行并按章节 ID 关联正文。末行未写完时跳过；返回本次新增的章节元数据。
func readLines(path string, texts map[string]chapter) []chapter {
	f, err := os.Open(filepath.Join(path, chapterFile))
	if err != nil {
		return nil
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	s.Buffer(make([]byte, 65536), 16<<20)
	var added []chapter
	for s.Scan() {
		var row chapter
		if json.Unmarshal(s.Bytes(), &row) != nil || !validID.MatchString(row.ID) || strings.TrimSpace(row.Content) == "" {
			continue
		}
		if _, exists := texts[row.ID]; !exists {
			added = append(added, chapter{ID: row.ID, Title: row.Title})
		}
		texts[row.ID] = row
	}
	return added
}

// offline 在缺少快照时排序旧缓存。仅全部章号可解析且不重复时按章号排列，否则按章节 ID 稳定排序。
func offline(texts map[string]chapter) []chapter {
	chapters := make([]chapter, 0, len(texts))
	numbers := map[string]int{}
	used := map[int]bool{}
	numeric := true
	for key, row := range texts {
		chapters = append(chapters, chapter{ID: key, Title: row.Title})
		n, err := strconv.Atoi(field(row.Title, numberPattern))
		if err != nil || used[n] {
			numeric = false
		}
		numbers[key] = n
		used[n] = true
	}
	sort.Slice(chapters, func(i, j int) bool {
		a, b := chapters[i].ID, chapters[j].ID
		if numeric {
			return numbers[a] < numbers[b]
		}
		return a < b
	})
	return chapters
}

// snapshot 返回经过校验的书号所对应的目录快照位置，不接受用户提供的任意路径。
func (l *library) snapshot(id string) string { return filepath.Join(l.root, "catalog-"+id+".json") }

// open 优先获取在线目录，其次使用快照、原缓存或书源概要。未得到有效总数时返回错误，不更换当前书。
func (l *library) open(ctx context.Context, id string) (catalog, error) {
	if !validID.MatchString(id) {
		return catalog{}, errors.New("请输入正确的书籍 ID")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	book := online(ctx, id)
	texts := make(map[string]chapter)
	var head metadata
	for _, dir := range l.folders() {
		path := filepath.Join(dir, id)
		if head.Title == "" {
			head = header(path)
		}
		readLines(path, texts)
	}
	if len(book.Chapters) == 0 {
		if data, err := os.ReadFile(l.snapshot(id)); err == nil {
			var cached catalog
			if json.Unmarshal(data, &cached) == nil && cached.ID == id {
				book = cached
				book.Source = "缓存目录"
			}
		}
	}
	if len(book.Chapters) == 0 && len(texts) > 0 {
		book = catalog{ID: id, Source: "本地目录", Chapters: offline(texts)}
	}
	if len(book.Chapters) == 0 {
		meta, err := l.engine.preview(ctx, id)
		if err != nil || meta.Count < 1 || meta.Count > 100000 {
			return catalog{}, errors.New("未取得目录，请核对 ID 或网络后重试")
		}
		book = catalog{ID: id, Source: "按序号阅读", Title: meta.Title, Author: meta.Author}
		for i := 1; i <= meta.Count; i++ {
			book.Chapters = append(book.Chapters, chapter{Title: "第 " + strconv.Itoa(i) + " 章"})
		}
	}
	if head.Title != "" {
		book.Title = head.Title
	}
	if book.Title == "" {
		book.Title = "书籍 " + id
	}
	if book.Author == "" {
		book.Author = head.Author
	}
	if book.Source == "在线目录" || book.Source == "按序号阅读" {
		data, _ := json.Marshal(book)
		if err := atomicWrite(l.snapshot(id), data); err != nil {
			return catalog{}, errors.New("目录保存失败，请检查磁盘空间")
		}
	}
	l.active = book
	l.texts = texts

	book.Chapters = append([]chapter(nil), book.Chapters...)
	return book, nil
}

// read 每次仅读取所选章节。下标越界或书号不匹配则报错。
func (l *library) read(ctx context.Context, id string, pos int) (chapter, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if id != l.active.ID || pos < 0 || pos >= len(l.active.Chapters) {
		return chapter{}, errors.New("目录已更新，请重新打开本书")
	}
	item := l.active.Chapters[pos]
	row, exists := l.texts[item.ID]
	if !exists {
		if err := l.engine.fetch(ctx, id, pos+1, pos+1, nil); err != nil {
			return chapter{}, errors.New("章节加载失败，请检查网络后重试")
		}
		added := readLines(filepath.Join(l.engine.directory, id), l.texts)
		if item.ID == "" && len(added) == 1 {
			item = added[0]
			l.active.Chapters[pos] = item
			data, _ := json.Marshal(l.active)
			if err := atomicWrite(l.snapshot(id), data); err != nil {
				return chapter{}, errors.New("无法更新本地目录")
			}
		}
		row, exists = l.texts[item.ID]
		if !exists {
			return chapter{}, errors.New("未找到匹配的章节，请刷新目录")
		}
	}
	clean := html.UnescapeString(tags.ReplaceAllString(breaks.ReplaceAllString(row.Content, "\n"), ""))
	for _, line := range strings.Split(clean, "\n") {
		if p := strings.TrimSpace(line); p != "" {
			item.Paragraphs = append(item.Paragraphs, p)
		}
	}
	if len(item.Paragraphs) == 0 {
		return chapter{}, errors.New("本章暂无文字内容")
	}
	return item, nil
}
