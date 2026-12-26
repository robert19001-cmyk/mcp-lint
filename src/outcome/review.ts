import {z} from 'zod';
import {parseScenario, type RecoveryScenario} from './diff.js';
import {assessResilience, type ResilienceReport} from './resilience.js';
import type {MCPTool} from '../core/rule.js';

const units = z.number().int().min(0).max(1_000_000_000);
const name = z.string().min(1);
const id = z.union([name,z.number().int()]);
const costs = z.strictObject({
  cents: z.array(z.strictObject({tool:name, perAttempt:units})).min(1),
  maxCents:units.optional(),
});
const call = z.object({
  request:z.object({jsonrpc:z.literal('2.0'),id,method:z.literal('tools/call'),params:z.object({name})}),
  timeout:z.literal(true).optional(),
  response:z.object({jsonrpc:z.literal('2.0'),id,error:z.never().optional(),
    result:z.object({isError:z.literal(false).optional(),
      structuredContent:z.custom<Record<string,unknown>>(v=>!!v && typeof v==='object' && !Array.isArray(v)).optional()})}).optional(),
}).refine(x=> x.timeout ? !x.response : !!x.response && x.response.id===x.request.id);
type Plan = NonNullable<ResilienceReport['candidate']['policy']>;
export interface ReviewOptions {
  losses?:number;
  costs?:unknown;
  trace?:unknown;
  suggest?:boolean;
  details?:boolean;
}

function replay(plan:Plan, input:unknown) {
  const calls=z.array(call).max(4096).parse(input);
  let index=0;
  for(const [i,event] of calls.entries()){
    const step=plan[index];
    if(step.tool===null) return {status:'after-stop',step:i+1};
    if(step.tool!==event.request.params.name)
      return {status:'different-action',step:i+1};
    const observed=event.response?.result.structuredContent ?? {};
    const branch=step.branches.find(b=>event.timeout ? b.outcome==='timeout'
      : b.outcome==='reply' && Object.entries(b.reply as Record<string,unknown>).every(
        ([k,v])=>Object.hasOwn(observed,k) && observed[k]===v));
    if(!branch) return {status:event.timeout?'loss-budget-exceeded':'unexpected-reply',step:i+1};
    index=branch.next;
  }
  return plan[index].tool===null ? {status:'matched',step:calls.length}
    : {status:'incomplete',step:calls.length+1};
}

// Compute the most expensive complete path of the selected policy. This is
// independent of which path takes the most calls. Every attempt is charged.
function price(plan:Plan, input:unknown){
  const cfg=costs.parse(input);
  const rates=new Map(cfg.cents.map(x=>[x.tool,x.perAttempt]));
  if(rates.size!==cfg.cents.length) throw Error('Duplicate cost.');
  const dp=new Map<number,number>();
  for(const [i,step] of [...plan.entries()].sort((a,b)=>a[1].remainingCalls-b[1].remainingCalls)){
    if(step.tool===null){dp.set(i,0);continue;}
    const amount=rates.get(step.tool);
    if(amount===undefined) throw Error('Missing tool cost.');
    const total=amount+step.branches.reduce((m,b)=>Math.max(m,dp.get(b.next)!),0);
    if(!Number.isSafeInteger(total)) throw Error('Invalid cost or policy.');
    dp.set(i,total);
  }
  return {worstCaseCents:dp.get(0)!,maxCents:cfg.maxCents??null};
}

// Only promote already-declared tracked scalar properties. Never edit the user's files.
function promote(model:ReturnType<typeof parseScenario>,tools:readonly MCPTool[], losses:number, details:boolean){
  const fields=model.actions.flatMap(a=>{
    const schema=tools.find(t=>t.name===a.capability)?.outputSchema;
    const required=Array.isArray(schema?.required)?schema.required:[];
    return Object.keys(a.edges[0].observation).sort().filter(k=>
      Object.hasOwn(schema?.properties??{},k) && !required.includes(k)).map(field=>({tool:a.capability,field}));
  });
  const solutions=[];
  let tried=0;
  function* candidates(size:number){
    for(let i=0;i<fields.length;i++){
      if(size===1)yield [fields[i]];
      else for(let j=i+1;j<fields.length;j++)yield [fields[i],fields[j]];
    }
  }
  for(const size of [1,2]){
    for(const changes of candidates(size)){
      if(tried>=32) return {status:'limit',tried,solutions};
      const patched=tools.map(tool=>{
        const extra=changes.filter(c=>c.tool===tool.name).map(c=>c.field);
        if(!extra.length) return tool;
        const old=tool.outputSchema?.required;
        return {...tool,outputSchema:{...tool.outputSchema,required:[...Array.isArray(old)?old:[],...extra]}};
      });
      tried++;
      const review=assessResilience(model,patched,{losses});
      if(review.passed) solutions.push({fieldCount:size,worstCaseCalls:review.candidate.worstCaseCalls,
        ...(details?{require:changes}:{})});
    }
    if(solutions.length) return {status:'found',tried,solutions};
  }
  return {status:'none-within-two',tried,solutions};
}

/** Aggregate-only review by default. Never echoes arguments or recorded values. */
export function reviewRecovery(scenario:RecoveryScenario,tools:readonly MCPTool[],options:ReviewOptions={}){
  const model=parseScenario(scenario);
  const analysis=assessResilience(model,tools,{losses:options.losses});
  const plan=analysis.candidate.policy;
  const reasons=[...analysis.reasons];
  const budget=options.costs===undefined || !plan?null:price(plan,options.costs);
  if(budget && budget.maxCents!==null && budget.worstCaseCents>budget.maxCents) reasons.push('cost-budget');
  const trace=options.trace===undefined||!plan?null:replay(plan,options.trace);
  if(trace && trace.status!=='matched') reasons.push('trace-'+trace.status);
  const repair=options.suggest && !plan?promote(model,tools,analysis.losses,options.details===true):null;
  return {schemaVersion:1,passed:!reasons.length,reasons,losses:analysis.losses,
    worstCaseCalls:analysis.candidate.worstCaseCalls,budget,trace,repair};
}
