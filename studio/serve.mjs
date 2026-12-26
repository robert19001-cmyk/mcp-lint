const types = { 'index.html':'text/html', 'analysis.js':'text/javascript', 'app.js':'text/javascript', 'style.css':'text/css' };
export async function serve(req,env,files,api) {
  const { pathname } = new URL(req.url);
  if (pathname.startsWith('/api/')) return api(req,env);
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if(!['GET','HEAD'].includes(req.method) || !Object.hasOwn(types,name)) return new Response('Not found',{status:404});
  const bytes = Uint8Array.from(atob(files[name]),c=>c.charCodeAt(0));
  const body = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(req.method==='HEAD' ? null : body, {headers:{
    'content-type':types[name]+'; charset=utf-8','cache-control':'no-cache',
    'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  }});
}
