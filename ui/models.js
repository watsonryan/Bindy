'use strict';
// Quick ask preferences never enter a terminal response.
(() => {
  const api=window.bindy, el=id=>document.getElementById(id);
  const agent=el('agent'), model=el('model'), container=model.closest('label');
  const choices={
    codex:api ? [] : [{value:'example',label:'Demo model'}],
    claude:['Sonnet','Opus','Haiku'].map(label=>({value:label.toLowerCase(),label}))
  };
  let prefs, loading=false, queried=false;
  function paint() {
    if (!prefs) return;
    const provider=agent.value;
    const items=choices[provider];
    container.hidden=!items;
    model.replaceChildren(new Option('CLI default',''));
    if (!items) return;
    const saved=prefs[provider];
    if (saved && !items.some(m=>m.value===saved)) model.add(new Option(saved+' (saved)',saved));
    for (const {label,value} of items) model.add(new Option(label,value));
    if (provider==='codex' && api) {
      if (loading || (queried && !items.length)) {
        const status=new Option(loading?'Loading models…':'Model list unavailable','_status');
        status.disabled=true;
        model.add(status);
      }
      if (!loading) model.add(new Option('Refresh models…','_refresh'));
    }
    model.value=saved;
    model.title='Quick ask model · '+(saved||'Use CLI default');
  }
  async function load(refresh=false) {
    if (!api || !prefs || loading || agent.value!=='codex' || (queried && !refresh) ||
        el('bubble').hidden || el('chat').hidden) return;
    queried=loading=true;
    paint();
    try { choices.codex=await api.models(refresh); }
    catch { choices.codex=[]; }
    finally { loading=false; paint(); }
  }
  model.addEventListener('change', async ()=>{
    const provider=agent.value, value=model.value;
    if (value==='_refresh') { paint(); return load(true); }
    const previous=prefs[provider];
    prefs[provider]=value;
    paint();
    if(!api) return;
    const result=await api.chooseModel(provider,value).catch(()=>({ok:false,error:'Unable to save that model.'}));
    if(!result.ok && prefs[provider]===value) {
      prefs[provider]=previous;
      paint();
      el('error').textContent=result.error;
      el('error').hidden=false;
    }
  });
  agent.addEventListener('change',()=>{ paint(); load(); });
  const observer=new MutationObserver(()=>load());
  for (const id of ['bubble','chat']) observer.observe(el(id),{attributes:true,attributeFilter:['hidden']});
  window.configureModels=initial=>{
    prefs={codex:'',claude:'',...initial};
    paint();
    // The app can start unfolded for the optional build wrapper.
    setTimeout(()=>load(),0);
  };
  if (!api) window.configureModels();
})();
