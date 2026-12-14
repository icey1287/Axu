export async function decide(c,state,criteria) {
  const res=await fetch(c.routerBase+'/v1/systemone',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+c.key},
    signal:AbortSignal.timeout(12000),
    body:JSON.stringify({model:c.router,state,questions:{intent:{
      type:'choice', instructions:'选择最符合当前消息的意图，模糊时选 chat。',criteria
    }}})
  })
  if (!res.ok) throw Error('SystemOne HTTP '+res.status)
  return res.json()
}
