// ページ側に差し込む supabase-js もどき。from().select().range() / upsert / delete().in() / rpc / auth / channel
(function(){
  const call=async(body)=>{ const r=await fetch('http://localhost:8787/',{method:'POST',body:JSON.stringify({...body,uid:(window.__FAKEME||{}).id})}); return r.json(); };
  const listeners=[];
  function from(table){
    return {
      select:()=>({ in:(col,ids)=>call({op:'selectIn',table,ids}), range:(a,b)=>call({op:'select',table,range:[a,b]}), eq:()=>{ const me=async()=>({data:window.__FAKEME||{id:'u1',role:'hq',org:'hq',name:'テスト',fin:true},error:null}); return {single:me,maybeSingle:me}; } }),
      upsert:(rows,opt)=>call({op:'upsert',table,rows:Array.isArray(rows)?rows:[rows],conflict:(opt&&opt.onConflict)||({settings:'org,key',receipts:'org,client,month',payments:'org,who,month',days_off:'org,who,month',vendor_bank:'vendor_id'}[table])||'id'}).then(r=>{ (Array.isArray(rows)?rows:[rows]).forEach(row=>(r&&r.error?0:listeners.forEach(l=>l(table,'UPDATE',row)))); return r; }),
      delete:()=>({ in:(col,ids)=>call({op:'delete',table,ids}).then(r=>{ if(!(r&&r.error))ids.forEach(id=>listeners.forEach(l=>l(table,'DELETE',{id}))); return r; }) }),
    };
  }
  window.supabase={createClient:()=>({
    from, rpc:(fn,args)=>call({op:'rpc',fn,args}),
    functions:{ invoke:(name,opt)=>call({op:'fn',name,body:(opt&&opt.body)||{}}) },   // Edge Function のまね
    storage:{ from:(bucket)=>({
      upload:async(p,file)=>{ const b=new Uint8Array(await file.arrayBuffer()); let s=''; b.forEach(x=>s+=String.fromCharCode(x));
        const r=await call({op:'upload',bucket,path:p,b64:btoa(s)}); return r.error?{data:null,error:r.error}:{data:{path:p},error:null}; },
      createSignedUrls:async(paths)=>({data:paths.map(p=>({path:p,signedUrl:'http://localhost:8787/storage/'+bucket+'/'+p})),error:null}),
      remove:async(paths)=>({data:paths.map(p=>({name:p})),error:null}),
      createSignedUrl:async(p)=>({data:{signedUrl:'http://localhost:8787/storage/'+bucket+'/'+p},error:null}) }) },
    auth:{ getSession:async()=>({data:{session:window.__NOSESSION?null:{user:{id:'u1',email:'t@example.com'}}}}), onAuthStateChange:()=>{}, signInWithOtp:async()=>({error:null}), signOut:async()=>{} },
    channel:()=>{ const ch={on:(ev,opt,cb)=>{ listeners.push((t,type,row)=>{ if(t===opt.table)cb({eventType:type,new:row,old:row}); }); return ch; }, subscribe:(cb)=>{cb&&cb('SUBSCRIBED'); return ch;} }; return ch; },
  })};
  window.__fakeListeners=listeners;
})();
