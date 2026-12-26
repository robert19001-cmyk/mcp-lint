import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {assessResilience, type RecoveryScenario} from '../../src/outcome/index.js';
import type {MCPTool} from '../../src/core/rule.js';

const file = (name:string) => JSON.parse(readFileSync(new URL('../../examples/outcome/orders/'+name+'.json',import.meta.url),'utf8'));
const model:RecoveryScenario = file('checkout');
const before:MCPTool[] = file('before').tools;
const after:MCPTool[] = file('after').tools;

describe('ambiguous delivery', () => {
  it('finds a break invisible with reliable transport and supplies a counterexample', () => {
    const r=assessResilience(model, after, {before,losses:3});
    expect(r.change).toBe('lost');
    expect(r.reasons).toEqual(['transport-loss']);
    expect(r.baseline?.curve.map(x=>x.worstCaseCalls)).toEqual([1,3,5,7]);
    expect(r.candidate.curve.map(x=>x.worstCaseCalls)).toEqual([1,null]);
    expect(r.candidate.firstFailure).toBe(1);
    expect(r.candidate.counterexample![0].responses).toContainEqual(
      expect.objectContaining({tool:'create_order',outcome:'timeout'}));
    expect(assessResilience(model,before,{before:after}).change).toBe('gained');
  });

  it('checks status after a timeout and stops on a confirmed write',()=>{
    const r=assessResilience(model,before,{maxCalls:3});
    expect(r.passed).toBe(true);
    const p=r.candidate.policy!;
    const timeout=p[0].branches.find(b=>b.outcome==='timeout')!;
    const check=p[timeout.next];
    expect(check.tool).toBe('order_status');
    expect(check.states).toEqual(['absent','one']);
    expect(check.lossesLeft).toBe(0);
    for(const b of check.branches) {
      expect(p[b.next].tool).toBe((b.reply as any).committed ? null : 'create_order');
    }
    expect(r.candidate.blindRetryRisks).toEqual([{step:0,tool:'create_order',from:'one',to:'duplicate'}]);
    expect(assessResilience(model,before,{maxCalls:2,forbidBlindRisk:true}).reasons)
      .toEqual(['call-budget','blind-retry-risk']);
  });

  it('requires modeled deduplication rather than trusting annotations',()=>{
    const tools=structuredClone(after);
    tools[1].annotations={idempotentHint:true};
    expect(assessResilience(model,tools).passed).toBe(false);
    const r=assessResilience(file('deduplicated'),tools,{losses:3,forbidBlindRisk:true});
    expect(r.passed).toBe(true);
    expect(r.candidate.curve.map(c=>c.worstCaseCalls)).toEqual([1,2,3,4]);
    expect(r.candidate.blindRetryRisks).toEqual([]);
  });

  it('fails closed on partial and invalid inputs',()=>{
    for (const losses of [-1,0.5,4,NaN]) expect(()=>assessResilience(model,before,{losses})).toThrow();
    expect(()=>assessResilience(model,before,{maxCalls:-2})).toThrow();
    expect(()=>assessResilience(model,[before[0]])).toThrow();
    expect(()=>assessResilience({...model,actions:[...model.actions,model.actions[0]]},before)).toThrow();
    expect(assessResilience(model,[before[1]],{before}).change).toBe('lost');
    expect(assessResilience(file('in-flight'),before).reasons).toEqual(['no-nominal-plan']);
  });
  it('handles terminal and arbitrary names without counting a synthetic step',()=>{
    const m={...model,initial:['[]'],goal:'[]'};
    const r=assessResilience(m,before,{maxCalls:0,losses:3});
    expect(r.passed).toBe(true);
    expect(r.candidate.policy).toEqual([{states:['[]'],lossesLeft:3,remainingCalls:0,tool:null,branches:[]}]);
  });
});

// Independent bounded decision-tree search. No graph solver, state tags or synthetic actions.
// Each of two tools has one edge per state, landing in 0, 1 or forbidden 2.
// Its two replies are either indistinguishable or distinguish the previous state.
it('agrees with an independent decision tree over 324 tiny workflows at three loss budgets',()=>{
  const tools:MCPTool[]=['a','b'].map(name=>({name,inputSchema:{type:'object'},
    outputSchema:{type:'object',properties:{signal:{type:'integer'}},required:['signal']}}));
  for (let a=0;a<18;a++) for (let b=0;b<18;b++) {
    const effects=[a,b].map(n=>[n%3,Math.floor(n/3)%3]);
    const split=[a>=9,b>=9];
    const m={initial:['0'],goal:'1',avoid:['2'],actions:tools.map(({name},i)=>({
      capability:name,edges:effects[i].map((to,s)=>({from:String(s),to:String(to),observation:{signal:split[i]?s:0}}))
    }))};
    const memo=new Map<string,boolean>();
    function wins(states:number[],losses:number,horizon:number):boolean{
      if(states.includes(2)) return false;
      if(!states.includes(0)) return true;
      if(!horizon) return false;
      const key=[horizon,losses,...states].join('/');
      if(memo.has(key)) return memo.get(key)!;
      const yes=effects.some((edge,i)=>{
        const targets=states.map(s=>edge[s]);
        if(losses && !wins([...new Set([...states,...targets])].sort(),losses-1,horizon-1)) return false;
        return split[i] ? targets.every(t=>wins([t],losses,horizon-1))
          : wins([...new Set(targets)].sort(),losses,horizon-1);
      });
      memo.set(key,yes);
      return yes;
    }
    // Only three nonempty safe beliefs per budget level. A shortest winning path never repeats one.
    const r=assessResilience(m,tools,{losses:2});
    for(let k=0;k<=2;k++){
      let best:number|null=null;
      for(let h=0;h<=3*(k+1);h++) if(wins([0],k,h)){best=h;break;}
      expect(r.candidate.curve[k]?.worstCaseCalls ?? null).toBe(best);
    }
  }
});
