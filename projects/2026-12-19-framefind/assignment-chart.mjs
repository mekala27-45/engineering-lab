// A static SVG also renders inside the repository without a running server.
export function assignmentChart({n,eligible,results}) {
  const x=count=>264+count*450/eligible
  const ink='#193632', muted='#526962', teal='#08725e', orange='#b74c20'
  const text=(x,y,label,size=17,fill=ink,weight=500,anchor='start')=>
    '<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-size="'+size+
    '" font-weight="'+weight+'" fill="'+fill+'">'+label+'</text>'
  const line=(a,b,c,d,stroke,width)=>
    '<line x1="'+a+'" x2="'+c+'" y1="'+b+'" y2="'+d+
    '" stroke="'+stroke+'" stroke-width="'+width+'"/>'
  const dot=(cx,cy)=>'<circle cx="'+cx+'" cy="'+cy+'" r="6" fill="'+ink+'" stroke="white" stroke-width="2"/>'
  const out=[
    '<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="534" viewBox="0 0 1060 534" role="img" aria-labelledby="title desc">',
    '<title id="title">FrameFind · Sensitivity to the event assignment</title>',
    '<desc id="desc">'+results.map(r=>r.label+', replay '+r.observed+', mean '+r.mean+
      ', fifth to 95th percentile '+r.low+' to '+r.high).join('. ')+'.</desc>',
    '<rect width="1060" height="534" rx="18" fill="#f6f8f4"/>',
    '<g font-family="Arial, Helvetica, sans-serif">',
    text(32,39,'FRAMEFIND    /    EVENT REPLAY',14,teal,700),
    text(32,81,'How much does the shuffle change?',32,ink,700),
    text(32,113,n+' reports per label condition. The same '+eligible+' passed the original cutoff in both.',18,muted),
    line(34,146,66,146,teal,9),text(78,152,'5th to 95th percentile',16),
    dot(278,146),text(292,152,'Seeded replay',16),
    text(782,190,'Replay',15,muted,700,'middle'),text(867,190,'Mean',15,muted,700,'middle'),
    text(973,190,'P05 to P95',15,muted,700,'middle')
  ]
  for (let i=0;i<=eligible;i+=5) {
    out.push(line(x(i),202,x(i),449,'#d1ddd6',1),text(x(i),190,i,14,muted,500,'middle'))
  }
  results.forEach((row,i)=>{
    const y=228+49*i, color=i<2 ? teal : i<4 ? orange : '#555c94'
    if (i===4) out.push(line(32,397,1028,397,'#c6d3cb',1))
    out.push(text(32,y+6,row.label,18,ink,600),
      line(x(row.low),y,x(row.high),y,color,10),dot(x(row.observed),y),
      text(782,y+6,row.observed,18,ink,700,'middle'),text(867,y+6,row.mean,18,ink,500,'middle'),
      text(973,y+6,row.low+' to '+row.high,17,ink,500,'middle'))
  })
  out.push(text(32,483,'Correct uses clean labels. Wrong uses deliberately incorrect labels. The target ticket is present.',16,muted),
    text(32,508,'Extra counts the additional suggestions from fallback in either condition. Only event placement varies.',16,muted),
    '</g>','</svg>')
  return out.join('\n')+'\n'
}
