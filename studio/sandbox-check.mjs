// Explicit opt-in. Use two disposable, paid TEST workspaces only. No Checkout creation.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const base='https://mcp-lint-sandbox.robert19001-cmyk.workers.dev/api/';
assert.equal(process.argv[2],'--disposable-test-workspaces');
const [pro,team]=JSON.parse(readFileSync(process.argv[3],'utf8'));
assert.ok(pro!==team && [pro,team].every(k=>/^[a-f0-9]{64}$/.test(k)));
assert.equal((await (await fetch(base+'plans',{redirect:'error'})).json()).mode,'test');
async function post(key,path,body={},expected=200){
  const res=await fetch(base+path,{method:'POST',redirect:'error',
    headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(res.status,expected,path+' returned '+res.status);
  return res.json();
}
const run={project:'qa-1',status:'preserved',singles:1,pairs:0};
for(const [key,plan,limit] of [[pro,'pro',3],[team,'team',20]]){
  const h=await post(key,'history');
  assert.ok(h.plan===plan && h.role==='owner' && h.runs.every(r=>/^qa-\d+$/.test(r.slug)));
  for(let i=1;i<=limit;i++)await post(key,'run',{...run,project:'qa-'+i,singles:i});
  await post(key,'run',{...run,project:'qa-'+(limit+1)},409);
  assert.equal(new Set((await post(key,'history')).runs.map(r=>r.slug)).size,limit);
  const scope={project:run.project,role:'writer'};
  const old=(await post(key,'key',scope)).key;
  const writer=(await post(key,'key',scope)).key;
  await post(old,'run',run,401);
  await post(writer,'history',{},403);
  await post(writer,'run',{...run,project:'qa-2'},403);
  await post(writer,'run',{...run,singles:limit});
  await post(key,'key',{...scope,revoke:true});
  await post(writer,'run',run,401);
  const r={...scope,role:'reader'};
  if(plan==='pro')await post(key,'key',r,403);
  else{
    const reader=(await post(key,'key',r)).key;
    const history=await post(reader,'history');
    assert.ok(history.role==='reader' && history.runs.length && history.runs.every(x=>x.slug===run.project));
    await post(reader,'run',run,403);
    await post(reader,'portal',{},403);
    await post(key,'key',{...r,revoke:true});
    await post(reader,'history',{},401);
  }
  console.log(plan,'project cap, history and scopes OK');
}
for(const [key,count] of [[pro,3],[team,20]])
  assert.equal((await post(key,'history')).runs[0].singles,count);
console.log('Same-slug isolation OK');
