const $ = id => document.getElementById(id);
const show = (id, value) => $(id).textContent = value;
let task, evidence, draft, aggregate;
const labels = { lost:'REQUIRED → OPTIONAL', safe:'TWO STATUS SIGNALS', pending:'WRITE STILL IN FLIGHT', own:'LOCAL FILES' };
const display = {
  lost: ['Recovery guarantee lost', 'The server made committed optional. An empty reply can now mean zero orders or one. Retrying could create a duplicate. Stopping could leave no order.'],
  safe: ['Either signal is enough', 'The agent can still tell whether to retry if one signal disappears. Losing both makes the two outcomes indistinguishable.'],
  pending: ['The write may still commit', 'Even two negative signals cannot rule out a late write. A definitive settlement check or an idempotent submission would need a new model.'],
};
const field = f => [f.tool, f.field].filter(Boolean).join('.');
function render(result, mode) {
  const { comparison:c, audit:a, holdout:h } = result;
  evidence = result;
  const complete = a?.status === 'complete';
  const single = complete ? a.cuts.filter(x=>x.hide.length===1).length : null;
  const pair = complete ? a.cuts.length - single : null;
  const good = c.after.recovery.guaranteed;
  const blocked = h && h.status !== 'matched';
  const status = blocked ? 'HOLDOUT ' + h.status : c.status;
  aggregate = (complete || a?.status === 'unrecoverable') && !blocked && mode === 'own'
    ? {status:c.status, singles:single ?? 0, pairs:pair ?? 0} : null;
  show('case',labels[mode]);
  show('verdict',status.toUpperCase());
  $('verdict').className = 'pill' + (good && !blocked && complete ? ' ok':'');
  const [title,message] = display[mode] ?? [
    blocked ? 'Review the model before relying on it' : 'Recovery ' + c.status,
    'Model comparison only. Field audit: ' + (a?.status ?? 'missing tool') + '. ' +
      (h ? 'Holdout: ' + 'unexpected calls = ' + h.unexpected.length + ', unseen transitions = ' + h.unseen + '.' : 'No holdout supplied.')];
  show('title',title);
  show('message',message);
  for(const [id, r] of [['old',c.before],['new',c.after]]) {
    show(id,r.recovery.guaranteed ? '≤ ' + r.recovery.worstCaseSteps + ' calls' : 'No plan');
  }
  show('singles', single ?? '—');
  show('pairs', pair ?? '—');
  const fixes = c.repair.solutions.map(s=>s.restore.map(field).join(' + '));
  const cuts = a?.cuts.map(s=>s.hide.map(field).join(' + ')) ?? [];
  show('advice', [
    fixes.length ? 'Restore the following required fields or tools: ' + fixes.join(' OR ') : '',
    cuts.length ? 'Critical sets: ' + cuts.join(' OR ') : '',
    a?.status === 'limit' || c.repair.status === 'limit' ? 'Search incomplete. Review full evidence.' : '',
  ].filter(Boolean).join('\n') || (good ? 'Review the evidence for the modeled plan.' : 'No sufficient repair found. Review the action semantics.'));
  show('validation',complete ? 'Checked ' + a.evaluations + ' field-loss cases.' : 'No field count is available for this result.');
  $('output').hidden = false;
}
function reset(){
  task?.terminate();
  evidence = aggregate = draft = null;
  $('output').hidden = $('saveDraft').hidden = true;
  show('error','');show('draft','');
}
function start(data) {
  reset();
  show('error','Analyzing locally…');
  const w = task = new Worker('/analysis.js');
  const timer = setTimeout(()=>{if(task===w){w.terminate();show('error','Time limit reached. Try a smaller model.');}},12000);
  w.onerror = ()=>{clearTimeout(timer);show('error','Analysis worker unavailable. Reload the page.');};
  w.onmessage = ({data:r})=>{
    clearTimeout(timer);
    w.terminate();
    if(task!==w)return;
    show('error',r.error ?? '');
    if (r.error) return;
    if (r.draft) {
      draft = r.draft.scenario;
      show('draft',r.draft.samples+' calls → '+r.draft.transitions+' transitions. '+r.draft.gaps.length+' unobserved tool/state combinations. Review missing effects and selected signals before use.');
      $('saveDraft').hidden=false;
    } else render(r,data.mode);
  };
  w.postMessage(data);
}
document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{
  const mode=button.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  reset();
  $('files').hidden=mode!=='own';
  if(mode!=='own')start({mode});
});
async function read(id) {
  const file=$(id).files[0];
  if(!file || file.size>4000000) throw Error('Select a JSON file under 4 MB for '+id+'.');
  try{return JSON.parse(await file.text());}catch{throw Error('Invalid JSON in '+id+'.');}
}
for(const id of ['compare','learn']) $(id).onclick=async()=>{
  reset();
  try{
    if(id==='learn')start({mode:id,config:await read('config'),records:await read('records')});
    else start({mode:'own',model:await read('model'),before:await read('before'),after:await read('after'),
      records:$('holdout').files.length ? await read('holdout') : undefined});
  }catch(e){show('error',e.message);}
};
$('files').onchange=reset;
function download(name,data){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  link.download=name+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
$('export').onclick=()=>download('recovery-evidence',evidence);
$('saveDraft').onclick=()=>download('review-before-use',draft);
start({mode:'lost'});
async function call(route,body={}){
  const key=$('key').value.trim();
  if(!/^[a-f0-9]{64}$/.test(key)) throw Error('Enter or generate a workspace key first.');
  const res=await fetch('/api/'+route,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok)throw Error(data.error);
  return data;
}
function action(button,fn){
  button.onclick=async()=>{button.disabled=true;show('feedback','');try{await fn();}catch(e){show('feedback',e.message);}finally{button.disabled=false;}};
}
function redirect(data){
  const url = new URL(data.url);
  if(!['https://checkout.stripe.com','https://billing.stripe.com'].includes(url.origin))throw Error('Unexpected Stripe address');
  location.assign(url.href);
}
function plan(name,amount,text,enabled){
  const card=document.createElement('div');card.className='plan';
  const cost=document.createElement('b'), desc=document.createElement('p');
  card.append(name,cost,desc);cost.textContent=amount;desc.textContent=text;
  if(enabled){
    const button=document.createElement('button');button.textContent='Choose '+name+' ↗';
    action(button,async()=>{
      if(!confirm('Have you stored your workspace key securely? You will need it to reopen your history and manage billing.'))return;
      redirect(await call('checkout',{plan:name.toLowerCase()}));
    });
    card.append(button);
  }
  $('plans').append(card);
}
async function load(){
  const data=await call('history');
  $('history').replaceChildren();
  show('feedback',data.plan+' · '+data.role+' · '+data.runs.length+' stored results');
  for(const x of data.runs) {
    const p=document.createElement('p');
    p.textContent=new Date(x.at).toLocaleString()+' · '+x.slug+' · '+x.status+
      (x.status==='lost'||x.status==='unrecoverable'?' · no plan':' · critical fields '+x.singles+' · pairs '+x.pairs);
    $('history').append(p);
  }
}
$('key').oninput=()=>{show('issued','');show('history','');show('feedback','');};
$('generate').onclick=()=>{$('key').oninput();$('key').value=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');};
action($('copy'),async()=>{await navigator.clipboard.writeText($('key').value);show('feedback','Key copied. Save it before checkout.');});
action($('open'),load);
action($('portal'),async()=>redirect(await call('portal')));
action($('upload'),async()=>{
  if(!aggregate)throw Error('Run a comparison on your own files first. Incomplete audits or failed holdouts cannot be saved.');
  await call('run',{project:$('project').value,...aggregate});await load();
});
for(const id of ['rotate','revoke']) action($(id),async()=>{
  const {key}=await call('key',{role:$('scope').value,project:$('project').value,revoke:id==='revoke'});
  show('issued',key ?? 'Revoked');
});
try{
  const {tiers,mode}=await (await fetch('/api/plans')).json();
  const enabled=mode==='live'||mode==='test';
  show('mode',enabled ? (mode==='test'?'Sandbox billing · no real payments. ':'')+'Only the project slug, time, comparison status and critical counts are stored. Save your secret workspace key before checkout. No email recovery.' :
    'Free preview. Analysis works now. Hosted history and checkout are disabled. Planned monthly pricing in USD.');
  $('account').hidden=!enabled;
  plan('Community','Free','Local scenarios, holdouts, field audits and JSON evidence.',false);
  for(const [id,t] of Object.entries(tiers))plan(id==='pro'?'Pro':'Team','$'+t.usd+' / month',t.projects+' projects · last '+t.runs+' runs per project · CI writer keys'+(id==='team'?' · reader keys':''),enabled);
}catch{show('mode','Workspace unavailable. Local analysis is still available.');}
