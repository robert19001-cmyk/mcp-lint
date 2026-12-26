import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import Stripe from 'stripe';
import {api} from './billing.mjs';
import preview from './dist/preview.mjs';

const origin='https://studio.example';
const owner='a'.repeat(64);
const run={project:'orders',status:'preserved',singles:1,pairs:0};
function fixture(plan='pro'){
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const DB={
    prepare:q=>({bind:(...args)=>{
      const s=db.prepare(q);
      return {first:()=>s.get(...args),all:()=>({results:s.all(...args)}),run:()=>({meta:s.run(...args)})};
    }}),
    batch:items=>items.map(x=>x.run()),
  };
  const env={DB,TEST_WORKSPACES:createHash('sha256').update(owner).digest('hex'),STRIPE_MODE:'test',ORIGIN:origin,STRIPE_SECRET_KEY:'sk_test_mock',
    STRIPE_WEBHOOK_SECRET:'whsec_mock',PRO_PRICE:'price_pro',TEAM_PRICE:'price_team'};
  const price={id:'price_'+plan,unit_amount:plan==='pro'?900:2900,currency:'usd',active:true,livemode:false,
    recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
  const session={id:'cs_test_fake',url:'https://checkout.stripe.com/example',status:'open',livemode:false};
  const subscription={id:'sub_test',customer:'cus_test',status:'active',livemode:false,items:{data:[{price,quantity:1}]}};
  const calls=[];
  const stripe={
    webhooks:new Stripe(env.STRIPE_SECRET_KEY).webhooks,
    prices:{retrieve:async()=>price},
    checkout:{sessions:{create:async(params,options)=>{
      calls.push({params,options});
      return Object.assign(session,params);
    },retrieve:async()=>session}},
    subscriptions:{retrieve:async()=>subscription},
    billingPortal:{sessions:{create:async()=>({url:'https://billing.stripe.com/test'})}},
  };
  async function send(path,payload={},token=owner,headers={}){
    const req=new Request(origin+'/api/'+path,{method:'POST',
      headers:{authorization:'Bearer '+token,...headers},body:JSON.stringify(payload)});
    const res=await api(req,env,stripe);
    return {code:res.status,...await res.json()};
  }
  async function start(){
    assert.equal((await send('checkout',{plan})).code,200);
    Object.assign(session,{customer:'cus_test',subscription:'sub_test',status:'complete',payment_status:'paid'});
  }
  return {env,db,stripe,subscription,price,calls,session,send,start};
}

test('preview never accepts credentials or purchases, including with configured bindings',async()=>{
  const {env,send}=fixture();
  const response=await preview.fetch(new Request(origin+'/api/checkout',{method:'POST'}),env);
  assert.equal(response.status,503);
  assert.equal((await (await preview.fetch(new Request(origin+'/api/plans'),env)).json()).mode,'preview');
  env.STRIPE_MODE='live';env.STRIPE_SECRET_KEY='sk_live_mock';
  assert.equal((await send('checkout',{plan:'pro'})).code,503);
});
test('retries use the same durable intent and require a matching paid checkout',async()=>{
  const {stripe,send,calls,session}=fixture();
  const original=stripe.checkout.sessions.create;
  stripe.checkout.sessions.create=async(...args)=>{await original(...args);throw Error('timeout');};
  assert.equal((await send('checkout',{plan:'pro'})).code,503);
  stripe.checkout.sessions.create=original;
  assert.equal((await send('checkout',{plan:'pro'})).code,200);
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].params.managed_payments.enabled,true);
  assert.deepEqual(calls[0].params.line_items,[{price:'price_pro',quantity:1}]);
  assert.notEqual(calls[0].params.client_reference_id,owner);
  assert.equal((await send('checkout',{plan:'pro'})).url,session.url);
  assert.equal(calls.length,2);
  assert.equal((await send('history')).code,402);
  assert.equal((await send('checkout',{plan:'team'})).code,409);
});
test('validates Stripe SDK signatures, handles duplicates and blocks stale access after cancellation',async()=>{
  const {send,start,session,env,stripe,subscription,db}=fixture();
  await start();
  const event={type:'checkout.session.completed',data:{object:session}};
  const header=stripe.webhooks.generateTestHeaderString({payload:JSON.stringify(event),secret:env.STRIPE_WEBHOOK_SECRET});
  assert.equal((await send('webhook',event)).code,400);
  const post=()=>send('webhook',event,owner,{'stripe-signature':header});
  assert.equal((await post()).code,200);
  assert.equal(db.prepare('SELECT subscription FROM workspaces').get().subscription,'sub_test');
  assert.equal((await post()).code,200);
  assert.equal((await send('history')).code,200);
  subscription.status='canceled';
  assert.equal((await post()).code,200);
  assert.equal((await send('history')).code,402);
  assert.equal((await send('portal')).code,200);
});
test('only accepts aggregates, caps Pro projects and keeps the last 100 results',async()=>{
  const {send,start}=fixture();
  await start();
  assert.equal((await send('run',{...run,records:[]})).code,400);
  assert.equal((await send('run',{...run,singles:-1})).code,400);
  for(let i=0;i<101;i++)assert.equal((await send('run',run)).code,200);
  assert.equal((await send('history')).runs.length,100);
  for(const project of ['two','three'])assert.equal((await send('run',{...run,project})).code,200);
  assert.equal((await send('run',{...run,project:'four'})).code,409);
  assert.equal((await send('key',{project:'orders',role:'reader'})).code,403);
});
test('isolates scoped team keys, revocation and project boundaries',async()=>{
  const {send,start}=fixture('team');
  await start();
  await send('run',run);
  await send('run',{...run,project:'other'});
  const issue=(role,revoke=false)=>send('key',{role,project:'orders',revoke});
  const writer=(await issue('writer')).key, reader=(await issue('reader')).key;
  assert.ok(writer && reader);
  assert.equal((await send('history',{},reader)).runs.length,1);
  assert.equal((await send('history',{},writer)).code,403);
  assert.equal((await send('portal',{},reader)).code,403);
  assert.equal((await send('run',run,reader)).code,403);
  assert.equal((await send('run',{...run,project:'other'},writer)).code,403);
  assert.equal((await send('run',run,writer)).code,200);
  await issue('writer',true);
  assert.equal((await send('run',run,writer)).code,401);
  assert.equal((await send('history',{},'f'.repeat(64))).code,401);
});
test('rejects cross-origin calls, oversized requests and incorrect prices',async()=>{
  const {send,price}=fixture();
  assert.equal((await send('run',run,owner,{origin:'https://wrong.example'})).code,403);
  assert.equal((await send('run',{junk:'x'.repeat(2049)})).code,413);
  price.unit_amount=99;
  assert.equal((await send('checkout',{plan:'pro'})).code,409);
});

