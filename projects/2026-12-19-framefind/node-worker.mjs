import {parentPort} from 'node:worker_threads'
import {serve} from './demo/engine.mjs'

parentPort.on('message', serve(answer => parentPort.postMessage(answer)))
