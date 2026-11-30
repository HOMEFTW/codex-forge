'use strict';
exports.activate=forge=>{
  forge.handle('echo',async args=>{
    const text=String(args.text||'').slice(0,1000);
    await forge.request('storage.set',{key:'text',value:text});
    await forge.request('web.publish',{name:'plugin.example.web-panel.changed',value:{text}});
    return {text};
  });
};
