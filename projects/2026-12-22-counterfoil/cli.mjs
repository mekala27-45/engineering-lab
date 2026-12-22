import {readFileSync} from 'node:fs'
import {audit} from './demo/engine.mjs'
import {sample} from './demo/samples.mjs'
const input=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')):sample()
const report=audit(input)
console.log(JSON.stringify(report,null,2))
