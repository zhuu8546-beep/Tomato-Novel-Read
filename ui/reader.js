'use strict';
/** 随程序内置的线型图标。页面不加载外部字体、脚本或图片。 */
const glyphs={
 books:'M4 4h4v16H4zM10 4h4v16h-4M16 5l3-1 3 15-3 1z',
 history:'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l4 2',
 moon:'M20.5 15A9 9 0 0 1 9 3.5 9 9 0 1 0 20.5 15Z',
 sun:'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15.5 15.5 21 21',
 left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',list:'M4 5h.5M4 12h.5M4 19h.5M9 5h12M9 12h12M9 19h12',
 locate:'M12 2v4M12 18v4M2 12h4M18 12h4M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 sort:'M6 4v16m-4-4 4 4 4-4M11 5h10M11 10h7M13 15h3',
 reload:'M20 5v5h-5M20 10a8 8 0 1 0 0 5'
};
/** 输入固定图标名，返回 SVG 节点，未定义名称用书籍图标占位。 */
function icon(key){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','i');svg.setAttribute('aria-hidden','true');
 path.setAttribute('d',glyphs[key]||glyphs.books);svg.append(path);return svg;
}
for(const node of document.querySelectorAll('[data-symbol]'))node.prepend(icon(node.dataset.symbol));
/** 输入静态控件 ID，返回页面节点，找不到时返回 null。 */
const byId=id=>document.getElementById(id);
/** 用纯文本构造节点。可省略显示值及样式名，避免将小说内容作为页面标记解释。 */
function element(tag,value='',style=''){
 const node=document.createElement(tag);node.textContent=value;node.className=style;return node;
}
const viewport=byId('scroll'),article=byId('article'),toc=byId('toc'),more=byId('more');
/** 保存按请求编号匹配的应答；后台消息可以乱序到达。 */
let serial=0;
const waiting=new Map();
/** 接收本地桌面宿主的响应。已离开页面或重复到达的序号直接忽略。 */
function receive(data){
 const job=waiting.get(data.seq);
 if(!job)return;
 waiting.delete(data.seq);
 if(data.error)job.reject(new Error(data.error));else job.resolve(data.value);
}
const desktop=window.chrome?.webview;
if(desktop)desktop.addEventListener('message',event=>receive(event.data));
/** 输入操作名和参数对象，返回异步原生调用。失败时 Promise 拒绝并携带面向用户的中文错误。 */
function call(action,params={}){
 const seq=String(++serial);
 return new Promise((resolve,reject)=>{
  waiting.set(seq,{resolve,reject});
  const request={action,seq,...params};
  if(desktop){desktop.postMessage(request);return;}
  // macOS 由应用自身的回环服务处理，随应用退出而关闭。
  fetch('./api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})
   .then(response=>response.json()).then(receive)
   .catch(()=>receive({seq,error:'阅读服务已断开，请重新打开Tomato-Novel-Read。'}));
 });
}
let toastTimer;
/** 显示短时提示。新消息到达时替换旧提示，空值退回通用说明。 */
function notice(text){
 clearTimeout(toastTimer);byId('toast').textContent=text||'请稍后重试';byId('toast').hidden=false;
 toastTimer=setTimeout(()=>byId('toast').hidden=true,4000);
}
/** 偏好和按书籍 ID 索引的续读记录。历史只存定位数据，正文留在各自的缓存文件中。 */
let state={history:{},size:22,auto:true,dark:false,hideToc:false};
let shelf=[],recentOnly=false,book=null,current=-1,descending=false;
/** 版本号隔离过期的联网结果，防止快速切换目录或返回书架后出现上一章内容。 */
let generation=0,busy=false,opening=false,scrollTimer,saveTimer,layoutTimer,loadingError=false;
let selected=null,buttons=[],lastAnchor=null;
/** 仅在正文向下移动时自动续章，恢复段落和布局变化引起的滚动不算主动翻页。 */
let previousScrollTop=0;
const orderedHistory=()=>Object.values(state.history).sort((a,b)=>b.at-a.at);
const limit=(n,min,max)=>Math.max(min,Math.min(n,max));
/** 只持久化用户进度与阅读设置，合并连续滚动事件。失败时显示实际错误，不静默丢失。 */
function persist(now=false){
 clearTimeout(saveTimer);
 const save=()=>call('save',{state:JSON.stringify(state)}).catch(error=>notice(error.message));
 if(now)save();else saveTimer=setTimeout(save,220);
}
/** 设置配色、字号、自动续章和目录可见性。限制字号避免极端设置使正文无法阅读。 */
function preferences(){
 const requested=state.theme||(state.dark?'black':'default');
 const theme=themes.some(([key])=>key===requested)?requested:'default';
 const editor=isEditor(theme);
 const size=limit(editor?(+state.editorSize||16):(+state.size||22),editor?12:16,36);
 document.documentElement.dataset.theme=theme;
 document.documentElement.classList.toggle('dark',['black','idea','vscode'].includes(theme));
 document.documentElement.style.setProperty('--size',size+'px');
 byId('font').textContent=size;byId('minus').disabled=size<=(editor?12:16);byId('plus').disabled=size>=36;
 byId('autoNext').checked=state.auto;byId('aside').hidden=state.hideToc;
 byId('theme').title='选择阅读主题';
 refreshWorkspace();
}
/** 读取本地书架概览，补入尚未有封面的阅读记录。没有本地书籍时保留输入入口。 */
async function listShelf(){
 try{shelf=await call('shelf');}catch(error){notice(error.message);}
 paintShelf();
}
/** 重绘书架，支持按阅读时间、书名、作者或 ID 筛选；缺失的封面显示图标。 */
function paintShelf(){
 const history=orderedHistory(),latest=history[0],again=byId('again'),box=byId('shelf');
 renderRecentFiles(history);
 again.hidden=!latest;
 if(latest){
  again.querySelector('span').textContent='《'+latest.title+'》 · '+latest.chapter;
  again.onclick=()=>openBook(latest.id);
 }
 byId('allBooks').classList.toggle('selected',!recentOnly);
 byId('recent').classList.toggle('selected',recentOnly);
 const local=new Map(shelf.map(entry=>[entry.id,entry]));
 const entries=recentOnly?history.map(entry=>({...local.get(entry.id),...entry})):
 [...history.filter(entry=>!local.has(entry.id)),...shelf];
 const term=byId('filterBooks').value.trim().toLowerCase();
 box.replaceChildren();
 for(const item of entries){
  if(![item.title,item.author,item.id].join(' ').toLowerCase().includes(term))continue;
  const card=element('button','','book'),cover=element('span','','cover'),details=element('span','','bookInfo');
  // 项目列表和新标签页以书名首字区分书籍。普通书架优先保留本地封面。
  if(activeTheme()==='vscode')cover.append(toolIcon('folder'));
  else if(activeTheme()==='browser'||activeTheme()==='idea')cover.textContent=Array.from(item.title||'书')[0];
  else cover.append(icon('books'));
  if(item.cover){
   const image=element('img');image.alt='';image.src=item.cover;image.onerror=()=>image.remove();cover.append(image);
  }
  const mark=state.history[item.id];
  const label=mark?'读至 '+mark.chapter:'尚未阅读';
  details.append(element('b',item.title),element('small',item.author||'作者未知','ellipsis'),element('small',label,'ellipsis'+(mark?' position':'')));
  card.append(cover,details);card.title=item.title+'\n'+label;card.onclick=()=>openBook(item.id);box.append(card);
 }
 if(!box.childElementCount)box.append(element('div',term?'没有匹配的书籍':recentOnly?'阅读后，进度会保存在这里。':'输入书籍 ID 即可开始阅读。','empty'));
}
/** 切换到书架或阅读历史，记录退出前的可见章节，使未完成请求失效。 */
function goHome(toHistory){
 if(book){record();persist(true);}
 ++generation;busy=opening=false;book=null;current=-1;lastAnchor=null;
 byId('reader').hidden=true;byId('backGroup').hidden=true;byId('home').hidden=false;
 byId('download').hidden=!exportStatus.running&&!exportStatus.output;
 byId('openButton').disabled=false;byId('openButton').textContent='开始阅读';
 recentOnly=toHistory;byId('filterBooks').value='';article.replaceChildren();toc.replaceChildren();
 byId('home').scrollTop=0;byId('bookId').value='';refreshWorkspace();paintShelf();listShelf();
}
/** 提取数字书号、书籍参数或允许的短链。保留字符串精度，忽略分享用户、设备和章节标识。 */
function parseId(raw){
 const input=raw.trim().replace(/\\([:/&?=])/g,'$1').replace(/&amp;/gi,'&');
 if(/^[0-9]{6,22}$/.test(input))return input;
 const match=input.match(/[?&](?:book_id|bookId)=([0-9]{6,22})(?![0-9])/i)
  ||input.match(/\/(?:page|book)\/([0-9]{6,22})(?![0-9])/i);
 if(match)return match[1];
 const short=input.match(/(?:https?:\/\/|^)((?:www\.)?changdunovel\.com\/t\/[a-z0-9_-]{1,96})(?![a-z0-9_-])/i);
 return short?'https://'+short[1]+'/':'';
}
/** 支持整段宣传文案。仅短链需要联网，传给宿主的地址不含查询参数或书名。 */
async function openInput(){
 const field=byId('bookId'),value=parseId(field.value);
 if(!value){notice('请输入小说 ID、书籍链接或包含链接的分享文案。');field.focus();return;}
 if(!value.startsWith('https://')){field.value=value;return openBook(value);}
 const button=byId('openButton'),token=++generation;
 button.disabled=true;button.textContent='解析链接…';
 try{
  const id=await call('resolve',{url:value});
  if(token!==generation)return;
  field.value=id;await openBook(id);
 }catch(error){if(token===generation)notice('短链接解析失败，请检查网络或粘贴展开后的链接。');}
 finally{if(!opening){button.disabled=false;button.textContent='开始阅读';}}
}
/** 按字符串书号请求目录。可选指定章序与标签页段落，默认优先恢复章节 ID。失败保留当前界面并提示。 */
async function openBook(id,requestedPosition=null,tabLocation=null){
 if(opening)return;
 if(!id){notice('请输入数字书籍 ID，或粘贴含书籍 ID 的详情页链接。');byId('bookId').focus();return;}
 if(book)record();
 opening=true;
 const token=++generation;
 byId('openButton').disabled=true;byId('openButton').textContent='读取目录…';byId('reload').disabled=true;
 try{
  const result=await call('open',{id});
  if(token!==generation)return;
  // 切书或刷新时，旧正文不能被记作新书的阅读进度。
  article.replaceChildren();more.replaceChildren();
  book=result;current=-1;busy=false;lastAnchor=null;descending=false;
  resetExplorer();refreshWorkspace();
  byId('download').hidden=false;
  byId('reader').hidden=false;byId('home').hidden=true;byId('backGroup').hidden=false;
  byId('bookTitle').textContent=book.title;byId('bookTitle').title=book.title+' · '+book.id;
  byId('bookInfo').textContent=[book.author,book.chapters.length+' 章',book.source].filter(Boolean).join(' · ');
  byId('bookInfo').title=byId('bookInfo').textContent;

  byId('query').value='';drawToc();
  const mark=state.history[id];
  let pos=mark?.key ? book.chapters.findIndex(c=>c.id===mark.key):-1;
  if(pos<0)pos=limit(mark?.position||0,0,book.chapters.length-1);
  if(Number.isInteger(requestedPosition)){
   const target=limit(requestedPosition,0,book.chapters.length-1);
   load(target,false,tabLocation||(target===pos?mark:null));
  }else load(pos,false,mark);
 }catch(error){if(token===generation)notice(error.message);}
 finally{
  opening=false;byId('reload').disabled=false;byId('openButton').disabled=false;byId('openButton').textContent='开始阅读';
 }
}
/** 根据目录顺序和输入筛选章节。纯数字先匹配目录序号，其余按标题部分匹配，隐藏章节不会改变实际序号。 */
function drawToc(){
 const query=byId('query').value.trim().toLowerCase(),fragment=document.createDocumentFragment();
 buttons=[];selected=null;
 let indexes=book.chapters.map((_,i)=>i);
 if(descending)indexes.reverse();
 if(/^\d+$/.test(query)&&+query>0&&+query<=indexes.length)indexes=[+query-1];
 else if(query)indexes=indexes.filter(i=>book.chapters[i].title.toLowerCase().includes(query));
 for(const i of indexes){
  const title=book.chapters[i].title,node=element('button','','item ellipsis');
  fillChapterRow(node,title);
  node.title=(i+1)+' / '+book.chapters.length+'　'+title;node.dataset.index=i;
  buttons[i]=node;fragment.append(node);
 }
 toc.replaceChildren(fragment);
 if(!toc.childElementCount)toc.append(element('div','没有匹配的章节','empty'));
 byId('sort').title=descending?'切换为正序':'切换为倒序';
 byId('sort').style.transform=descending?'scaleY(-1)':'';
 focusChapter(true);
}
/** 更新目录高亮。只有目标越出可见区域或手动定位时才移动侧栏，保证滚动正文不抢占目录操作。 */
function focusChapter(center=false){
 selected?.classList.remove('selected');selected=buttons[current];
 if(!selected)return;
 selected.classList.add('selected');
 const bounds=selected.getBoundingClientRect(),outer=toc.getBoundingClientRect();
 if(center||bounds.top<outer.top||bounds.bottom>outer.bottom)toc.scrollTop+=bounds.top-outer.top-toc.clientHeight/2+bounds.height/2;
}
/** 在滚动容器顶部定位阅读段落，返回章序、段落序及段内偏移比例，供字号、窗口宽度变化后恢复。 */
function anchor(){
 if(!book||!article.children.length)return null;
 const edge=viewport.getBoundingClientRect().top;
 let section=article.firstElementChild;
 for(const node of article.children){if(node.getBoundingClientRect().top<=edge+18)section=node;else break;}
 const nodes=section.children;
 let left=0,right=nodes.length;
 while(left+1<right){
  const mid=(left+right)>>1;
  if(nodes[mid].getBoundingClientRect().top<=edge)left=mid;else right=mid;
 }
 const box=nodes[left].getBoundingClientRect(),bounds=section.getBoundingClientRect();
 const fraction=limit((edge-bounds.top)/Math.max(1,bounds.height-viewport.clientHeight),0,1);
 return {position:+section.dataset.index,paragraph:left,offset:(edge-box.top)/Math.max(1,box.height),fraction};
}
/** 恢复锚点对应段落的视口位置。若段落已改变则限制在有效范围，首次打开停留在章首。 */
function restore(mark){
 if(!mark)return;
 const section=article.querySelector('section[data-index="'+Number(mark.position)+'"]');
 if(!section)return;
 // 章首存在主题特有的顶部留白。切换布局时以整章顶部为基准，避免标题逐次上移。
 if(!mark.paragraph&&!mark.fraction){
  viewport.scrollTop+=section.getBoundingClientRect().top-viewport.getBoundingClientRect().top;
  return;
 }
 const node=section.children[limit(mark.paragraph||0,0,section.children.length-1)];
 const box=node.getBoundingClientRect();
 viewport.scrollTop+=box.top-viewport.getBoundingClientRect().top+(mark.offset||0)*box.height;
}
/** 更新当前章控件和单本历史；仅已显示的正文参与记录，不会因预取先跳到下一章。 */
function record(){
 const mark=anchor();
 if(!mark)return;
 lastAnchor=mark;
 if(mark.position!==current){current=mark.position;focusChapter();}
 const part=book.chapters[current];
 byId('currentName').textContent=part.title;
 byId('prev').disabled=current<=0;byId('next').disabled=current>=book.chapters.length-1;
 byId('progress').textContent=(current+1)+' / '+book.chapters.length+' 章　·　本章 '+Math.round(mark.fraction*100)+'%';
 updateChapterChrome(mark);
 state.history[book.id]={...mark,id:book.id,title:book.title,author:book.author,key:part.id,chapter:part.title,at:Date.now()};
}
/** 供桌面关闭事件读取最新位置。页面尚未显示正文时原样保留上一次有效状态。 */
window.captureState=()=>{record();return state;};
/** 底部显示下一章按钮或完结提示；加载失败由调用者单独保留重试入口。 */
function footer(){
 if(!article.lastElementChild)return;
 const pos=+article.lastElementChild.dataset.index+1;more.replaceChildren();
 if(pos>=book.chapters.length){
  more.append(element('span','已读至目录末尾'));return;
 }
 const button=element('button','下一章　'+book.chapters[pos].title,'ellipsis');
 button.style.maxWidth='100%';button.onclick=()=>load(pos);more.append(button);
}
/** 请求指定章节，追加模式保持现有位置；手动选章优先。过期请求直接丢弃，只保留最近五章以限制长时间滚动的内存消耗。 */
async function load(position,append=false,mark=null){
 if(!book||position<0||position>=book.chapters.length||(append&&busy))return;
 if(!append&&article.children.length){record();persist(true);}
 const id=book.id,token=++generation;
 busy=true;loadingError=false;
 if(!append){
  article.replaceChildren();current=position;focusChapter(true);lastAnchor=null;
  byId('currentName').textContent=book.chapters[position].title;
  byId('progress').textContent=(position+1)+' / '+book.chapters.length+' 章';
  byId('prev').disabled=position===0;byId('next').disabled=position===book.chapters.length-1;
  viewport.scrollTop=0;previousScrollTop=0;
  updateChapterChrome({position,paragraph:0});
 }
 more.replaceChildren(element('span',append?'正在加载下一章…':'正在读取正文…','busy empty'));
 // 在线章节的响应时间受书源影响，慢请求期间仍允许改选其他章节。
 const slowNotice=setTimeout(()=>{
  if(token===generation&&busy&&more.firstElementChild)
   more.firstElementChild.textContent='书源响应较慢，正在等待第 '+(position+1)+' 章…';
 },4500);
 try{
  let result=await call('read',{id,position});
  if(token!==generation)return;
  if(append&&!state.auto){footer();return;}
  const chapter=book.chapters[position];chapter.id=result.id;chapter.title=result.title;
  if(buttons[position])fillChapterRow(buttons[position],chapter.title);
  const section=element('section');section.dataset.index=position;section.append(element('h2',chapter.title));
  for(const paragraph of result.paragraphs){
   const line=element('p',paragraph);
   if(/^[“「『]/.test(paragraph.trim()))line.className='dialogue';
   section.append(line);
  }
  const before=append?anchor():null;
  article.append(section);
  if(article.children.length>5&&before&&+article.firstElementChild.dataset.index<before.position)article.firstElementChild.remove();
  footer();
  if(append)restore(before);
  else{
   viewport.scrollTop=0;
   if(mark)restore({...mark,position});
   viewport.focus({preventScroll:true});
  }
  previousScrollTop=viewport.scrollTop;
  record();persist();scheduleOverview();
 }catch(error){
  if(token!==generation)return;
  loadingError=true;
  const again=element('button','重新加载');again.onclick=()=>load(position,append,mark);
  more.replaceChildren(element('span',error.message,'empty'),again);
 }finally{clearTimeout(slowNotice);if(token===generation)busy=false;}
}
/** 在章末前约两屏预取一章，短章不连锁预取。已到末章、关闭开关或上次失败时不触发。 */
function maybeAppend(){
 if(!state.auto||!book||busy||opening||loadingError||!article.lastElementChild)return;
 const gap=viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight;
 const tail=article.lastElementChild;
 if(+tail.dataset.index!==anchor()?.position)return;
 if(gap<Math.max(220,viewport.clientHeight*2.2))load(+tail.dataset.index+1,true);
}
/** 改变字号或侧栏宽度前后使用同一阅读锚点，防止换行导致跳页。 */
function relayout(){
 const mark=anchor()||lastAnchor;
 preferences();restore(mark);previousScrollTop=viewport.scrollTop;
 record();focusChapter(true);persist(true);scheduleOverview();
}
viewport.addEventListener('scroll',()=>{
 clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{record();persist();},90);
 const movingDown=viewport.scrollTop>previousScrollTop;
 previousScrollTop=viewport.scrollTop;
 if(movingDown)maybeAppend();
 positionOverview();
});
viewport.addEventListener('wheel',e=>{if(e.deltaY>0)maybeAppend();},{passive:true});
window.addEventListener('resize',()=>{
 clearTimeout(layoutTimer);layoutTimer=setTimeout(()=>{restore(lastAnchor);previousScrollTop=viewport.scrollTop;record();scheduleOverview();},100);
});
toc.onclick=e=>{const node=e.target.closest('[data-index]');if(node)load(+node.dataset.index);};
byId('query').oninput=()=>{expandTree(true);drawToc();};
byId('query').onkeydown=e=>{if(e.key==='Enter')toc.querySelector('button')?.click();};
byId('locate').onclick=()=>{byId('query').value='';expandTree(true);drawToc();};
byId('sort').onclick=()=>{descending=!descending;drawToc();};
byId('reload').onclick=()=>openBook(book.id);
byId('prev').onclick=()=>load(current-1);byId('next').onclick=()=>load(current+1);
byId('minus').onclick=()=>changeSize(-1);byId('plus').onclick=()=>changeSize(1);
byId('toggle').onclick=()=>{state.hideToc=!state.hideToc;relayout();};
byId('autoNext').onchange=e=>{state.auto=e.target.checked;persist(true);maybeAppend();};
/*WORKSPACE*/
/** 导出任务由用户明确发起，离开阅读页时保留当前任务的进度及输出入口。 */
let exportStatus={},exportTitle='',pollTimer;
const exportControls=['format','first','last'];
/** 更新当前任务的展示，完成后显示输出目录，原书和进度不受影响。 */
function displayExport(status){
 exportStatus=status;
 syncExportTools();
 const running=status.running,meter=byId('meter');
 meter.hidden=!running;meter.max=status.total||1;meter.value=status.saved||0;
 byId('folder').hidden=!status.output;
 byId('download').textContent=running?'下载 '+status.saved+'/'+status.total:'下载';
 byId('report').textContent=[status.message, status.total?status.saved+' / '+status.total+' 章':'',status.output].filter(Boolean).join('\n');
 byId('startExport').disabled=running||!book;
 for(const key of exportControls)byId(key).disabled=running||!book;
 clearTimeout(pollTimer);
 if(running)pollTimer=setTimeout(refreshExport,1250);
 else if(!byId('exportBox').open)notice(status.message);
}
/** 本地进度轮询。偶发失败仅延迟三秒，防止重复启动下载。 */
async function refreshExport(){
 try{displayExport(await call('progress'));}catch{pollTimer=setTimeout(refreshExport,3000);}
}
byId('download').onclick=()=>{
 const running=exportStatus.running;
 byId('exportTitle').textContent=running||!book?exportTitle:book.title;
 if(!running&&book){
  byId('first').value=1;byId('last').value=book.chapters.length;
  byId('first').max=byId('last').max=book.chapters.length;
  byId('report').textContent=exportStatus.output?'上次下载\n'+exportStatus.output:'默认下载整本，保存在下载文件夹的「Tomato-Novel-Read」中。';
 }
 for(const id of [...exportControls,'startExport'])byId(id).disabled=running||!book;
 byId('exportBox').showModal();
};
byId('startExport').onclick=async()=>{
 if(!book||exportStatus.running)return;
 const first=+byId('first').value,last=+byId('last').value;
 if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>book.chapters.length){
  byId('report').textContent='请选择有效的起止章节。';return;
 }
 exportTitle=book.title;
 byId('startExport').disabled=true;
 try{displayExport(await call('export',{id:book.id,format:byId('format').value,first,last}));}
 catch(error){byId('report').textContent=error.message;byId('startExport').disabled=false;}
};
byId('folder').onclick=()=>call('folder').catch(error=>byId('report').textContent=error.message);
byId('filterBooks').oninput=paintShelf;
byId('recent').onclick=()=>{recentOnly=true;paintShelf();};
byId('allBooks').onclick=()=>{recentOnly=false;paintShelf();};
byId('history').onclick=()=>goHome(true);byId('brand').onclick=byId('back').onclick=()=>goHome(false);
byId('bookForm').onsubmit=e=>{e.preventDefault();openInput();};
document.addEventListener('keydown',e=>{
 // 弹窗内的方向键由格式选择框等控件处理，Esc 仅关闭当前弹窗。
 if(document.querySelector('dialog[open]'))return;
 if(e.target.tagName==='INPUT'||e.altKey||e.ctrlKey||e.metaKey||!book)return;
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();load(current+(e.key==='ArrowLeft'?-1:1));}
 if(e.key==='Escape')goHome(false);
 if(e.key==='PageDown'||e.key==='PageUp'){
  e.preventDefault();viewport.scrollBy(0,viewport.clientHeight*.88*(e.key==='PageDown'?1:-1));if(e.key==='PageDown')maybeAppend();
 }
});
/** 还原用户设置与阅读历史。状态读取异常时保留基本操作并提示用户。 */
async function initialize(){
 try{Object.assign(state,await call('init'));}catch(error){notice(error.message);}
 preferences();await listShelf();byId('bookId').focus();
}
/** 比较稳定版三段版本号。无效值、预发布或相同版本不提示更新。 */
function newer(tag){
 if(!/^v\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(tag))return false;
 const incoming=tag.slice(1).split('.').map(Number),current=version.slice(1).split('.').map(Number);
 for(let i=0;i<3;i++)if(incoming[i]!==current[i])return incoming[i]>current[i];
 return false;
}
/** 稳定版号供界面、更新比较和打包校验共用，启动即显示，无需等待联网。 */
const version='v1.1.0',upgrade=byId('upgrade');
upgrade.textContent=version+' · 检查更新';
let available='';
/** 启动检查完全静默。只在用户点击下载时打开对应平台的正式发行页或安装文件，不自动执行安装程序。 */
async function checkUpdate(manual){
 if(upgrade.disabled)return;
 upgrade.disabled=true;
 try{
  if(manual&&available){await call('download');return;}
  if(manual)upgrade.textContent='正在检查…';
  const tag=await call('version');
  if(newer(tag)){
   available=tag;upgrade.title='用系统浏览器下载新版本，手动替换旧程序';
   upgrade.style.color='var(--red)';
  }else if(manual&&tag)notice('当前已是最新版本。');
 }catch{ /* 版本服务不可达时不影响正常阅读。 */ }
 finally{
  upgrade.disabled=false;upgrade.textContent=available?'下载新版 '+available:version+' · 检查更新';
  byId('updateBadge').hidden=!available;byId('updateBadge').textContent=upgrade.textContent;
 }
}
upgrade.onclick=()=>checkUpdate(true);
initialize();
checkUpdate(false);
