/** 六个主题和本地实拍预览共用稳定键。读取旧配置时无法识别的键回到默认界面。 */
const themes=[
 ['default','默认'],['white','白色'],['black','黑色'],['idea','IDEA'],['vscode','VS Code'],['browser','浏览器']
];
/** 打包时内嵌小尺寸 PNG，切换主题不会向外发送任何书籍信息。 */
const themePreviews=/*PREVIEWS*/{};
const rootElement=document.documentElement;
/** 编辑器和浏览器只记录本次会话打开的章节，长期进度仍由统一的 history 管理。 */
const sessionTabs=[];
const maxSessionTabs=8;
let renderedTheme='',shownChapter='',overviewFrame=0;

/** 返回当前有效主题，页面初始化前使用默认值。 */
function activeTheme(){
 return rootElement.dataset.theme||'default';
}
/** 传入可选的主题键，返回是否启用带文件树和行号的编辑器布局。 */
function isEditor(theme=activeTheme()){
 return theme==='vscode'||theme==='idea';
}
/** 接受内置工具名称，返回对应的离线图标。常规主题里的数据目录按钮复用线型图标。 */
function toolIcon(name){
 const namespace='http://www.w3.org/2000/svg';
 const picture=document.createElementNS(namespace,'svg');
 const use=document.createElementNS(namespace,'use');
 const family=isEditor()||activeTheme()==='browser'?activeTheme():'idea';
 picture.classList.add('toolIcon');
 picture.setAttribute('aria-hidden','true');
 use.setAttribute('href','#'+family+'-'+name);
 picture.append(use);
 return picture;
}
/** 根据程序内置名称渲染工具栏。只替换图标，保留原始按钮、焦点和事件。 */
function refreshIcons(){
 for(const node of document.querySelectorAll('[data-tool]')){
  node.querySelector(':scope > .toolIcon')?.remove();
  node.prepend(toolIcon(node.dataset.tool));
 }
 for(const button of document.querySelectorAll('button[title]')){
  if(!button.textContent.trim())button.setAttribute('aria-label',button.title);
 }
}
/** 创建纯文本图标按钮，空名称的图标不占位。传入 title 作为无障碍名称。 */
function toolButton(name,title,action){
 const button=element('button');
 button.type='button';
 button.title=title;
 button.setAttribute('aria-label',title);
 if(name)button.append(toolIcon(name));
 if(action)button.dataset.action=action;
 return button;
}
/** 打开主题面板，预览图是随包分发的示例内容，缺图时仍能通过名称选择。 */
function chooseTheme(){
 const grid=byId('themes');
 grid.replaceChildren();
 for(const [key,label] of themes){
  const button=element('button');
  const image=element('img');
  image.alt='';
  if(themePreviews[key])image.src='data:image/png;base64,'+themePreviews[key];
  const caption=element('span',label);
  const checked=activeTheme()===key;
  if(checked)caption.append(toolIcon('check'));
  button.classList.toggle('selected',checked);
  button.setAttribute('aria-pressed',String(checked));
  button.append(image,caption);
  button.onclick=()=>{
   byId('palette').close();
   state.theme=key;
   relayout();
  };
  grid.append(button);
 }
 byId('palette').showModal();
 grid.querySelector('.selected')?.focus();
}
/** 根据方向增减正文大小。编辑器按 1 像素调整，常规阅读按 2 像素调整，二者互不覆盖。 */
function changeSize(direction){
 const currentSize=Number(byId('font').textContent);
 if(isEditor())state.editorSize=limit(currentSize+direction,12,36);
 else state.size=limit(currentSize+direction*2,16,36);
 relayout();
}
/** 使用真实章名和主题对应的视图后缀生成显示名称，不修改书源标题和导出文件名。 */
function fileLabel(title){
 if(!isEditor())return title;
 return title+(activeTheme()==='vscode'?'.md':'.txt');
}
/** 更新一条目录项的纯文本与文件图标。只在渲染或正文返回时调用，避免每次滚动重绘目录。 */
function fillChapterRow(row,title){
 row.replaceChildren();
 if(isEditor())row.append(toolIcon('chapter'));
 row.append(element('span',fileLabel(title),'ellipsis'));
}
/** 生成工作区左栏的最近书目。没有历史时隐藏小标题，不添加示例书籍。 */
function renderRecentFiles(history){
 const files=byId('recentFiles');
 files.replaceChildren();
 if(!isEditor())return;
 byId('recentHeading').hidden=!history.length;
 for(const item of history){
  const row=toolButton('folder',item.title);
  row.append(element('span',item.title,'ellipsis'));
  row.onclick=()=>openBook(item.id);
  files.append(row);
 }
 for(const key of ['shelf','history']){
  const recent=key==='history';
  document.querySelector('#welcomePanel [data-action="'+key+'"]').classList.toggle('active',recent===recentOnly);
 }
}
/** 设置两级目录的展开状态。折叠整棵树时一并隐藏正文文件夹；搜索或定位时保证两级都展开。 */
function expandTree(expanded,root=true){
 if(root){
  byId('treeRoot').setAttribute('aria-expanded',String(expanded));
  byId('treeGroup').hidden=!expanded;
 }
 byId('treeGroup').setAttribute('aria-expanded',String(expanded));
 toc.hidden=!expanded;
}
/** 更换书籍、主题时恢复文件树，防止在传统主题下残留隐藏的目录。 */
function resetExplorer(){
 expandTree(true);
 byId('aside').classList.remove('searching');
 byId('query').value='';
}
/** 根据阅读位置生成本地地址，仅支持此应用内的书籍和章序。不会向外部浏览器发送内容。 */
function localAddress(){
 return book&&current>=0?'reader://book/'+book.id+'/chapter/'+(current+1):'';
}
/** 按用户输入打开地址。已编码的本地地址校验书号与序号，其他输入交给原有的分享解析器。 */
async function navigateAddress(event){
 event.preventDefault();
 const address=byId('address');
 const value=address.value.trim();
 const local=/^reader:\/\/book\/(\d{6,22})\/chapter\/([1-9]\d{0,5})$/.exec(value);
 if(!local&&!parseId(value)){
  notice('请输入书籍 ID、分享链接或本地阅读地址。');
  address.select();
  return;
 }
 address.blur();
 address.value=localAddress();
 if(local)return openBook(local[1],Number(local[2])-1);
 byId('bookId').value=value;
 await openInput();
 address.value=localAddress();
}
/** 生成标签的稳定标识，书号以字符串保存，章序只在当前目录有效。 */
function tabKey(id,position){
 return id+'/'+position;
}
/** 打开指定标签。跨书重新取目录，同一本书内使用已加载的章序，避免重复访问书源。 */
function selectTab(tab){
 if(!tab)return goHome(false);
 if(tab.id!==book?.id)return openBook(tab.id,tab.position,tab.location);
 if(tab.position!==current)load(tab.position,false,tab.location);
 else viewport.focus({preventScroll:true});
}
/** 关闭标签后保留其他标签和历史。只有当前标签被移除时才跳到相邻标签或书架。 */
function closeTab(tab){
 const index=sessionTabs.indexOf(tab);
 if(index<0)return;
 sessionTabs.splice(index,1);
 if(book?.id===tab.id&&current===tab.position)selectTab(sessionTabs[index]||sessionTabs[index-1]);
 renderTabs();
}
/** 显示会话中访问的章节，激活项可通过关闭按钮退出，未读章节不创建标签也不发请求。 */
function renderTabs(){
 const browser=activeTheme()==='browser';
 if(!browser&&!isEditor())return;
 const host=byId(browser?'browserTabs':'editorTabs');
 host.replaceChildren();
 if(browser){
  const start=toolButton('books','本地书架','shelf');
  start.className='startTab';
  start.classList.toggle('active',!book);
  start.append(element('span',recentOnly&&!book?'阅读历史':'书架','ellipsis'));
  host.append(start);
 }
 for(const tab of sessionTabs){
  const active=tab.id===book?.id&&tab.position===current;
  const title=tab.book+' · '+tab.title;
  const entry=element('div','','fileTab'+(active?' active':''));
  const open=toolButton(browser?'book':'chapter',title);
  open.append(element('span',fileLabel(tab.title),'ellipsis'));
  open.setAttribute('aria-current',String(active));
  open.onclick=()=>selectTab(tab);
  const close=toolButton('close','关闭 '+tab.title);
  close.className='closeTab';
  close.onclick=()=>closeTab(tab);
  entry.append(open,close);
  host.append(entry);
 }
 const active=host.querySelector('.active');
 if(active)host.scrollLeft=Math.max(0,active.offsetLeft-(host.clientWidth-active.offsetWidth)/2);
}
/** 将当前段落同步到行号、标签、面包屑和地址栏。仅在章节或显示名称改变时重排标签。 */
function updateChapterChrome(mark){
 if(!book||current<0||(!isEditor()&&activeTheme()!=='browser'))return;
 byId('lineInfo').textContent='行 '+(mark.paragraph+1);
 const chapter=book.chapters[current];
 const key=tabKey(book.id,current);
 let tab=sessionTabs.find(entry=>entry.key===key);
 if(tab&&mark.fraction!==undefined)tab.location=mark;
 if(shownChapter===key+'|'+chapter.title)return;
 shownChapter=key+'|'+chapter.title;
 if(!tab){
  tab={key,id:book.id,book:book.title,position:current};
  sessionTabs.push(tab);
  if(sessionTabs.length>maxSessionTabs)sessionTabs.shift();
 }
 tab.title=chapter.title;
 if(mark.fraction!==undefined)tab.location=mark;
 renderTabs();
 byId('crumbFile').textContent=fileLabel(chapter.title);
 byId('pathText').textContent=activeTheme()==='idea'?book.title+'  ›  正文  ›  '+fileLabel(chapter.title):book.title;
 if(document.activeElement!==byId('address'))byId('address').value=localAddress();
 for(const button of document.querySelectorAll('[data-action="prev"]'))button.disabled=current===0;
 for(const button of document.querySelectorAll('[data-action="next"]'))button.disabled=current===book.chapters.length-1;
 byId('runAction').disabled=current===book.chapters.length-1;
 byId('runAction').title='下一章';
}
/** 同步下载任务在各工具栏的入口，有下载任务或上次成品时仍可在首页打开。 */
function syncExportTools(){
 const available=Boolean(book||exportStatus.running||exportStatus.output);
 for(const button of document.querySelectorAll('[data-action="download"]')){
  button.disabled=!available;
  button.classList.toggle('running',Boolean(exportStatus.running));
  button.title=exportStatus.running?'下载中 '+exportStatus.saved+'/'+exportStatus.total:'下载';
 }
}
/** 按界面模式切换布局并复用原来的章节、书架和状态。无效主题由 preferences 事先回退。 */
function refreshWorkspace(){
 const theme=activeTheme();
 const title=book?.title||'本地书架';
 const editing=isEditor();
 const idea=theme==='idea';
 rootElement.classList.toggle('editor',editing);
 rootElement.classList.toggle('workspace',editing||theme==='browser');
 rootElement.classList.toggle('reading',Boolean(book));
 rootElement.classList.toggle('compactHome',Boolean(state.hideWelcome));
 if(renderedTheme!==theme){
  renderedTheme=theme;
  // 原生外观可选，系统不支持时仍然应用网页布局。串行投递保证快速切换时最后一次选择生效。
  appearanceQueue=appearanceQueue.then(()=>call('appearance',{theme})).catch(()=>{});
  resetExplorer();
  refreshIcons();
  if(book&&current>=0)drawToc();
  if(!book)paintShelf();
 }
 byId('welcomeLabel').textContent=idea?'项目':'资源管理器';
 byId('panelName').textContent=idea?'项目':'资源管理器';
 byId('treeTitle').textContent=title;
 byId('treeTitle').title=title;
 byId('treeCount').textContent=book?.chapters.length||'';
 byId('projectName').textContent=title;
 byId('projectBadge').textContent=Array.from(title).slice(0,1).join('');
 byId('branchName').textContent=book?'正文':'书库';
 byId('commandText').textContent=title;
 byId('crumbBook').textContent=title;
 byId('fileType').textContent=idea?'纯文本':'Markdown';
 byId('address').value=localAddress();
 byId('overview').hidden=theme!=='vscode'||!book||state.hideMap===true;
 byId('runAction').disabled=!book&&!Object.keys(state.history).length;
 byId('runAction').title=book?'下一章':'继续阅读';
 byId('runAction').querySelector('span:last-child').textContent=book?'下一章':'继续阅读';
 for(const button of document.querySelectorAll('[data-action="sidebar"]')){
  button.setAttribute('aria-pressed',String(book?!state.hideToc:!state.hideWelcome));
 }
 for(const button of document.querySelectorAll('[data-action="minimap"]'))button.disabled=!book;
 for(const button of document.querySelectorAll('[data-action="prev"],[data-action="next"]'))button.disabled=!book;
 syncExportTools();
 shownChapter='';
 if(book&&current>=0)updateChapterChrome(lastAnchor||{paragraph:0});
 else renderTabs();
 scheduleOverview();
}

