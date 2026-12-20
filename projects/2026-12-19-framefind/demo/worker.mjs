import {serve} from './engine.mjs'

const receive = serve(answer => self.postMessage(answer))
self.onmessage = event => receive(event.data)
