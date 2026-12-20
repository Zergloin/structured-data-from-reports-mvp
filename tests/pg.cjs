const {PGlite}=require(process.env.PGLITE || '@electric-sql/pglite')
const db=new PGlite(process.env.PGDATA_TEST)
;(async()=>{
 for await (const l of require('readline').createInterface({input:process.stdin})){
  const [sql,args]=JSON.parse(l)
  try {
   const r=args ? (await db.query(sql,args)).rows : await db.exec(sql)
   console.log(JSON.stringify({rows:r}))
  }catch(e){console.log(JSON.stringify({code:e.code,error:e.message}))}
 }
 await db.close()
})()
