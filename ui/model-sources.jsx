import React,{useEffect,useState} from 'react';
const empty=()=>({name:'',baseUrl:'https://api.openai.com/v1',modelsUrl:'',apiKey:'',enabled:true,models:[],reasoningLevels:{},contextWindows:{},detectedServiceTiers:{}});
const effortNames={none:'关闭',minimal:'最少',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最大',ultra:'极高'};
export default function ModelSources({call}){
  const [sources,setSources]=useState(null),[form,setForm]=useState(empty),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[available,setAvailable]=useState([]),[desktop,setDesktop]=useState(true),[reasoningModel,setReasoningModel]=useState('');
  useEffect(()=>{let live=true;call('modelSources').then(value=>live&&setSources(value)).catch(e=>{if(live){if(e.code==='DESKTOP_ONLY')setDesktop(false);else setError(e.message);}});return()=>{live=false;};},[]);
  function edit(value){setForm({...value,apiKey:'',reasoningLevels:value.reasoningLevels||{},contextWindows:value.contextWindows||{}});setText(value.models.join('\n'));setReasoningModel('');setAvailable([]);setError('');setNotice('');}
  function change(value){setForm(f=>({...f,...value}));setError('');setNotice('');}
  async function action(task){setBusy(true);setError('');setNotice('');try{await task();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function save(){await action(async()=>{
    const models=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const contextWindows=Object.fromEntries(Object.entries(form.contextWindows||{}).filter(([id,value])=>models.includes(id)&&value!=='').map(([id,value])=>{const size=Number(value);if(!Number.isSafeInteger(size)||size<=0)throw Error('上下文大小请填写正整数 tokens，或留空使用默认值。');return [id,size];}));
    const selectedLevels=values=>Object.fromEntries(Object.entries(values||{}).filter(([id])=>models.includes(id)));
    const list=await call('saveModelSource',{id:form.id,name:form.name,baseUrl:form.baseUrl,modelsUrl:form.modelsUrl,apiKey:form.apiKey,enabled:form.enabled,models,contextWindows,reasoningLevels:selectedLevels(form.reasoningLevels),detectedReasoningLevels:selectedLevels(form.detectedReasoningLevels),detectedServiceTiers:selectedLevels(form.detectedServiceTiers)});setSources(list);const saved=list.find(x=>x.id===form.id)||list.at(-1);edit(saved);setNotice('来源已加密保存。模型菜单和上下文大小在完整退出并重启客户端后更新。');
  });}
  async function discover(){await action(async()=>{const {models,detectedReasoningLevels,detectedServiceTiers}=await call('discoverSourceModels',{id:form.id,includeReasoning:true});setAvailable(models);change({detectedReasoningLevels,detectedServiceTiers});setNotice(models.length?'已获取模型，请勾选需要的模型并保存。':'服务返回了空模型列表，可以手动填写模型 ID。');});}
  const selected=[...new Set(text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
  const activeModel=selected.includes(reasoningModel)?reasoningModel:selected[0]||'',levels=form.reasoningLevels?.[activeModel],tiers=form.detectedServiceTiers?.[activeModel];
  function configureLevels(value){const next={...form.reasoningLevels};if(value===null)delete next[activeModel];else next[activeModel]=value;change({reasoningLevels:next});}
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
    <label>此来源保存的模型 ID（每行一个）<textarea value={text} disabled={busy} rows={5} onChange={e=>setText(e.target.value)} /></label>
    <p className="forge-muted">这里可以查看和保存服务提供的模型。对话框只显示官方客户端可选且未被插件隐藏的模型。</p>
    {!!selected.length&&<fieldset className="forge-source-reasoning"><legend>逐模型设置</legend>
      <label>配置模型<select aria-label="配置模型" value={activeModel} disabled={busy} onChange={e=>setReasoningModel(e.target.value)}>{selected.map(id=><option key={id} value={id}>{id}</option>)}</select></label>
      <label>上下文大小（tokens）<input aria-label="上下文大小（tokens）" type="number" min="1" max={Number.MAX_SAFE_INTEGER} step="1" placeholder="留空使用默认值，例如 500000" value={form.contextWindows?.[activeModel]??''} disabled={busy} onChange={e=>change({contextWindows:{...form.contextWindows,[activeModel]:e.target.value}})}/></label>
      <p className="forge-muted">只覆盖此来源的当前模型。按服务商实际支持填写；留空恢复默认值，GPT-6.2-Sol 默认 500K。原生预留比例保持不变，例如填写 500000、预留 5% 时显示 475000 可用。</p>
      <label className="forge-fast-toggle"><input type="checkbox" checked={!!levels} disabled={busy} onChange={e=>configureLevels(e.target.checked?['low','medium','high']:null)}/><span>自定义此模型的思考档位</span></label>
      {levels&&<div className="forge-actions">{Object.entries(effortNames).map(([id,name])=><label className="forge-fast-toggle" key={id}><input type="checkbox" checked={levels.includes(id)} disabled={busy} onChange={e=>configureLevels(e.target.checked?[...levels,id]:levels.filter(x=>x!==id))}/><span>{name}（{id}）</span></label>)}</div>}
      <p className="forge-muted">{Array.isArray(tiers)?'此 API 声明的速度档位：'+(tiers.map(id=>id==='priority'?'Fast':'Ultrafast').join(' / ')||'无')+'。':'此 API 未提供速度档位声明。'}</p>
      <p className="forge-muted">{form.detectedReasoningLevels?.[activeModel]?.length?'此 API 声明的思考档位：'+form.detectedReasoningLevels[activeModel].join(' / ')+'。':'尚无此 API 的档位声明。Sol 和 Astra 默认使用官方客户端的思考档位。'} 自定义勾选优先，保存并重启后生效。</p>
    </fieldset>}
    <label className="forge-fast-toggle"><input type="checkbox" checked={form.enabled} disabled={busy} onChange={e=>change({enabled:e.target.checked})}/><span>启用此来源</span></label>
    <div className="forge-actions"><button type="button" disabled={busy} onClick={save}>{busy?'正在处理…':'保存 API 来源'}</button>{form.id&&<button type="button" disabled={busy} onClick={()=>action(async()=>{setSources(await call('removeModelSource',{id:form.id}));edit(empty());setNotice('来源已删除。请重新启动客户端更新模型菜单。');})}>删除此来源</button>}</div>
    {error&&<p className="forge-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}
