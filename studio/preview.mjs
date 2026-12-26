import {tiers} from './plans.mjs';
export function api(req){
  return new URL(req.url).pathname==='/api/plans' && req.method==='GET'
    ? Response.json({tiers,mode:'preview'})
    : Response.json({error:'Billing is disabled in this preview'},{status:503});
}
