import {build} from 'esbuild';
import {readFileSync, mkdirSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
const bundle = async entry => (await build({entryPoints:[entry],write:false,minify:true,bundle:true,
  target:'es2022',platform:'browser',format:'esm',conditions:['worker']})).outputFiles[0].contents;
const resources = {};
for(const file of ['index.html','app.js','style.css','analysis.js']){
  const data = file==='analysis.js' ? await bundle('analyze.mjs') : file==='app.js' ? await bundle('public/app.js') : readFileSync('public/'+file);
  resources[file] = gzipSync(data).toString('base64');
}
mkdirSync('dist',{recursive:true});
writeFileSync('dist/resources.mjs','export default '+JSON.stringify(resources));
for(const preview of [true,false]){
  const result=await build({stdin:{contents:`import files from './dist/resources.mjs';
import {serve} from './serve.mjs';
import {api} from './${preview?'preview':'billing'}.mjs';
export default {fetch: (req,env) => serve(req,env,files,api)}`,resolveDir:process.cwd()},
    bundle:true,format:'esm',platform:'browser',conditions:['worker'],target:'es2022',minify:true,
    outfile:'dist/'+(preview?'preview':'worker')+'.mjs',metafile:true});
  if(preview && Object.keys(result.metafile.inputs).some(path=>path.includes('stripe/')))throw Error('Stripe present in preview');
}
