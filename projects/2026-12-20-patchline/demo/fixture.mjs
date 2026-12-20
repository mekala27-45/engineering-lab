// Fictional registry and reviewer identities. Time is fixed for repeatable runs.
export const start = '2026-12-20T10:00:00Z'
export const hour = 3600000
export const at = h => new Date(Date.parse(start)+h*hour).toISOString().replace('.000Z','Z')

const node = (name,...deps) => ({name,version:'1.0.0',deps})
const patch = (name,age,proof='verified',to='1.0.1') =>
  ({name,to,released:age===null?null:at(-age),proof})
const batch = (id,...changes) => ({id,author:'builder',changes})
const fix = (name,to='1.0.1') => ({name,from:'1.0.0',to})
export function sample() {
  return {
    services:['checkout','invoices','notices'],
    graph:[
      node('checkout','receipt','courier','raster'),
      node('invoices','receipt','ledger','archive'),
      node('notices','courier','palette'),
      node('receipt','decimal','parcel'),node('ledger','decimal'),
      node('courier','parcel','stamp'),node('stamp','courier'),
      ...['raster','archive','palette','parcel','decimal','lint-kit','chalk'].map(x=>node(x))
    ],
    fixes:[fix('parcel'),fix('decimal'),fix('stamp'),fix('archive'),fix('lint-kit')],
    batches:[
      batch('P01',patch('palette',104)),
      batch('P02',patch('raster',52)),
      batch('P03',patch('archive',7,'missing')),
      batch('P04',patch('decimal',8)),
      batch('P05',patch('parcel',4)),
      batch('P06',patch('stamp',3),patch('chalk',12,'verified','1.0.2')),
      batch('P07',patch('lint-kit',22)),
      batch('P08',patch('receipt',null)),
      batch('P09',patch('ledger',72)),
      batch('P10',patch('chalk',96))
    ]
  }
}
