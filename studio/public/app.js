import {mountLab} from '../lab.mjs';
const $ = id => document.getElementById(id);
const show = (id, value) => $(id).textContent = value;
const report = mountLab(() => new Worker('/analysis.js'));
let generation=0;
async function call(route,body={}){
  const current=generation;
  const key=$('key').value.trim();
  if(!/^[a-f0-9]{64}$/.test(key)) throw Error('Enter or generate a workspace key first.');
  const res=await fetch('/api/'+route,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  if(current!==generation || key!==$('key').value.trim())throw Error('Workspace changed. Reload history.');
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
  $('history').replaceChildren();
  const data=await call('history');
  show('feedback',data.plan+' · '+data.role+' · '+data.runs.length+' stored results'+(data.cancelAt?' · Access ends '+new Date(data.cancelAt*1000).toLocaleDateString():''));
  for(const x of data.runs) {
    const p=document.createElement('p');
    p.textContent=new Date(x.at).toLocaleString()+' · '+x.slug+' · '+x.status+
      (x.status==='lost'||x.status==='unrecoverable'?' · no plan':' · critical fields '+x.singles+' · pairs '+x.pairs);
    $('history').append(p);
  }
}
$('key').oninput=()=>{generation++;$('passphrase').value='';$('backup-file').value='';show('issued','');show('history','');show('feedback','');};
$('clear').onclick=()=>{$('key').value='';$('key').oninput();};
window.addEventListener('pagehide',()=>$('clear').click());
$('generate').onclick=()=>{if($('key').value && !confirm('Replace the current key in this browser? Save it first to keep access.'))return;$('key').oninput();$('key').value=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');};
action($('copy'),async()=>{if(!/^[a-f0-9]{64}$/.test($('key').value.trim()))throw Error('Enter a valid key first.');await navigator.clipboard.writeText($('key').value);show('feedback','Key copied. Save it before checkout.');});
action($('open'),load);
action($('portal'),async()=>redirect(await call('portal')));
action($('upload'),async()=>{
  const aggregate = report();
  if(!aggregate)throw Error('Run a comparison on your own files first. Incomplete audits or failed holdouts cannot be saved.');
  await call('run',{project:$('project').value,...aggregate});await load();
});
for(const id of ['rotate','revoke']) action($(id),async()=>{
  show('issued','');
  const {key}=await call('key',{role:$('scope').value,project:$('project').value,revoke:id==='revoke'});
  show('issued',key ?? 'Revoked');
});
try{
  const {tiers,mode}=await (await fetch('/api/plans')).json();
  const enabled=mode==='live'||mode==='test';
  show('mode',enabled ? (mode==='test'?'Sandbox billing · invited keys only. No real payments. ':'')+'Only the project slug, time, comparison status and critical counts are stored. Save your secret workspace key before checkout. No email recovery.' :
    'Free preview. Analysis works now. Hosted history and checkout are disabled. Planned monthly pricing in USD.');
  $('account').hidden=!enabled;
  if(enabled && new URLSearchParams(location.search).get('checkout')==='return')
    show('feedback','Paste your saved owner key and load history to verify payment. If payment is pending, retry history with the same key.');
  plan('Community','Free','Local scenarios, holdouts, field audits and JSON evidence.',false);
  for(const [id,t] of Object.entries(tiers))plan(id==='pro'?'Pro':'Team','$'+t.usd+' / month',(id==='pro'?'Personal use · ':'Business use · ')+t.projects+' projects · last '+t.runs+' runs per project · CI writer keys'+(id==='team'?' · reader keys':''),enabled);
}catch{show('mode','Workspace unavailable. Local analysis is still available.');}

import {seal,unseal} from '../backup.mjs';
function takePassphrase(){
  const value=$('passphrase').value;
  $('passphrase').value='';
  return value;
}
action($('backup'),async()=>{
  const text=await seal($('key').value.trim(),takePassphrase());
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  a.download='studio-key-backup.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  show('feedback','Keep the passphrase separate. Verify the backup before checkout.');
});
action($('restore'),async()=>{
  const file=$('backup-file').files[0];
  if(!file || file.size>1024)throw Error('Choose a Studio key backup.');
  const current=generation;
  const password=takePassphrase();
  let token;
  try{token=await unseal(await file.text(),password);}
  catch{throw Error('Check the backup file and passphrase.');}
  if(current!==generation)return;
  if($('key').value && $('key').value!==token && !confirm('Replace the current workspace key?'))return;
  $('key').value=token;
  $('key').oninput();
  show('feedback','Key restored locally. Load history to verify access.');
});
