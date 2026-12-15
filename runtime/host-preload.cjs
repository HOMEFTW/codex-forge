// Appended to the original sandboxed preload; the canvas iframe has no Node access.
;(() => {
  const { ipcRenderer } = require('electron');
  let panel = null, queued = false, requestId = 0;
  const nativePending = new Map(), frames = new Map();
  const pages = new Set(['canvas', 'todos', 'collaboration', 'information-stats', 'codex-memory', 'updates','forge-settings','forge-updates','forge-plugins','forge-features','forge-changelog','forge-extension-info','forge-output']);
  function nativeRequest(action, value = {}) {
    return new Promise((resolve, reject) => {
      const id = ++requestId, timer = setTimeout(() => { nativePending.delete(id); reject(new Error('原生标签页未响应，请重新打开面板')); }, 12000);
      nativePending.set(id, { resolve, reject, timer });
      window.postMessage({ fastWorkspaceNativeRequest: { id, action, page: value.page, mode: value.mode, threadId: value.threadId, scopeId: value.scopeId } }, '*');
    });
  }
  globalThis.__forgeBridge?.configure(nativeRequest);
  function locate() {
    const rail = [...document.querySelectorAll('nav,[role="navigation"]')].find(element => { const r = element.getBoundingClientRect(); return r.left < 100 && r.width >= 36 && r.width < 100 && r.height > innerHeight * .5; });
    const entry = [...document.querySelectorAll('.sidebar-item')].find(element => !element.hasAttribute('data-forge-sidebar-entry') && element.getBoundingClientRect().width > 30 && element.getBoundingClientRect().left < 400);
    let candidate = null, sidebar = [...document.querySelectorAll('aside,[role="complementary"]')].find(element => { const r = element.getBoundingClientRect(); return r.left < 100 && r.width < 450 && r.height > innerHeight * .5; }) || rail || entry;
    for (let current = sidebar?.parentElement; current && current !== document.body; current = current.parentElement) {
      const rect = current.getBoundingClientRect();
      if (!rail && rect.width > 100 && rect.width < 440 && rect.height > innerHeight * .5) sidebar = current;
      if (rect.width > innerWidth * .8 && rect.height > innerHeight * .6 && rect.top >= 28) { candidate = current; break; }
    }
    return { entry, rail, region: candidate || document.querySelector('#root') || document.body, sidebar };
  }
  function sendFrame(frame, value) { frame.contentWindow?.postMessage({ fastCanvasEvent: value }, '*'); }
  function forward(payload) {
    for (const [frame, info] of frames) {
      if (!frame.isConnected || payload.type === 'open' && payload.page !== info.page) continue;
      sendFrame(frame, payload.type === 'open' ? { ...payload, page: info.page, mode: info.mount.dataset.fastNativeMode || 'right' } : payload);
    }
  }
  function layout() {
    for (const [frame] of frames) if (!frame.isConnected) frames.delete(frame);
    for (const mount of document.querySelectorAll('[data-fast-native-page],[data-forge-settings-mount]')) {
      const page = mount.hasAttribute('data-forge-settings-mount') ? 'forge-settings' : mount.dataset.fastNativePage;
      if(page?.startsWith('forge-plugin:')) { globalThis.__forgeBridge?.mount(mount,page); continue; }
      if (!pages.has(page)) continue;
      let frame = [...mount.children].find(element => element.classList.contains('fast-workspace-frame'));
      if (!frame) {
        frame = document.createElement('iframe'); frame.className = 'fast-workspace-frame'; frame.title = 'Codex Forge';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.srcdoc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app://-/fast-canvas/app.css?v=__FAST_UI_VERSION__"><title>FAST 工作区</title></head><body><div id="root"></div><script src="app://-/fast-canvas/app.js?v=__FAST_UI_VERSION__"></script></body></html>';
        frames.set(frame, { page, mount, mode: mount.dataset.fastNativeMode || 'right' });
        mount.appendChild(frame);
      }
      const info = frames.get(frame);
      if(info&&info.selectedPlugin!==mount.dataset.forgeSettingsPlugin){info.selectedPlugin=mount.dataset.forgeSettingsPlugin;sendFrame(frame,{type:'forge-settings-focus',id:info.selectedPlugin});}
      const mode = mount.dataset.fastNativeMode || 'right';
      if (info && info.mode !== mode) { info.mode = mode; sendFrame(frame, { type: 'mode', mode }); }
    }
  }
  async function show(value) {
    if(value&&document.querySelector('[data-forge-settings-mount]')){await ipcRenderer.invoke('forge:manage',{method:'returnToChat'});await new Promise(resolve=>{const until=Date.now()+4000;const check=()=>{if(!document.querySelector('[data-forge-settings-mount]')||Date.now()>until)resolve();else setTimeout(check,50);};check();});}
    const previous = panel; panel = value;
    if (value) nativeRequest('open', value).then(refresh).catch(error => console.error('[FAST native tabs]', error.message));
    else if (previous) nativeRequest('close', previous).catch(error => console.error('[FAST native tabs]', error.message));
  }
  const RAIL_STYLE = 'display:flex;align-items:center;justify-content:center;flex:0 0 36px;width:36px;height:36px;min-height:36px;padding:8px;margin:2px auto;border:0;border-radius:8px;background:transparent;color:inherit;-webkit-app-region:no-drag;cursor:pointer';
  const SIDEBAR_STYLE = 'display:flex;align-items:center;gap:8px;flex:0 0 32px;min-height:32px;height:32px;width:100%;padding:6px 10px;border:0;border-radius:6px;background:transparent;color:inherit;-webkit-app-region:no-drag;cursor:pointer';
  // Only the launch button belongs to native navigation. The popover survives a React sidebar remount.
  let launcher, pluginMenu;
  function closePlugins(restore=false) {
    if(!pluginMenu||pluginMenu.hidden)return;
    pluginMenu.hidden=true;
    launcher.setAttribute('aria-expanded','false');
    if(restore)launcher.focus();
  }
  function positionPlugins() {
    const rect=launcher.getBoundingClientRect(), box=pluginMenu.getBoundingClientRect();
    if(!rect.width||rect.bottom<=0||rect.top>=innerHeight)return closePlugins();
    const beside=rect.right+box.width+12<=innerWidth;
    pluginMenu.style.left=Math.max(6,beside?rect.right+6:Math.min(rect.left,innerWidth-box.width-6))+'px';
    pluginMenu.style.top=Math.max(6,Math.min(beside?rect.top:rect.bottom+4,innerHeight-box.height-6))+'px';
  }
  function openPlugins(last=false) {
    pluginMenu.hidden=false;
    launcher.setAttribute('aria-expanded','true');
    positionPlugins();
    (last?pluginMenu.lastElementChild:pluginMenu.firstElementChild)?.focus({preventScroll:true});
  }
  function createPluginMenu() {
    pluginMenu=document.createElement('div');
    pluginMenu.id='forge-sidebar-menu';pluginMenu.hidden=true;
    pluginMenu.setAttribute('role','menu');pluginMenu.setAttribute('aria-label','Codex Forge插件');
    document.body.appendChild(pluginMenu);
    launcher=document.createElement('button');
    launcher.type='button';launcher.id='forge-sidebar-launcher';
    launcher.title='Codex Forge插件';launcher.setAttribute('aria-label',launcher.title);
    launcher.setAttribute('aria-haspopup','menu');launcher.setAttribute('aria-expanded','false');
    launcher.setAttribute('aria-controls',pluginMenu.id);
    launcher.setAttribute('data-sidebar-cycle-item','true');
    launcher.setAttribute('data-forge-sidebar-entry','true');
    launcher.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><path d="M17.5 2.5v8m-4-4h8" stroke-linecap="round"/></svg><span>Codex Forge插件</span>';
    launcher.onclick=()=>pluginMenu.hidden?openPlugins():closePlugins();
    launcher.addEventListener('keydown',event=>{
      if(!['ArrowDown','ArrowUp'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();openPlugins(event.key==='ArrowUp');
    });
    pluginMenu.addEventListener('click',event=>{if(event.target.closest('button'))closePlugins();});
    pluginMenu.addEventListener('keydown',event=>{
      const entries=[...pluginMenu.children], index=entries.indexOf(event.target);
      const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:entries.length-1}[event.key];
      if(next===undefined)return;
      event.preventDefault();event.stopPropagation();
      entries[(next+entries.length)%entries.length].focus();
    });
    const outside=event=>{if(!pluginMenu.hidden&&!launcher.contains(event.target)&&!pluginMenu.contains(event.target))closePlugins();};
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside,true);
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!pluginMenu.hidden){event.preventDefault();event.stopPropagation();closePlugins(true);}
    },true);
    window.addEventListener('scroll',event=>{if(!pluginMenu.hidden&&!pluginMenu.contains(event.target))positionPlugins();},true);
    window.addEventListener('blur',()=>closePlugins());
  }
  function placePluginMenu(){
    if(!pluginMenu)return;
    const {entry,rail}=locate();
    const candidates=rail?rail.querySelectorAll('button'):document.querySelectorAll('.sidebar-item,[data-sidebar-destination],[data-sidebar-navigation-root] button,[data-sidebar-navigation-root] a');
    const native=[...candidates].filter(item=>{
      if(item.hasAttribute('data-forge-sidebar-entry'))return false;
      const r=item.getBoundingClientRect();
      return r.left>=0&&r.left<400&&r.width>12&&r.height>0;
    });
    const newChat=native.find(item=>/^(new[-_]?chat|new[-_]?thread|new[-_]?conversation|新聊天|新对话|新建对话|新對話|新增聊天)(?:$|\s|⌘|Ctrl)/i.test(
      (item.getAttribute('data-sidebar-destination')||'').trim())||
      /^(新聊天|新对话|新建对话|新對話|新增聊天|New chat|New thread|New conversation)(?:$|\s|⌘|Ctrl)/i.test(
        (item.getAttribute('aria-label')||item.textContent||'').trim()));
    const anchor=newChat||(rail?native[0]:entry);
    if(!anchor||!pluginMenu.children.length){closePlugins();launcher.remove();return;}
    const cls=rail?'forge-sidebar-entry':'sidebar-item forge-sidebar-entry';
    if(launcher.className!==cls)launcher.className=cls;
    const compact=!!rail;
    if(launcher.dataset.compact!==String(compact)){
      launcher.dataset.compact=String(compact);
      launcher.style.cssText=compact?RAIL_STYLE:SIDEBAR_STYLE;
    }
    if(launcher.previousElementSibling!==anchor){closePlugins();anchor.after(launcher);}
    if(!pluginMenu.hidden)positionPlugins();
  }
  function mountSidebarEntry(button, { fixedIndex = 0, extraClass = '' } = {}) {
    if(!pluginMenu)createPluginMenu();
    if(button.parentElement!==pluginMenu){
      button.className='forge-sidebar-entry '+extraClass;
      button.setAttribute('data-forge-sidebar-entry','true');
      button.setAttribute('role','menuitem');button.tabIndex=-1;
      button.dataset.order=String(fixedIndex);
      // Keep contributed panels (e.g. Agent Room, Nexus) above the built-in workspace tools.
      const next=[...pluginMenu.children].find(item=>
        !!button.dataset.forgeContribution!==!!item.dataset.forgeContribution
          ? !!button.dataset.forgeContribution
          : Number(item.dataset.order)>fixedIndex);
      pluginMenu.insertBefore(button,next||null);
      placePluginMenu();
    }
    return { mounted:true, mode:'menu', compact:false, target:pluginMenu };
  }
  globalThis.__forgeSidebarMount = {
    mountEntry: mountSidebarEntry,
    locateSidebar: () => locate().sidebar || null,
  };
  function ensureMenu() {
    if (document.getElementById('fast-updates-entry')) return;
    const bar = document.querySelector('[role="menubar"]'); if (!bar) return;
    const items = [...bar.querySelectorAll('[role="menuitem"]')].filter(item => item.textContent.trim() && item.getBoundingClientRect().width > 0);
    const help = items.find(item => /^(帮助|help)$/i.test(item.textContent.trim())) || items.at(-1); if (!help) return;
    const button = document.createElement('button'); button.id = 'fast-updates-entry'; button.type = 'button'; button.role = 'menuitem'; button.tabIndex = 0; button.className = help.className;
    button.textContent = '升级'; button.style.webkitAppRegion = 'no-drag';
    button.addEventListener('click', () => ipcRenderer.invoke('fast-ext:host-open', { page: 'forge-updates' }).catch(() => {}));
    const existing=[...bar.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='升级');
    if(!existing) help.after(button);
    let manager=[...bar.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='插件管理');
    if(!manager){manager=document.createElement('button');manager.id='forge-plugins-entry';manager.type='button';manager.role='menuitem';manager.className=help.className;manager.textContent='插件管理';manager.style.webkitAppRegion='no-drag';manager.onclick=()=>ipcRenderer.invoke('fast-ext:host-open',{page:'forge-plugins'});(existing||button).after(manager);}
  }
  function refresh() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; ensureMenu(); layout(); globalThis.__forgeBridge?.layout(); placePluginMenu(); }); }
  ipcRenderer.on('fast-ext:panel', (_event, value) => show(value));
  ipcRenderer.on('fast-ext:changed', (_event, value) => forward(value));
  window.addEventListener('message', async event => {
    if (event.source === window && event.data?.fastWorkspaceNativeReply) {
      const reply = event.data.fastWorkspaceNativeReply, waiting = nativePending.get(reply.id);
      if (waiting) { nativePending.delete(reply.id); clearTimeout(waiting.timer); reply.error ? waiting.reject(new Error(reply.error)) : waiting.resolve(reply.result); }
      return;
    }
    const frame = [...frames.keys()].find(element => element.isConnected && element.contentWindow === event.source);
    if (!frame || event.origin !== 'null') return;
    const info = frames.get(frame), request = event.data?.fastCanvasRequest;
    if (!request || !Number.isSafeInteger(request.id) || typeof request.method !== 'string') return;
    try {
      const args = request.args || {};
      if(request.method==='forge'&&!info.page.startsWith('forge-')&&args.method!=='openSettings') throw Error('管理操作仅在 Forge 页面可用');
      let result;
      if (request.method === 'mode' || request.method === 'close') {
        result = await nativeRequest(request.method, { page: info.page, mode: args.mode, threadId: info.threadId, scopeId: info.mount.dataset.fastNativeScope });
      } else {
        if (request.method === 'statistics' && info.page !== 'information-stats') throw Error('统计操作仅在信息统计页面可用');
        if (request.method === 'memory' && info.page !== 'codex-memory') throw Error('记忆管理操作仅在记忆管理页面可用');
        if (request.method === 'collaboration' && args.method?.startsWith('access_') && !['collaboration', 'forge-settings'].includes(info.page)) throw Error('外部访问设置仅在协作页面可用');
        const nativeCollaboration = request.method === 'collaboration' && (['capabilities', 'set_thread', 'direct'].includes(args.method) || args.method?.startsWith('access_'));
        result = request.method === 'statistics' ? await ipcRenderer.invoke('fast-ext:statistics', { ...args, threadId:info.threadId }) : request.method === 'memory' ? await ipcRenderer.invoke('fast-ext:memory', args) : await ipcRenderer.invoke(nativeCollaboration ? 'fast-ext:collaboration-native' : 'fast-ext:canvas', nativeCollaboration ? args : { method: request.method, args });
        if(request.method==='forge'&&args.method==='snapshot'&&info.page==='forge-settings') result.settingsPlugin=info.mount.dataset.forgeSettingsPlugin||result.settingsPlugin;
        if (request.method === 'bootstrap') {
          info.threadId = result.threadId;
          result = { ...result, panel: { ...result.panel, page: info.page, mode: info.mount.dataset.fastNativeMode || 'right' } };
        }
      }
      frame.contentWindow?.postMessage({ fastCanvasReply: request.id, result }, '*');
    }
    catch (error) { frame.contentWindow?.postMessage({ fastCanvasReply: request.id, error: error.message, code: error.code || 'INTERNAL_ERROR' }, '*'); }
  });
  window.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style'); style.id = 'fast-canvas-layout';
    style.textContent = '.forge-sidebar-entry{transition:background-color .15s ease}.forge-sidebar-entry:hover{background:rgba(127,127,127,.15)!important}@media(prefers-reduced-motion:reduce){.forge-sidebar-entry{transition:none}}[data-fast-native-page],[data-forge-settings-mount]{width:100%;height:100%;min-height:0;min-width:0;display:flex;overflow:hidden}.fast-workspace-frame{display:block;width:100%;height:100%;min-height:0;min-width:0;flex:1;border:0;color-scheme:normal;-webkit-app-region:no-drag}';
    style.textContent += `
      #forge-sidebar-launcher{font:inherit;text-align:start;white-space:nowrap}
      #forge-sidebar-launcher svg{flex:none}
      #forge-sidebar-launcher span{overflow:hidden;text-overflow:ellipsis}
      #forge-sidebar-launcher[data-compact=true] span{display:none}
      #forge-sidebar-launcher[data-compact=false]::after{content:'';margin-inline-start:auto;margin-right:4px;border:solid currentColor;border-width:1.4px 1.4px 0 0;transform:rotate(45deg);width:6px;height:6px;opacity:.65}
      #forge-sidebar-launcher[aria-expanded=true]{background:rgba(127,127,127,.15)!important}
      #forge-sidebar-menu[hidden]{display:none!important}
      #forge-sidebar-menu{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(214px,calc(100vw - 12px));max-height:calc(100vh - 12px);overflow:auto;overscroll-behavior:contain;padding:5px;border-radius:14px;border:1px solid var(--color-token-border-light,rgba(127,127,127,.22));box-shadow:0 8px 30px #0002,0 2px 6px #0001;background:var(--color-token-dropdown-background,var(--color-token-bg-primary,Canvas));color:var(--color-token-text-primary,CanvasText);-webkit-app-region:no-drag}
      #forge-sidebar-menu button{display:flex;align-items:center;width:100%;min-height:34px;gap:10px;padding:6px 10px;border:0;border-radius:9px;background:none;font:inherit;color:inherit;cursor:pointer;white-space:nowrap;text-align:start}
      #forge-sidebar-menu button span{overflow:hidden;text-overflow:ellipsis}
      #forge-sidebar-menu button svg{flex:none;width:18px;height:18px}
      #forge-sidebar-menu button:focus-visible{outline:0;background:rgba(127,127,127,.16)}
    `;
    // Quick Chat draws its background and resize handles alongside the chat surface.
    // Hide their shared frame only while the foreground Forge tab is expanded.
    style.textContent += 'body:has([data-fast-native-mode="expanded"][data-fast-native-active="true"][data-fast-native-visible="true"]) :is([data-forge-sidebar-entry],#forge-sidebar-menu,#fast-information-summary,section:has(> div > [data-floating-chat-surface]),[data-floating-chat-surface]){display:none!important}';
    document.head.appendChild(style);
    new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-fast-native-mode', 'data-fast-native-page','data-forge-settings-plugin'] });
    refresh(); ipcRenderer.invoke('fast-ext:host-ready').then(show).catch(() => {});
  }, { once: true });
  window.addEventListener('resize', refresh);
})();
