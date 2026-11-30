import React,{useEffect,useState} from 'react';
const empty=()=>({name:'',baseUrl:'https://api.openai.com/v1',modelsUrl:'',apiKey:'',enabled:true,models:[]});
export default function ModelSources({call}){
  const [sources,setSources]=useState(null),[form,setForm]=useState(empty),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[available,setAvailable]=useState([]),[desktop,setDesktop]=useState(true);
  useEffect(()=>{let live=true;call('modelSources').then(value=>live&&setSources(value)).catch(e=>{if(live){if(e.code==='DESKTOP_ONLY')setDesktop(false);else setError(e.message);}});return()=>{live=false;};},[]);
  function edit(value){setForm({...value,apiKey:''});setText(value.models.join('\n'));setAvailable([]);setError('');setNotice('');}
  function change(value){setForm(f=>({...f,...value}));setError('');setNotice('');}
  async function action(task){setBusy(true);setError('');setNotice('');try{await task();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function save(){await action(async()=>{const list=await call('saveModelSource',{id:form.id,name:form.name,baseUrl:form.baseUrl,modelsUrl:form.modelsUrl,apiKey:form.apiKey,enabled:form.enabled,models:text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)});setSources(list);const saved=list.find(x=>x.id===form.id)||list.at(-1);edit(saved);setNotice('来源已加密保存。模型菜单在完整退出并重启客户端后更新。');});}
  async function discover(){await action(async()=>{const result=await call('discoverSourceModels',{id:form.id});setAvailable(result);setNotice(result.length?'已获取模型，请勾选需要的模型并保存。':'服务返回了空模型列表，可以手动填写模型 ID。');});}
  const selected=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!desktop)return <section><h3>多个 API Key</h3><p className="forge-muted">请在桌面客户端的 Fast 与模型配置中管理 API Key。</p></section>;
  return <section className="forge-source-settings"><h3>多个 API Key</h3>
    <p className="forge-muted">当前订阅或默认 API 会保留。为额外的 Key 起一个名称；输入框模型菜单用“来源名称 · 模型”区分，同名模型也能分别选择。支持 Responses 接口。</p>
    <div className="forge-actions"><select aria-label="编辑 API 来源" disabled={busy||!sources} value={form.id||''} onChange={e=>edit(sources.find(x=>x.id===e.target.value)||empty())}><option value="">新增 API 来源</option>{sources?.map(s=><option key={s.id} value={s.id}>{s.name}{s.enabled?'':'（已停用）'}</option>)}</select><button type="button" disabled={busy} onClick={()=>edit(empty())}>新增来源</button></div>
    <label>来源名称<input value={form.name} maxLength={60} placeholder="例如：工作 Key、备用 Key" disabled={busy} onChange={e=>change({name:e.target.value})}/></label>
    <label>API 地址<input value={form.baseUrl} placeholder="https://api.example.com/v1" disabled={busy} onChange={e=>change({baseUrl:e.target.value})}/></label>
    <label>API Key<input type="password" autoComplete="new-password" value={form.apiKey} placeholder={form.hasKey?'已保存；留空保留原 Key':'输入 API Key'} disabled={busy} onChange={e=>change({apiKey:e.target.value})}/></label>
    <p className="forge-muted">Key 使用系统凭据加密保存。修改 API 地址时需重新输入 Key。</p>
    <details><summary>自定义模型列表地址</summary><label>模型列表 URL（可选，同域名）<input value={form.modelsUrl} placeholder="默认根据 API 地址获取" disabled={busy} onChange={e=>change({modelsUrl:e.target.value})}/></label></details>
    <div className="forge-actions"><button type="button" disabled={busy||!form.id||!!form.apiKey||form.baseUrl!==sources?.find(x=>x.id===form.id)?.baseUrl||form.modelsUrl!==sources?.find(x=>x.id===form.id)?.modelsUrl} onClick={discover}>获取模型列表</button><span className="forge-muted">新增或修改 Key、地址后先保存，再获取列表。</span></div>
    {!!available.length&&<div className="forge-model-list">{available.map(id=><label className="forge-model-item" key={id}><input type="checkbox" checked={selected.includes(id)} disabled={busy} onChange={e=>setText((e.target.checked?[...selected,id]:selected.filter(x=>x!==id)).join('\n'))}/><code>{id}</code></label>)}</div>}
    <label>可选择的模型 ID（每行一个）<textarea value={text} disabled={busy} rows={5} onChange={e=>setText(e.target.value)} /></label>
    <label className="forge-fast-toggle"><input type="checkbox" checked={form.enabled} disabled={busy} onChange={e=>change({enabled:e.target.checked})}/><span>启用此来源</span></label>
    <div className="forge-actions"><button type="button" disabled={busy} onClick={save}>{busy?'正在处理…':'保存 API 来源'}</button>{form.id&&<button type="button" disabled={busy} onClick={()=>action(async()=>{setSources(await call('removeModelSource',{id:form.id}));edit(empty());setNotice('来源已删除。请重新启动客户端更新模型菜单。');})}>删除此来源</button>}</div>
    {error&&<p className="forge-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}
