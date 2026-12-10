'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {transformSync}=require('esbuild');
function mount(call){
 const slots=[],pending=[];let cursor=0;
 const react={createElement:(type,props,...children)=>({type,props:props||{},children}),useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],next=>slots[i]=typeof next==='function'?next(slots[i]):next];},useEffect(effect,deps){const i=cursor++,old=slots[i];if(!old||deps.some((d,n)=>!Object.is(d,old[n]))){slots[i]=deps;pending.push(effect);}}};
 const code=transformSync(fs.readFileSync(path.join(__dirname,'../ui/model-sources.jsx'),'utf8'),{loader:'jsx',format:'cjs'}).code;
 const sandbox={module:{exports:{}},require:id=>{assert.equal(id,'react');return react;}};vm.runInNewContext(code,sandbox);
 return async()=>{let tree;for(let i=0;i<3;i++){cursor=0;tree=sandbox.module.exports.default({call});for(const effect of pending.splice(0))effect();await Promise.resolve();}return tree;};
}
function find(node,predicate){if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}}else if(node&&typeof node==='object'){if(predicate(node))return node;return find(node.children,predicate);}return null;}
const control=(tree,label)=>find(tree,node=>node.props['aria-label']===label);
const button=(tree,label)=>find(tree,node=>node.type==='button'&&node.children.includes(label));

test('discovery in the Fast settings panel displays all returned IDs and saves detected ultra only for selected models',async()=>{
 const sol='gpt-6.2-sol',vendor='vendor-only',source={id:'a'.repeat(24),name:'Test',baseUrl:'https://example.test/v1',modelsUrl:'',enabled:true,hasKey:true,models:[sol]};
 let saved;
 const render=mount(async(method,args)=>{
  if(method==='modelSources')return [source];
  if(method==='discoverSourceModels'){assert.equal(args.includeReasoning,true);return {models:[sol,vendor],detectedReasoningLevels:{[sol]:['high','ultra'],[vendor]:['low']},detectedServiceTiers:{[sol]:['priority','ultrafast'],[vendor]:[]}};}
  assert.equal(method,'saveModelSource');saved=JSON.parse(JSON.stringify(args));return [{...source,...saved}];
 });
 let tree=await render();control(tree,'编辑 API 来源').props.onChange({target:{value:source.id}});tree=await render();
 await button(tree,'获取模型列表').props.onClick();tree=await render();
 assert(find(tree,node=>node.type==='code'&&node.children.includes(vendor)));
 assert(find(tree,node=>node.type==='p'&&node.children.some(text=>typeof text==='string'&&text.includes('high / ultra'))));
 await button(tree,'保存 API 来源').props.onClick();assert.deepEqual(saved.models,[sol]);assert.deepEqual(saved.detectedReasoningLevels,{[sol]:['high','ultra']});assert.deepEqual(saved.detectedServiceTiers,{[sol]:['priority','ultrafast']});assert.deepEqual(saved.reasoningLevels,{});
});

test('model source context UI edits two models independently, persists numbers, reopens and clears to default',async()=>{
 let saved={id:'a'.repeat(24),name:'Fixture',baseUrl:'https://example.test/v1',modelsUrl:'',hasKey:true,enabled:true,models:['vendor-model','gpt-6.2-sol'],reasoningLevels:{}};let calls=0;
 const call=async(method,args)=>{if(method==='modelSources')return [saved];assert.equal(method,'saveModelSource');calls++;saved={...saved,...JSON.parse(JSON.stringify(args))};return [saved];};
 let render=mount(call),tree=await render();control(tree,'编辑 API 来源').props.onChange({target:{value:saved.id}});tree=await render();
 let input=control(tree,'上下文大小（tokens）');assert(input,'context editor must be shown');
 input.props.onChange({target:{value:'200000'}});tree=await render();
 control(tree,'配置模型').props.onChange({target:{value:'gpt-6.2-sol'}});tree=await render();assert.equal(control(tree,'上下文大小（tokens）').props.value,'');
 control(tree,'上下文大小（tokens）').props.onChange({target:{value:'1000000'}});tree=await render();
 await button(tree,'保存 API 来源').props.onClick();tree=await render();
 assert.deepEqual(saved.contextWindows,{'vendor-model':200000,'gpt-6.2-sol':1000000});
 render=mount(call);tree=await render();control(tree,'编辑 API 来源').props.onChange({target:{value:saved.id}});tree=await render();assert.equal(control(tree,'上下文大小（tokens）').props.value,200000);
 control(tree,'上下文大小（tokens）').props.onChange({target:{value:''}});tree=await render();await button(tree,'保存 API 来源').props.onClick();tree=await render();
 assert.deepEqual(saved.contextWindows,{'gpt-6.2-sol':1000000});
 control(tree,'上下文大小（tokens）').props.onChange({target:{value:'1.5'}});tree=await render();await button(tree,'保存 API 来源').props.onClick();tree=await render();
 assert.equal(calls,2,'invalid input must not be sent to the host');assert(find(tree,node=>node.props.role==='alert'));
 control(tree,'上下文大小（tokens）').props.onChange({target:{value:''}});tree=await render();
 find(tree,node=>node.type==='textarea').props.onChange({target:{value:'vendor-model'}});tree=await render();await button(tree,'保存 API 来源').props.onClick();
 assert.deepEqual(saved.contextWindows,{},'removed model settings must be pruned');
});
