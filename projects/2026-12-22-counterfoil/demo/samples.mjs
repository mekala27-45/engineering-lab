// All usage, rates, teams and identifiers are fictional.
export const scenarios = ['offset','gap','mixed','clean','split']
export function sample(mode='offset') {
  const usage=[],lines=[]
  function request(id,team,model,day,input,cached,output,rev=1,deleted=false){
    usage.push({id,team,model,day:'2026-12-'+day,input,cached,output,rev,void:deleted})
  }
  request('run-21','Atlas','swift','07',3500000,500000,400000)
  request('run-22','Atlas','swift','15',2700000,700000,600000)
  request('run-22','Atlas','swift','15',3000000,1000000,600000,2)
  usage.push({...usage.at(-1)})
  request('run-23','Atlas','swift','16',5000000,2000000,2000000)
  request('run-24','Orbit','deep','21',8000000,3000000,1000000)
  request('run-25','Orbit','deep','22',4000000,1000000,500000)
  request('run-25','Orbit','deep','22',4000000,1000000,500000,2,true)
  function line(id,team,model,period,meter,tokens,cents){
    lines.push({id,team,model,period,meter,tokens,cents})
  }
  const a=(id,p,m,t,c)=>line(id,'Atlas','swift',p,m,t,c)
  a('L01',0,'input',3000000,600)
  a('L02',0,'input',2000000,400)
  a('L03',0,'cache',1500000,75)
  a('L04',0,'output',1000000,800)
  a('L05',1,'input',3000000,mode==='offset'?600:480)
  a('L06',1,'cache',2000000,80)
  a('L07',1,'output',2000000,1280)
  const b=(id,m,t,c)=>line(id,'Orbit','deep',1,m,t,c)
  b('L08','input',5000000,1600)
  if(mode!=='gap') b('L09','cache',mode==='offset'?1500000:3000000,mode==='offset'?120:240)
  b('L10','output',1000000,1280)
  if(mode==='gap') b('L11','output',187500,240)
  if(mode==='mixed') {
    lines[0].tokens+=1000000
    lines[0].cents+=250
    line('L12','Vale','swift',0,'input',1000000,200)
  }
  const doc = {invoice:'SIM-'+mode,currency:'USD',usage,lines}
  if (mode === 'split') {
    doc.allocation = 'largest-remainder'
    // 400.8, 300.3 and 298.9 cents. The second line took the first's cent.
    Object.assign(lines[0], {tokens:2004000,cents:400})
    Object.assign(lines[1], {tokens:1501500,cents:301})
    a('L11',0,'input',1494500,299)
  }
  return doc
}