test('sandbox checkout requires an invited owner even with a temporary test key',async()=>{
  const {env,send}=fixture();
  env.STRIPE_SECRET_KEY='rkcs_test_mock';
  assert.equal((await send('checkout',{plan:'pro'},'b'.repeat(64))).code,403);
  assert.equal((await send('checkout',{plan:'pro'})).code,200);
  env.STRIPE_MODE='live';env.OPEN_SALES='managed-approved';
  assert.equal((await send('checkout',{plan:'pro'})).code,503);
});

test('Team keeps 500 results per project and denies project 21',async()=>{
  const {send,start}=fixture('team');
  await start();
  for(let i=1;i<=20;i++)assert.equal((await send('run',{...run,project:'p'+i})).code,200);
  assert.equal((await send('run',run)).code,409);
  for(let i=0;i<500;i++)assert.equal((await send('run',{...run,project:'p1',singles:2})).code,200);
  const {runs}=await send('history');
  assert.equal(runs.length,519);
  assert.ok(runs.filter(x=>x.slug==='p1').every(x=>x.singles===2));
});

test('delayed settlement, retry, scheduled cancellation and final expiry',async()=>{
  const {send,start,session,subscription}=fixture();
  await start();
  session.payment_status='unpaid';
  for(const path of ['history','portal','key','run'])assert.equal((await send(path)).code,402);
  session.payment_status='paid';
  for(const status of ['past_due','incomplete','unpaid','paused','canceled']){
    subscription.status=status;
    assert.equal((await send('history')).code,402);
    assert.equal((await send('portal')).code,200);
  }
  subscription.status='active';
  subscription.cancel_at=1900000000;
  assert.equal((await send('history')).cancelAt,subscription.cancel_at);
  subscription.status='canceled';
  assert.equal((await send('history')).code,402);
});

test('rejects mismatched remote objects and paginated subscriptions',async()=>{
  const {send,start,session,subscription}=fixture();
  await start();
  session.id='cs_other';
  assert.equal((await send('checkout',{plan:'pro'})).code,409);
  assert.equal((await send('history')).code,402);
  session.id='cs_test_fake';
  subscription.id='sub_other';
  assert.equal((await send('history')).code,402);
  subscription.id='sub_test';
  subscription.items.has_more=true;
  assert.equal((await send('history')).code,402);
});

test('stale or modified signed payloads cannot bind. Async settlement can',async()=>{
  const {send,start,stripe,env,session,db}=fixture();
  await start();
  const event={type:'checkout.session.async_payment_succeeded',data:{object:session}};
  const post=(payload,timestamp)=>send('webhook',event,owner,{'stripe-signature':
    stripe.webhooks.generateTestHeaderString({payload:JSON.stringify(payload),secret:env.STRIPE_WEBHOOK_SECRET,timestamp})});
  assert.equal((await post(event,1)).code,400);
  assert.equal((await post({...event,id:'modified'})).code,400);
  assert.equal(db.prepare('SELECT subscription FROM workspaces').get().subscription,null);
  assert.equal((await post(event)).code,200);
  assert.equal(db.prepare('SELECT subscription FROM workspaces').get().subscription,'sub_test');
});

import {seal,unseal} from './backup.mjs';
test('local key backup authenticates contents and requires the passphrase',async()=>{
  const pass='test-only-password-123';
  const text=await seal(owner,pass);
  assert.ok(!text.includes(owner));
  assert.equal(await unseal(text,pass),owner);
  await assert.rejects(unseal(text,pass+'!'));
  const obj=JSON.parse(text);
  obj.data=(obj.data[0]==='A'?'B':'A')+obj.data.slice(1);
  await assert.rejects(unseal(JSON.stringify(obj),pass));
  await assert.rejects(seal(owner,'short'));
});