/** 打开当前上下文的搜索。书架搜书，正文搜章节，先恢复被收起的侧栏以保证焦点可见。 */
function focusSearch(){
 if(!book){
  byId('filterBooks').focus();
  byId('filterBooks').select();
  return;
 }
 if(state.hideToc)byId('toggle').click();
 byId('aside').classList.add('searching');
 expandTree(true);
 byId('query').focus();
 byId('query').select();
}
/** 只向宿主发送无参数的打开目录指令，系统拒绝时显示简短提示。 */
async function openStorage(){
 try{await call('storage');}
 catch{notice('无法打开本地数据目录，请检查是否有访问权限。');}
}
/** 各工具栏和菜单共用的阅读操作。只有在对应视图可用时才触发原控件。 */
const actions={
 new:()=>{goHome(false);byId('bookId').focus();},
 shelf:()=>goHome(false),
 history:()=>goHome(true),
 search:focusSearch,
 storage:openStorage,
 theme:chooseTheme,
 continue:()=>book?byId('next').click():byId('again').click(),
 sidebar:()=>{
  if(book)byId('toggle').click();
  else{state.hideWelcome=!state.hideWelcome;refreshWorkspace();persist(true);}
 },
 minimap:()=>{state.hideMap=!state.hideMap;relayout();},
 reload:()=>book?byId('reload').click():listShelf(),
 locate:()=>{
  if(!book)return;
  if(state.hideToc)byId('toggle').click();
  byId('locate').click();
 },
 collapse:node=>expandTree(node.getAttribute('aria-expanded')!=='true',node.id==='treeRoot'),
};
/** 菜单条目限定在应用已有操作内，书架状态不展示依赖正文的命令。 */
const actionLabels={
 new:['new','打开新书'],shelf:['books','本地书架'],history:['history','阅读历史'],download:['download','下载'],
 storage:['storage','打开数据目录'],theme:['theme','阅读主题'],sidebar:['sidebar','切换侧栏'],minimap:['minimap','切换正文缩略图'],
 search:['search','搜索'],prev:['back','上一章'],next:['forward','下一章'],locate:['locate','定位当前章'],
 reload:['reload','刷新'],upgrade:['bell','检查更新']
};
const menuSections={
 file:['new','shelf','history','download','storage'],view:['theme','sidebar','minimap'],
 go:['search','prev','next','locate','reload'],help:['upgrade']
};
/** 传入按钮及菜单分组，按屏幕可用空间定位原生弹窗。过滤不可用条目，支持 Escape 和点击空白处关闭。 */
function showActionMenu(anchorButton,group){
 const dialog=byId('commandMenu');
 dialog.replaceChildren();
 const sections=group==='all'?Object.values(menuSections):[menuSections[group]];
 for(const items of sections){
  const section=element('div');
  for(const key of items){
   if(!book&&['locate','prev','next'].includes(key))continue;
   if(!book&&key==='sidebar'&&!isEditor())continue;
   if(key==='download'&&!book&&!exportStatus.running&&!exportStatus.output)continue;
   if(key==='minimap'&&(!book||activeTheme()!=='vscode'))continue;
   const [symbol,label]=actionLabels[key];
   const title=key==='upgrade'?byId('upgrade').textContent:label;
   const command=toolButton(symbol,title,key);
   command.append(element('span',title));
   command.disabled=Boolean(byId(key)?.disabled);
   section.append(command);
  }
  if(section.childElementCount)dialog.append(section);
 }
 dialog.showModal();
 const rect=anchorButton.getBoundingClientRect();
 const left=Math.min(rect.left,innerWidth-dialog.offsetWidth-8);
 const top=rect.bottom+dialog.offsetHeight<innerHeight?rect.bottom+3:rect.top-dialog.offsetHeight-3;
 dialog.style.left=Math.max(left,6)+'px';
 dialog.style.top=Math.max(top,6)+'px';
}
/** 只有固定命令名才能调用控件，小说文字不参与分发。弹窗中选择操作时先关闭以归还焦点。 */
function handleWorkspaceClick(event){
 const button=event.target.closest('button[data-action],button[data-menu]');
 if(!button)return;
 if(button.dataset.menu)return showActionMenu(button,button.dataset.menu);
 const key=button.dataset.action;
 if(byId('commandMenu').open)byId('commandMenu').close();
 if(Object.hasOwn(actions,key))actions[key](button);
 else if(Object.hasOwn(actionLabels,key))byId(key)?.click();
}
/** 同步 VS Code 缩略图可视框。滚动只移动覆盖层，缩放和换章才重新绘制缩略图。 */
function positionOverview(){
 const map=byId('overview');
 if(map.hidden||!map.clientHeight)return;
 const range=viewport.scrollHeight-viewport.clientHeight;
 const fraction=range>0?viewport.scrollTop/range:0;
 const height=Math.min(map.clientHeight,Math.max(12,map.clientHeight*viewport.clientHeight/Math.max(1,viewport.scrollHeight)));
 const indicator=byId('visiblePart');
 indicator.style.height=height+'px';
 indicator.style.top=(map.clientHeight-height)*fraction+'px';
 byId('overviewSeek').value=Math.round(fraction*1000);
}
/** 根据已显示段落的真实位置和换行宽度构建缩略图。采样上限与画布高度相关，避免长章逐字绘制。 */
function renderOverview(){
 const map=byId('overview');
 if(map.hidden||!map.clientHeight||!book)return;
 const canvas=byId('overviewText');
 // 短正文以每行至多约 4 个像素显示在顶部，长正文才缩放至面板全高。
 const lineHeight=Number(byId('font').textContent)*1.62;
 const compactHeight=Math.ceil(viewport.scrollHeight*4/lineHeight);
 map.style.height=Math.min(viewport.clientHeight,compactHeight)+'px';
 const width=map.clientWidth,height=map.clientHeight;
 canvas.width=width*2;
 canvas.height=height*2;
 const context=canvas.getContext('2d');
 context.scale(2,2);
 const origin=viewport.getBoundingClientRect().top-viewport.scrollTop;
 const scale=height/Math.max(1,viewport.scrollHeight);
 const lines=article.querySelectorAll('h2,p');
 const step=Math.max(1,Math.ceil(lines.length/height));
 for(let i=0;i<lines.length;i+=step){
  const line=lines[i],box=line.getBoundingClientRect();
  const top=(box.top-origin)*scale;
  const style=getComputedStyle(line);
  const rows=Math.max(1,Math.round(box.height/parseFloat(style.lineHeight)));
  const length=Math.max(1,Math.floor(box.width/parseFloat(style.fontSize)));
  context.fillStyle=style.color;
  context.globalAlpha=line.tagName==='H2'?.92:.52;
  const value=line.textContent;
  for(let row=0;row<Math.min(rows,height);row++){
   // 用实际段落的字数和标点模拟编辑器的文字缩略，在极长段落中按可见像素抽样。
   const start=Math.floor(row*rows/Math.min(rows,height))*length;
   const y=top+row*box.height*scale/Math.min(rows,height);
   const unit=Math.min(2,(width-8)/length);
   for(let index=0;index<length&&start+index<value.length;index++){
    if(!/\s|[，。、；！？]/.test(value[start+index]))context.fillRect(4+index*unit,y,unit*.78,1.7);
   }
  }
 }
 positionOverview();
}
/** 合并单帧多次布局通知；常规主题不创建绘图任务。 */
function scheduleOverview(){
 cancelAnimationFrame(overviewFrame);
 if(!byId('overview').hidden)overviewFrame=requestAnimationFrame(renderOverview);
}
/** 将滑块范围映射到实际正文高度，滚动自动续章仍由统一逻辑负责。 */
byId('overviewSeek').oninput=event=>{
 viewport.scrollTop=(viewport.scrollHeight-viewport.clientHeight)*event.target.value/1000;
};
/** 仅在主题变化时排队一次，避免字号调整、翻页和滚动占用原生消息通道。 */
let appearanceQueue=Promise.resolve();
byId('addressForm').onsubmit=navigateAddress;
byId('address').onfocus=event=>event.target.select();
// 点击地址栏提交按钮时，焦点先从输入框转移。必须等提交后再还原，否则会打开上一个地址。
byId('addressForm').onfocusout=event=>{
 if(!event.currentTarget.contains(event.relatedTarget))byId('address').value=localAddress();
};
byId('addressForm').querySelector('[type="submit"]').onmousedown=event=>event.preventDefault();
/** 鼠标滚轮横移标签，触摸板原生横滚保持不变。没有溢出时不拦截事件。 */
for(const strip of document.querySelectorAll('.fileTabs')){
 strip.addEventListener('wheel',event=>{
  if(!event.deltaY||event.deltaX||strip.scrollWidth<=strip.clientWidth)return;
  event.preventDefault();
  strip.scrollLeft+=event.deltaY;
 },{passive:false});
}
byId('theme').onclick=chooseTheme;
byId('storage').onclick=openStorage;
byId('commandMenu').onclick=event=>{if(event.target===byId('commandMenu'))byId('commandMenu').close();};
document.addEventListener('click',handleWorkspaceClick);
/** 输入焦点下保留原生编辑快捷键；弹窗自行处理 Escape，地址栏和搜索框退出时恢复阅读焦点。 */
document.addEventListener('keydown',event=>{
 if(document.querySelector('dialog[open]'))return;
 if(event.key==='Escape'&&event.target===byId('address')){
  event.target.blur();
  return;
 }
 if(event.key==='Escape'&&event.target===byId('query')){
  byId('locate').click();
  byId('aside').classList.remove('searching');
  viewport.focus({preventScroll:true});
  return;
 }
 if((!event.metaKey&&!event.ctrlKey)||event.altKey||event.shiftKey)return;
 const key=event.key.toLowerCase();
 if(key==='l'&&activeTheme()==='browser'){
  event.preventDefault();
  byId('address').focus();
  byId('address').select();
 }else if(key==='p'&&isEditor()){
  event.preventDefault();
  focusSearch();
 }else if(key==='b'&&isEditor()&&event.target.tagName!=='INPUT'){
  event.preventDefault();
  actions.sidebar();
 }
});
