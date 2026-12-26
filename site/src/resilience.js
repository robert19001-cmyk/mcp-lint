import { assessResilience } from '../../src/outcome/resilience.ts';
import checkout from '../../examples/outcome/orders/checkout.json';
import deduplicated from '../../examples/outcome/orders/deduplicated.json';
import before from '../../examples/outcome/orders/before.json';
import after from '../../examples/outcome/orders/after.json';

const el = id => document.getElementById(id);
const show = (id,text) => { el(id).textContent = text; };
let report;
function walk(index = 0, history = []) {
  el('choices').replaceChildren();
  el('trace').replaceChildren();
  const step = report.candidate.policy?.[index];
  if (!step) {
    show('count','NO GUARANTEED PLAN');
    show('action','An empty reply is ambiguous');
    show('reason','After a timeout, retrying could duplicate an order. Stopping could leave no order. Require a definitive status field or enable server deduplication, then try again.');
    return;
  }
  show('count',history.length+' calls made · '+step.remainingCalls+' more at most');
  show('action',step.tool ?? 'Done · one order');
  show('reason',!step.tool ? 'Every state still possible in this model has exactly one order.'
    : step.tool === 'order_status' ? 'A blind retry could create a duplicate. Read the status before deciding.'
    : step.states.includes('one') ? 'Reuse the original key. The server is assumed to deduplicate this retry.'
    : 'No order exists yet. Choose the result the agent will see.');
  for (const b of [...step.branches].sort((a,b)=>Number(b.outcome==='timeout')-Number(a.outcome==='timeout'))) {
    const button=document.createElement('button');
    const label=b.outcome==='timeout' ? 'Timeout' : b.reply.committed === undefined ? 'Success'
      : 'committed = '+b.reply.committed;
    button.textContent=label;
    button.onclick=()=>walk(b.next,[...history,step.tool+' → '+label]);
    el('choices').append(button);
  }
  for(const entry of history){
    const row=document.createElement('li');
    row.textContent=entry;
    el('trace').append(row);
  }
}
function refresh() {
  const options={losses:Number(el('losses').value)};
  const original=assessResilience(checkout,before.tools,options);
  const model=el('dedup').checked?deduplicated:checkout;
  const snapshot=el('signal').checked?before:after;
  report=assessResilience(model,snapshot.tools,options);
  const c=report.candidate;
  show('verdict',report.passed ? 'Guaranteed in model · '+c.worstCaseCalls+' calls max' : 'Blocked · no safe plan');
  el('verdict').className=report.passed?'':'block';
  el('curve').replaceChildren();
  for(const item of original.candidate.curve){
    const row=document.createElement('tr');
    for(const text of [item.losses,item.worstCaseCalls,c.curve[item.losses]?.worstCaseCalls ?? 'No plan']){
      const cell=document.createElement('td');
      cell.textContent=text;
      row.append(cell);
    }
    el('curve').append(row);
  }
  el('save').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify({model,snapshot,report},null,2)],{type:'application/json'}));
    a.download='retry-lab.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  walk();
}
for(const id of ['losses','signal','dedup']) el(id).onchange=refresh;
el('restart').onclick=()=>walk();
refresh();
