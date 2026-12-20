import {simulate} from './demo/sim.mjs'
const rows=[10,15,20].flatMap(n=>['cooldown','fifo','priority'].map(p=>simulate(p,n)))
console.log(JSON.stringify(rows,null,2))
