import {readFileSync, writeFileSync} from 'node:fs'

function bundle(read) {
  // This fixed entry list supports our named, single-line imports only.
  function join(files) {
    return files.map(file => read(file + '.mjs')
      .replace(/^import \{[^}]+\} from '[^']+'$/gm, '')
      .replace(/^export /gm, '')).join('\n')
  }
  const worker = join(['tree', 'engine', 'worker'])
  const ui = join(['fixtures', 'encoder', 'market', 'tree', 'audit', 'history', 'pool', 'sample', 'pixel', 'scale'])
    .replace("new URL('./worker.mjs', import.meta.url)", 'workerURL')
  if (/^\s*(import|export)\s/m.test(ui + worker) || /<\/script/i.test(ui + worker) ||
      ui.includes('import.meta') || !ui.includes('new Worker(workerURL,')) {
    throw new Error('unsupported module in standalone build')
  }
  const code = "const workerURL = URL.createObjectURL(new Blob([" + JSON.stringify(worker) +
    "], {type: 'text/javascript'}))\n" + ui
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; worker-src blob:"
  return read('scale.html')
    .replace('<link rel="stylesheet" href="./scale.css">', () =>
      '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n<style>' + read('scale.css') + '</style>')
    .replace('<script type="module" src="./scale.mjs"></script>', () =>
      '<script type="module">\n' + code + '\n</script>')
    .replace('<a href="./index.html">Original demo</a>', '<span>Offline edition</span>')
}

const output = bundle(name => readFileSync(new URL('./demo/' + name, import.meta.url), 'utf8'))
const path = new URL('./FrameFind-Scale.html', import.meta.url)
if (process.argv.includes('--check')) {
  if (readFileSync(path, 'utf8') !== output) throw new Error('Regenerate with node bundle-scale.mjs')
  console.log('FrameFind standalone HTML matches the tested source')
} else {
  writeFileSync(path, output)
}
