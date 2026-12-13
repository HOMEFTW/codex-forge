const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function load(apiVersion=3,degradedCapabilities){
 const frames=[],messages=[],attributes=[],calls=[],listeners=new Map(); let response={ok:true,result:null};
 let plugin={apiVersion,id:'test.panel',enabled:true,builtin:false,fingerprint:'original',permissions:['panels']};
 if(degradedCapabilities)plugin={...plugin,id:'forge.devtools',builtin:true,permissions:['panels','devtools']};
 let snapshot={plugins:[plugin],context:{threadId:null},dynamic:[],output:[],slots:{entries:[]},degradedCapabilities};
 const body={dataset:{},append(frame){frame.isConnected=true;frames.push(frame);}};
 const document={body,querySelectorAll(){return [];},querySelector(){return null;},getElementById(){return null;},createElement(){return {dataset:{},style:{},setAttribute(...value){attributes.push(value);},addEventListener(){},contentWindow:{postMessage(value){messages.push(value);}},remove(){this.isConnected=false;}};}};
 const ipc={sendSync(){return {};},on(){},async invoke(channel,args){if(channel==='forge:api'){calls.push(args);return response;}if(channel==='forge:authorizeDevtools'){assert.equal(args.id,'forge.devtools');return true;}assert.equal(channel,'forge:manage');return snapshot;}};
 const sandbox={document,location:{href:'app://fixture'},window:{addEventListener(name,fn){listeners.set(name,fn);}},require(){return {ipcRenderer:ipc,contextBridge:{exposeInMainWorld(){}}};},console,setTimeout,clearTimeout};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../runtime/forge-preload.cjs'),'utf8'),sandbox);
 return {frames,messages,attributes,calls,setResponse(value){response=value;},request(request){return listeners.get('message')({origin:'null',source:frames.at(-1).contentWindow,data:{forgePluginRequest:request}});},async mount(){await sandbox.__forgeBridge.refresh();await sandbox.__forgeBridge.mount(body,`forge-plugin:${plugin.id}:main`);},async change(value){plugin={...plugin,...value};snapshot={...snapshot,plugins:[plugin]};await sandbox.__forgeBridge.refresh();}};
}

test('API 3 preload binds plugin identity and forwards structured failures without confusing stored data',async()=>{
 const h=load();await h.mount();
 h.setResponse({ok:false,error:{code:'PERMISSION_DENIED',message:'拒绝写入'}});
 await h.request({id:7,method:'nexus.request',args:{method:'write'},pluginId:'forge.nexus'});
 assert.equal(h.calls.at(-1).id,'test.panel');
 assert.equal(h.messages.at(-1).forgePluginReply.id,7);
 assert.equal(h.messages.at(-1).forgePluginReply.error.code,'PERMISSION_DENIED');
 const stored={ok:false,error:{code:'user-data'}};h.setResponse({ok:true,result:stored});
 await h.request({id:8,method:'storage.get',args:{key:'x'}});
 assert.deepEqual(h.messages.at(-1).forgePluginReply.result,stored);
});
test('preload mounts a declared plugin panel once in a script-only sandbox',async()=>{
 const h=load();await h.mount();await h.mount();
 assert.equal(h.frames.length,1);assert.equal(h.frames[0].src,'codex-forge://plugin/test.panel/main');
 assert.deepEqual(h.attributes,[['sandbox','allow-scripts']]);
});
test('disabling a plugin disposes its panel and notifies its lifecycle listeners',async()=>{
 const h=load();await h.mount();await h.change({enabled:false});
 assert.equal(h.frames[0].isConnected,false);assert(h.messages.some(value=>value.forgePluginEvent?.name==='dispose'));
});
test('updating plugin content retires the old panel before mounting a new one',async()=>{
 const h=load();await h.mount();await h.change({fingerprint:'updated'});await h.mount();
 assert.equal(h.frames[0].isConnected,false);assert.equal(h.frames.length,2);assert.equal(h.frames[1].isConnected,true);
});

test('API 1 preload keeps string errors readable by the original SDK',async()=>{
 const h=load(1);await h.mount();h.setResponse({ok:false,error:{code:'PERMISSION_DENIED',message:'denied'}});await h.request({id:7,method:'storage.get',args:{key:'x'}});assert.equal(h.messages.at(-1).forgePluginReply.error,'denied');
});

test('the built-in inspector includes build-time capability degradations',async()=>{
 const expected=[{feature:'remoteTitles',reason:'fixture'},{feature:'nativePatches',reason:'FAST_NO_PATCH'}];
 const h=load(3,expected);await h.mount();await h.request({id:1,method:'diagnostics.collect'});
 assert.deepEqual(h.messages.at(-1).forgePluginReply.result.degradedCapabilities,expected);
});

