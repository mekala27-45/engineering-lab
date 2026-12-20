// Bundle just this demo's local, named ESM exports into one offline document.
// Keep dependency order explicit. Syntax checks and Chrome cover this artifact too.
import {readFileSync,writeFileSync} from 'node:fs'
import {Script} from 'node:vm'

const read=file=>readFileSync(new URL('./demo/'+file,import.meta.url),'utf8')
const modules=['sample','fixtures','encoder','search','decisions','policies']
const source=modules.map(name=>read(name+'.mjs')
  .replace(/^import \{[^}]+\} from '\.\/[a-z]+\.mjs'$/gm,'')
  .replace(/^export (?=const |function )/gm,'')
).join('\n')
new Script(source)
if (/<\/script/i.test(source)) throw new Error('unexpected script boundary')
const html=read('policies.html')
  .replace('<a href="./index.html">Back to triage</a>','<small>OFFLINE STUDY</small>')
  .replace('<link rel="stylesheet" href="./policies.css">',()=>'<style>\n'+read('policies.css')+'</style>')
  .replace('<script type="module" src="./policies.mjs"></script>',()=>
    '<script type="module">\n'+source+'\n</script>')
if (/<(?:script|link)\b[^>]*\b(?:src|href)=/i.test(html)) throw new Error('external asset')
writeFileSync(process.argv[2] ?? 'FrameFind-Policies.html',html,{flag:'wx'})
