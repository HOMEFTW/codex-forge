import React, {useEffect,useState} from 'react';
import ModelSources from './model-sources.jsx';

export default function FastModelSettings({plugin,call}) {
  const [value,setValue]=useState(null),[models,setModels]=useState(null),[error,setError]=useState(''),[listError,setListError]=useState(''),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false),[revision,setRevision]=useState(0);
  const [ultrafastText,setUltrafastText]=useState('');
  function load(result){const settings={...result};delete settings.sol62Context500k;setValue(settings);setUltrafastText((settings.ultrafastModels||[]).join('\n'));}
  useEffect(()=>{let live=true;call('settings',{id:plugin.id}).then(result=>live&&load(result)).catch(e=>live&&setError(e.message));return()=>{live=false;};},[plugin.id]);
  useEffect(()=>{
    if(!value)return;
    let live=true;setModels(null);setListError('');
    call('fastModels',{enableTerra:value.enableTerra}).then(result=>live&&setModels(result)).catch(e=>live&&setListError(e.message));
    return()=>{live=false;};
  },[value?.enableTerra,revision]);
  const hidden=value?.hiddenModels||[],visible=models?.filter(model=>!hidden.includes(model.id)).length||0;
  const empty=!!models?.length&&visible===0;
  function change(next){setValue(current=>({...current,...next}));setNotice('');setError('');}
  async function save(){
    setSaving(true);setError('');setNotice('');
    try{const saved=await call('saveSettings',{id:plugin.id,value:{...value,ultrafastModels:ultrafastText.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)}});load(saved);setNotice('已保存，完整退出并重新启动客户端后生效。');}
    catch(e){setError(e.message);}finally{setSaving(false);}
  }
  return <div className="forge-settings-form forge-fast-settings">
    {!plugin.enabled&&<p className="forge-muted">插件已停用；启用并重启后将应用这些设置。</p>}
    {error&&<p className="forge-error" role="alert">{error}</p>}
    {!value?<p>正在读取设置…</p>:<>
      <label>默认速度<select value={value.defaultSpeed} disabled={saving} onChange={e=>change({defaultSpeed:e.target.value})}><option value="fast">Fast（默认）</option><option value="ultrafast">Ultrafast</option><option value="native">跟随客户端选择</option></select></label>
      <label className="forge-fast-toggle"><input type="checkbox" checked={value.enableTerra} disabled={saving} onChange={e=>change({enableTerra:e.target.checked})}/><span>启用 GPT-6.1-Terra 模型与 Fast 支持</span></label>
      <p className="forge-muted">补齐 Terra 模型和 Fast 档位。Fast 的实际可用性与计费由模型服务决定。</p>
      <p className="forge-muted">GPT-6.2-Sol 默认使用 500K 上下文，无需开启；若服务商声明更低的最大窗口，则遵循该上限。</p>
      <label>原生视频理解<select value={value.videoMode||"client"} disabled={saving} onChange={e=>change({videoMode:e.target.value})}><option value="off">关闭</option><option value="client">按需读取画面与音频（本地 FFmpeg）</option><option value="server">上传整段视频（需要 Files API）</option></select></label>
      {value.videoMode&&value.videoMode!=="off"&&<p className="forge-muted">使用 GPT-6.3 Astra，在输入框拖入、粘贴或添加单个视频，也可发送「#视频 总结这段视频」再选文件。{value.videoMode==="server"?"视频将上传到当前来源，完成后尝试删除。":"模型可按需读取所选视频的画面和声音。"}来源明确拒绝 video_read 时，Forge 会尝试用普通工具和本机 FFmpeg 分段读取。回复注明实际模式，可能产生多轮费用。</p>}
      <label>额外启用 Ultrafast 的模型（每行一个模型 ID）<textarea value={ultrafastText} disabled={saving} onChange={e=>{setUltrafastText(e.target.value);setNotice('');setError('');}}/></label>
      <p className="forge-muted">模型目录自带的 Ultrafast 会自动显示。若自定义服务支持该档位，可在此补充模型 ID；发送独立的 ultrafast 参数，服务不支持时可能拒绝请求。</p>
      <div className="forge-model-heading"><h3>默认来源在对话中显示的模型</h3><span>{models?`${visible} / ${models.length} 个显示`:''}</span></div>
      <div className="forge-actions"><button type="button" disabled={saving||!hidden.length} onClick={()=>change({hiddenModels:[]})}>恢复默认显示</button><button type="button" disabled={saving} onClick={()=>setRevision(revision+1)}>重新读取模型</button></div>
      {listError&&<p className="forge-error" role="alert">{listError}</p>}
      {!models&&!listError&&<p role="status">正在读取模型…</p>}
      {models?.length===0&&<p>尚无可选择的模型。请先让客户端获取模型目录，再重新读取。</p>}
      {empty&&<p className="forge-error" role="alert">请至少保留一个可选择的模型。</p>}
      {models&&<div className="forge-model-list">{models.map(model=>{
        const checked=!hidden.includes(model.id);
        return <label className="forge-model-item" key={model.id}><input type="checkbox" aria-label={'显示 '+model.id} checked={checked} disabled={saving||checked&&visible===1} onChange={e=>change({hiddenModels:e.target.checked?hidden.filter(id=>id!==model.id):[...hidden,model.id]})}/><span><strong>{model.name}</strong><code>{model.id}</code></span>{model.fast&&<small>Fast</small>}{model.ultrafast&&<small>Ultrafast</small>}</label>;
      })}</div>}
      <button disabled={saving||empty||!models&&!listError} onClick={save}>{saving?'正在保存…':'保存设置'}</button>
      {notice&&<p role="status">{notice}</p>}
      <ModelSources call={call}/>
    </>}
  </div>;
}