test('sidebar contributions mount via host sidebar layer without #fast-canvas-entry, deduplicate on re-render, and isolate mount failures from openPanel', async () => {
  const buttons = [], invoked = [];
  const makeButton = () => {
    const el = {
      tagName: 'BUTTON', dataset: {}, style: {}, attrs: {}, children: [],
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k] ?? null; },
      append(...nodes) { this.children.push(...nodes); },
      querySelector() { return this.children.find(c => c.tagName === 'SPAN') || null; },
      remove() { const idx = buttons.indexOf(this); if (idx >= 0) buttons.splice(idx, 1); this.parentElement = null; },
    };
    return el;
  };
  const sidebarTarget = { appendChild(el) { if (!buttons.includes(el)) buttons.push(el); el.parentElement = this; } };
  const plugin = {
    apiVersion: 5, id: 'test.sidebar', name: 'Sidebar Plugin', enabled: true, builtin: false, fingerprint: 'fp1',
    permissions: ['panels', 'sidebar'],
    contributes: { panels: [{id: 'main', title: 'Main'}], sidebar: [{id: 'btn', title: 'Open Main', panel: 'main'}] },
  };
  const snapshot = {plugins: [plugin], context: {threadId: null, apiVersion: 8}, dynamic: [], output: [], slots: {entries: []}};
  const frames = [];
  const body = {dataset: {}, append(frame) { frame.isConnected = true; frames.push(frame); }};
  const document = {
    body,
    getElementById() { return null; }, // Explicitly NO #fast-canvas-entry in DOM!
    querySelector() { return null; },
    querySelectorAll(sel) { return sel === '[data-forge-contribution]' ? [...buttons] : []; },
    createElement(tag) {
      if (tag === 'button') return makeButton();
      return {tagName: tag.toUpperCase(), dataset: {}, style: {}, setAttribute() {}, addEventListener() {}, contentWindow: {postMessage() {}}, remove() { this.isConnected = false; }};
    },
    createElementNS() { return {style: {}, setAttribute() {}, append() {}}; },
  };
  const ipc = {
    sendSync() { return {}; }, on() {},
    async invoke(channel, args) {
      if (channel === 'forge:manage' && args.method === 'openPanel') { invoked.push(args); return true; }
      return snapshot;
    },
  };
  let failMount = false;
  const sidebarErrors=[];
  const sandbox = {
    document,
    window: {addEventListener() {}},
    require() { return {ipcRenderer: ipc, contextBridge: {exposeInMainWorld() {}}}; },
    console: {error(...args){sidebarErrors.push(args);}}, setTimeout, clearTimeout,
    __forgeSidebarMount: {
      mountEntry(btn) { if (failMount) throw Error('sidebar missing'); sidebarTarget.appendChild(btn); return {mounted: true}; },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../runtime/forge-preload.cjs'), 'utf8'), sandbox);
  await sandbox.__forgeBridge.refresh();
  sandbox.__forgeBridge.layout();
  sandbox.__forgeBridge.layout();
  assert.equal(buttons.length, 1);
  // Simulate duplicate button injected by re-render
  const dup = makeButton(); dup.dataset.forgeContribution = 'test.sidebar:sidebar:btn'; buttons.push(dup);
  sandbox.__forgeBridge.layout();
  assert.equal(buttons.length, 1);
  // Clicking opens panel via existing openPanel
  await buttons[0].onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(invoked)), [{method: 'openPanel', args: {id: 'test.sidebar', view: 'main'}}]);
  // Remove the sidebar and exercise the application menu and manager callbacks.
  buttons[0].remove();
  failMount = true;
  sandbox.__forgeBridge.layout();
  assert.equal(buttons.length, 0);
  assert.match(sidebarErrors.at(-1)[1].message,/sidebar missing/);
  const main=fs.readFileSync(path.join(__dirname,'../runtime/main.cjs'),'utf8');
  const [,addMenu]=main.match(/\n  (function addMenu\(menu\) \{[\s\S]*?\n  \})/);
  const menu={items:[],getMenuItemById(){return null;},insert(index,item){this.items.splice(index,0,item);}};
  const opened=[];
  vm.runInNewContext(addMenu+'\naddMenu(menu)',{menu,MenuItem:class{constructor(item){Object.assign(this,item);}},choose:()=>null,open:(_state,{page})=>opened.push(page)});
  menu.items.find(item=>item.id==='forge-plugin-manager').submenu[0].click();
  assert.deepEqual(opened,['forge-plugins']);
  const manager=fs.readFileSync(path.join(__dirname,'../ui/forge.jsx'),'utf8');
  const [,onClick]=manager.match(/onClick=\{(\(\)=>action\('openPanel',\{id:p\.id,view:v\.id\}\))\}/);
  await vm.runInNewContext(onClick,{p:plugin,v:plugin.contributes.panels[0],async action(method,args){
    await ipc.invoke('forge:manage',{method,args});
    await sandbox.__forgeBridge.mount(body,`forge-plugin:${args.id}:${args.view}`);
  }})();
  assert.deepEqual(JSON.parse(JSON.stringify(invoked[1])),JSON.parse(JSON.stringify(invoked[0])));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].src,'codex-forge://plugin/test.sidebar/main');
});
