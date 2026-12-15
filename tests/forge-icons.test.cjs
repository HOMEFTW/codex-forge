const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {validateIcon}=require('../runtime/forge-manifest.cjs');
test('contribution icon accepts only bounded path data and a fixed viewport',()=>{
  assert.deepEqual(validateIcon({viewBox:'0 0 24 24',paths:['M2 3L4 5z']}),{viewBox:'0 0 24 24',paths:['M2 3L4 5z']});
  for(const icon of [{viewBox:'1 1 8 8',paths:['M0 0']},{viewBox:'0 0 24 24',paths:['<script/>']},{viewBox:'0 0 24 24',paths:['url(https://example.com)']},{viewBox:'0 0 24 24',paths:[]},{viewBox:'0 0 24 24',paths:['M0 0'],onclick:'bad'},{viewBox:'0 0 24 24',paths:Array(17).fill('M0 0')}])assert.throws(()=>validateIcon(icon),/图标/);
});
for(const builtin of [false,true])test(`${builtin?'built-in HTML panel':'external plugin'} follows the actual host sidebar without reinitializing on rerender`,async()=>{
  const calls=[],listeners=new Map(),animation=[];
  function element(tag,left=0,width=0,height=0){
    const attrs=new Map();
    return {tagName:tag,children:[],dataset:{},style:{cssText:''},className:'',parentElement:null,
      get isConnected(){return this.tagName==='body'||!!this.parentElement?.isConnected;},
      hasAttribute:key=>attrs.has(key),getAttribute:key=>attrs.get(key),setAttribute(key,value){attrs.set(key,value);},
      getBoundingClientRect:()=>({left,width,height,top:32}),
      set textContent(value){this.text=value;for(const child of [...this.children])child.remove();},
      set innerHTML(value){const label=element('span');label.textContent=value.match(/<span>(.*?)<\/span>/)?.[1];this.append(label);},
      append(...children){for(const child of children){child.remove();child.parentElement=this;this.children.push(child);}},
      get previousElementSibling(){return this.parentElement?.children[this.parentElement.children.indexOf(this)-1];},
      insertBefore(child,next){child.remove();child.parentElement=this;this.children.splice(next?this.children.indexOf(next):this.children.length,0,child);},
      after(child){const p=this.parentElement;p.insertBefore(child,p.children[p.children.indexOf(this)+1]);},
      appendChild(child){this.append(child);return child;},
      remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(x=>x!==this);this.parentElement=null;},
      addEventListener(name,fn){if(name==='click')this.onclick=fn;},
      querySelectorAll(selector){
        const matches=node=>selector.split(',').some(part=>{
          const nativeOnly=part.endsWith(':not([data-forge-sidebar-entry])');
          if(nativeOnly&&node.hasAttribute('data-forge-sidebar-entry'))return false;
          if(nativeOnly)part=part.split(':not(')[0];
          if(part[0]==='.')return node.className.split(' ').includes(part.slice(1));
          if(part[0]==='#')return node.id===part.slice(1);
          if(part==='[data-forge-contribution]')return !!node.dataset.forgeContribution;
          return node.tagName===part;
        });
        return this.children.flatMap(node=>[...(matches(node)?[node]:[]),...node.querySelectorAll(selector)]);
      },
      querySelector(selector){return this.querySelectorAll(selector)[0]||null;},
    };
  }
  const body=element('body'),head=element('head');
  function nativeSidebar(compact){
    const navigation=element(compact?'nav':'aside',0,compact?52:256,700),target=element('div',0,compact?52:256,180);
    navigation.append(target);body.append(navigation);
    const native=element('button',0,compact?36:256,32);native.className='sidebar-item';native.setAttribute('aria-label','新聊天');target.append(native);
    const scroll=element('div',0,256,350);navigation.append(scroll);for(let i=0;i<5;i++){const row=element('button',0,256,32);row.className='sidebar-item';scroll.append(row);}
    return {navigation,target};
  }
  const first=nativeSidebar(false);
  const icon={viewBox:'0 0 24 24',paths:['M12 2L14 10L22 12L14 14L12 22L10 14L2 12L10 10z']};
  const plugin={id:'test.icon',name:'Icon',enabled:true,builtin,apiVersion:5,entry:'index.js',permissions:['sidebar','panels'],contributes:{panels:[{id:'main',entry:'panel.html'}],sidebar:[{id:'open',title:'星枢',panel:'main',icon}]}};
  const legacy={id:'forge.canvas',enabled:false,builtin:true,contributes:{panels:[{id:'main',builtinPage:'canvas'}],sidebar:[{id:'open',title:'无限画布',panel:'main'}]}};
  const snapshot={plugins:[plugin,legacy],dynamic:[],output:[],context:{},slots:{entries:[]}};
  const document={body,head,createElement:element,createElementNS:(_ns,tag)=>element(tag),getElementById:id=>body.querySelector('#'+id),querySelector:body.querySelector.bind(body),querySelectorAll:body.querySelectorAll.bind(body)};
  const ipc={sendSync:()=>({}),on(){},async invoke(channel,request){
    calls.push({channel,...request});
    if(request?.method==='snapshot')return snapshot;
    if(channel==='fast-ext:overview')return {threads:[],jobs:[],forgePlugins:snapshot.plugins};
    if(channel==='fast-ext:host-ready')return null;
    return true;
  }};
  const sandbox=vm.createContext({document,innerWidth:1200,innerHeight:800,window:{addEventListener(name,fn){listeners.set(name,[...(listeners.get(name)||[]),fn]);}},require:()=>({ipcRenderer:ipc,contextBridge:{exposeInMainWorld(){}}}),console,setTimeout,clearTimeout,setInterval(){},requestAnimationFrame:fn=>animation.push(fn),MutationObserver:class{observe(){}}});
  for(const file of ['forge-preload.cjs','host-preload.cjs','host-workspace.cjs'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../runtime',file),'utf8'),sandbox);
  const refresh=()=>sandbox.__forgeBridge.refresh();
  const sidebarButtons=()=>body.querySelectorAll('[data-forge-contribution]');
  for(const ready of listeners.get('DOMContentLoaded').slice(1))ready();
  await refresh();
  const button=sidebarButtons()[0];const menu=document.getElementById('forge-sidebar-menu'), launcher=document.getElementById('forge-sidebar-launcher');
  assert.equal(button.parentElement,menu);assert.equal(launcher.parentElement,first.target);assert.equal(launcher.previousElementSibling,first.target.children[0]);assert.equal(menu.hidden,true);
  assert.equal(launcher.getAttribute('aria-label'),'Codex Forge插件');assert.equal(launcher.getAttribute('aria-controls'),menu.id);assert.equal(button.getAttribute('aria-label'),'星枢');
  assert.equal(button.children[0].tagName,'svg');assert.equal(button.children[0].children[0].getAttribute('d'),icon.paths[0]);
  assert(button.hasAttribute('data-forge-sidebar-entry'));assert.match(launcher.style.cssText,/width:100%/);
  assert.equal(document.getElementById('fast-canvas-entry'),null,'disabled canvas is not an anchor');
  assert.equal(document.getElementById('fast-todos-entry').parentElement,menu);
  await button.onclick();assert(calls.some(x=>x.method==='openPanel'&&x.args.id==='test.icon'&&x.args.view==='main'));
  const duplicate=element('button');duplicate.dataset.forgeContribution=button.dataset.forgeContribution;first.target.append(duplicate);
  sandbox.__forgeBridge.layout();assert.deepEqual(sidebarButtons(),[button]);
  const next=nativeSidebar(true);first.navigation.remove();
  for(const resize of listeners.get('resize'))resize();
  for(const paint of animation.splice(0))paint();
  await refresh();
  const replacement=sidebarButtons()[0];assert.equal(sidebarButtons().length,1);assert.equal(replacement.parentElement,menu);assert.equal(launcher.parentElement,next.target);
  assert.equal(launcher.dataset.compact,'true');assert.match(launcher.style.cssText,/width:36px/);
  assert.equal(replacement.querySelector('span').text,'星枢');
  assert.equal(document.getElementById('fast-todos-entry').querySelector('span').text,'待办清单');
  assert.equal(calls.filter(x=>x.channel==='forge:frame').length,builtin?0:1);
  plugin.enabled=false;await refresh();assert.deepEqual(sidebarButtons(),[]);
});

test('expanded plugin management keeps the sidebar launcher and popover available',()=>{
  const preload=fs.readFileSync(path.join(__dirname,'../runtime/host-preload.cjs'),'utf8');
  const rule=preload.split('\n').find(line=>line.includes('body:has([data-fast-native-mode="expanded"]'));
  assert.match(rule,/data-floating-chat-surface/);
  assert.doesNotMatch(rule,/data-forge-sidebar-entry|forge-sidebar-launcher|forge-sidebar-menu|fast-information-summary/);
});
