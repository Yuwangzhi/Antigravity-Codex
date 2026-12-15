import {build} from 'esbuild';
import {readFile, writeFile} from 'node:fs/promises';
const read = name => readFile(name,'utf8');
const common = {bundle:true,minify:true,legalComments:'inline',logLevel:'warning'};
await build({...common, entryPoints:['src/server.mjs'],platform:'node',format:'cjs',target:'node20',outfile:'plugin/bin/progress.cjs'});
const bundle=await build({...common,entryPoints:['src/panel.js'],platform:'browser',format:'iife',target:'es2020',write:false});
const html = (await read('src/panel.html'))
  .replace('<!-- LOGO -->',await read('plugin/assets/logo.svg'))
  .replace('/* STYLES */', await read('src/styles.css'))
  .replace('/* SCRIPT */',()=>bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
await writeFile('plugin/bin/panel.html',html);
const licenses=[];
for(const pkg of ['lucide','@modelcontextprotocol/ext-apps','@modelcontextprotocol/sdk','zod']){
  const base='node_modules/'+pkg+'/';
  for(const path of ['LICENSE','LICENSE.md','LICENSE.txt']){
    try {licenses.push(pkg+'\n'+await read(base+path));break;} catch {}
  }
}
await writeFile('plugin/NOTICES.txt',licenses.join('\n\n'));
