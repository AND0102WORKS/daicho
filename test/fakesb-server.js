// 手元の PostgreSQL に対する、supabase-js もどきの裏口。テスト専用（RLS は使わない）。
const http=require('http'); const {Client}=require('pg');
const pg=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'});
const q=(sql,params)=>pg.query(sql,params);
const ident=s=>{ if(!/^[a-z_][a-z0-9_]*$/.test(s))throw new Error('bad ident '+s); return '"'+s+'"'; };
const JSONCOLS={};   // 表ごとの json/jsonb 列（配列・オブジェクトを JSON の文字列にして渡す）
async function jsonCols(t){ if(!JSONCOLS[t]){ const r=await q("select column_name from information_schema.columns where table_name=$1 and data_type in ('json','jsonb')",[t]); JSONCOLS[t]=new Set(r.rows.map(x=>x.column_name)); } return JSONCOLS[t]; }
// 写真の保存領域（Supabase Storage）のまね：ファイルに置いて /storage/ で返す
const fs=require('fs'), path=require('path'), STORE=path.join(require('os').tmpdir(),'fakesb-storage');
// FAKESB_RLS=1：ログインしている人の権限（行ごとの決まり）で動かす。呼び出し1回＝1つのまとまり（途中で断られたら全部戻る）。ふだんのテストは今までどおり裏口
let chain=Promise.resolve();
function handleAs(body){ if(process.env.FAKESB_RLS!=='1')return handle(body);
  const run=async()=>{ await pg.query('begin'); try{ await pg.query("select set_config('request.jwt.claim.sub',$1,true)",[body.uid||'00000000-0000-0000-0000-0000000000aa']); if(body.op!=='fn'&&body.op!=='upload')await pg.query('set local role authenticated');
    const r=await handle(body); await pg.query('commit'); return r; }catch(e){ await pg.query('rollback'); throw e; } };
  const p=chain.then(run,run); chain=p.catch(()=>{}); return p; }
async function handle(body){
  const {op,table,rows,ids,range,fn,args,conflict}=body;
  if(op==='upload'){ const f=path.join(STORE,body.bucket,body.path); fs.mkdirSync(path.dirname(f),{recursive:true}); fs.writeFileSync(f,Buffer.from(body.b64,'base64')); return {path:body.path}; }
  if(op==='fn'&&body.name==='case-photos'){   // src/functions/case-photos と同じ確かめ方：その業者の工程の案件の写真だけ。場所（path）は返さない
    const b=body.body||{}; const v=await q('select id,name,org from vendors where token=$1 and active',[b.token]); if(!v.rows.length)return {photos:[]};
    const p=String(b.proc||'').startsWith('M:')?await q('select m.case_id from case_members m join vendors v on v.id=m.vendor_id where v.token=$1 and v.active and m.case_id=$2',[b.token,String(b.proc).slice(2)])   // 案件のメンバー（見るだけ）
      :await q('select case_id from procs where id=$1 and vendor_id=$2',[b.proc,v.rows[0].id]);   // 業者は番号で確かめる if(!p.rows.length)return {photos:[]};
    if(b.del){   // 自分が入れた写真を外す（Edge Function の POST {del} のまね）：登録を消してから本体も消す
      const f=await q('select path from photos where id=$1 and case_id=$2 and vendor_id=$3',[b.del,p.rows[0].case_id,v.rows[0].id]); if(!f.rows.length)return {ok:false};
      const d=await q('select del_my_photo($1,$2) r',[b.token,b.del]); if(d.rows[0].r!==true)return {ok:false};
      try{ fs.unlinkSync(path.join(STORE,'reports',f.rows[0].path)); }catch(e){} return {ok:true}; }
    const ph=await q('select id,cat,phase,vendor_id from photos where case_id=$1 order by created_at',[p.rows[0].case_id]);
    const hs=await q("select value from settings where org=$1 and key='photo_cats'",[v.rows[0].org]), hv=hs.rows.length&&Array.isArray(hs.rows[0].value)?hs.rows[0].value:[], hid=hv.filter(x=>x&&x.hide).map(x=>x.n);   // 「社内だけ」の区分は渡さない（本人の写真は別）
    return {photos:ph.rows.filter(r=>r.vendor_id===v.rows[0].id||hid.indexOf(r.cat)<0).map(r=>({id:r.id,cat:r.cat,phase:r.phase,mine:r.vendor_id===v.rows[0].id}))}; }
  if(op==='fn'&&body.name==='notify-order'){   // src/functions/notify-order のまね：送ったことにして記録だけ残す（携帯の通知は登録のある台数、メールはアドレスがあれば）
    if((body.body||{}).status||(body.body||{}).test_mail){ const k=(await q("select name,value from app_secrets")).rows, g=n=>(k.find(x=>x.name===n)||{}).value||'';
      if(!(body.body||{}).test_mail)return {ok:true,mail_ready:!!(g('RESEND_API_KEY')&&g('MAIL_FROM')),has_key:!!g('RESEND_API_KEY'),from:g('MAIL_FROM'),push_ready:true};
      if(!g('RESEND_API_KEY')||!g('MAIL_FROM'))return {ok:false,reason:'not_set'}; if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.body.test_mail))return {ok:false,reason:'bad_address'};
      await q("insert into notify_log(org,kind,ok,detail) values ('hq','mail',true,$1)",['test:'+body.body.test_mail]); return {ok:true}; }
    if((body.body||{}).proc_id){ const p=(await q('select id,org,who,ask from procs where id=$1',[body.body.proc_id])).rows[0]; if(!p||p.ask!=='打診中'||!p.who)return {ok:false,reason:'not_ready'};
      const v=(await q('select id,email from vendors where name=$1 and active',[p.who])).rows[0]; if(!v)return {ok:false,reason:'no_vendor'};
      const n=(await q('select count(*)::int n from vendor_push where vendor_id=$1',[v.id])).rows[0].n;
      if(n)await q("insert into notify_log(org,proc_id,vendor_id,kind,ok,detail) values ($1,$2,$3,'push',true,$4)",[p.org,p.id,v.id,n+'/'+n+'台']);
      return {ok:true,push:n,pushTotal:n,mail:v.email?'sent':'no_address'}; }
    const o=(await q('select id,org,who,st,token from orders where id=$1',[(body.body||{}).order_id])).rows[0]; if(!o)return {ok:false,reason:'no_order'}; if(o.st==='下書き'||!o.token)return {ok:false,reason:'draft'};
    const v=(await q('select id,email from vendors where name=$1 and active',[o.who])).rows[0]; if(!v)return {ok:false,reason:'no_vendor'};
    const n=(await q('select count(*)::int n from vendor_push where vendor_id=$1',[v.id])).rows[0].n, mail=v.email?'sent':'no_address';
    if(n)await q("insert into notify_log(org,order_id,vendor_id,kind,ok,detail) values ($1,$2,$3,'push',true,$4)",[o.org,o.id,v.id,n+'/'+n+'台']);
    if(v.email)await q("insert into notify_log(org,order_id,vendor_id,kind,ok) values ($1,$2,$3,'mail',true)",[o.org,o.id,v.id]);
    return {ok:true,push:n,pushTotal:n,mail}; }
  if(op==='selectIn'){ const r=await q(`select * from ${ident(table)} where id = any($1)`,[ids]); return r.rows; }
  if(op==='select'){ const r=await q(`select * from ${ident(table)} order by 1 offset $1 limit $2`,[range[0],range[1]-range[0]+1]); return r.rows; }
  if(op==='rpc'){ Object.keys(args).forEach(k=>{ if(args[k]!==null&&typeof args[k]==='object'&&!((fn==='submit_plan'||fn==='issue_invoice_pick'||fn==='vendor_sched_set')&&Array.isArray(args[k])))args[k]=JSON.stringify(args[k]); });   // jsonb の引数（submit_plan の日の配列＝int[]、issue_invoice_pick の完了報告の id＝text[] は、配列のまま渡す）
    const names=Object.keys(args); const r=await q(`select * from ${ident(fn)}(${names.map(n=>ident(n)+' => $'+(names.indexOf(n)+1)).join(',')})`,names.map(n=>args[n]));
    if(r.fields.length===1&&r.fields[0].name===fn) return r.rows.length?r.rows[0][fn]:null; return r.rows; }
  if(op==='delete'){ await q(`delete from ${ident(table)} where id = any($1)`,[ids]); return null; }
  if(op==='upsert'){
    const jc=await jsonCols(table);
    for(const row of rows){
      Object.keys(row).forEach(c=>{ if(jc.has(c)&&row[c]!==null&&typeof row[c]==='object')row[c]=JSON.stringify(row[c]); });
      const cols=Object.keys(row); const keys=(conflict||'id').split(',');
      const sql=`insert into ${ident(table)} (${cols.map(ident).join(',')}) values (${cols.map((_,i)=>'$'+(i+1)).join(',')})
        on conflict (${keys.map(ident).join(',')}) do update set ${cols.filter(c=>keys.indexOf(c)<0).map(c=>ident(c)+'=excluded.'+ident(c)).join(',')||'id=excluded.id'}`;
      await q(sql,cols.map(c=>row[c]));
    }
    return null;
  }
  throw new Error('unknown op '+op);
}
const SCHEMA=process.env.FAKESB_SCHEMA||'', DOCS=__dirname+'/../docs/'+(SCHEMA?SCHEMA+'/':'');   // FAKESB_SCHEMA=test でテスト用の棚・docs/test/ のページ
pg.connect().then(()=>pg.query("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false)"))
  .then(()=>SCHEMA?pg.query('set search_path = '+ident(SCHEMA).replace(/"/g,'')+', public, extensions'):null).then(()=>{   // 本部ユーザーとして
  http.createServer((req,res)=>{
    if(req.method==='HEAD'){ let v=''; try{ v=fs.readFileSync(path.join(require('os').tmpdir(),'fakesb-ver'),'utf8'); }catch(e){}   // 新しい版のお知らせ用：ページの印
      res.setHeader('ETag','"v'+v+'"'); res.end(); return; }
    if(req.method==='GET'&&req.url.startsWith('/functions/v1/case-photos')){   // 画像そのもの（Edge Function の GET のまね）
      const u=new URL(req.url,'http://x'), g=k=>u.searchParams.get(k)||'';
      if(g('f')){   // 案件のファイル：「業者に見せる」が付いたものだけ
        if(g('f').startsWith('KF')){   // 顧客の共通ファイル：その案件の顧客の、業者に見せるものだけ
          q("select f.path,f.mime from vendors v join (select id,case_id,who from procs union all select 'M:'||m.case_id,m.case_id,v2.name from case_members m join vendors v2 on v2.id=m.vendor_id) p on p.who=v.name join cases c on c.id=p.case_id join client_files f on f.client_id=c.client_id and f.share where v.token=$1 and v.active and p.id=$2 and f.id=$3",[g('t'),g('p'),g('f')]).then(r=>{
            const f=r.rows.length&&path.join(STORE,'reports',r.rows[0].path);
            if(f&&fs.existsSync(f)){ res.setHeader('Content-Type',r.rows[0].mime||'application/octet-stream'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } }).catch(()=>{ res.statusCode=404; res.end(); });
          return; }
        q("select f.path,f.mime from vendors v join (select id,case_id,who from procs union all select 'M:'||m.case_id,m.case_id,v2.name from case_members m join vendors v2 on v2.id=m.vendor_id) p on p.who=v.name join case_files f on f.case_id=p.case_id and f.share where v.token=$1 and v.active and p.id=$2 and f.id=$3",[g('t'),g('p'),g('f')]).then(r=>{
          const f=r.rows.length&&path.join(STORE,'reports',r.rows[0].path);
          if(f&&fs.existsSync(f)){ res.setHeader('Content-Type',r.rows[0].mime||'application/octet-stream'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } }).catch(()=>{ res.statusCode=404; res.end(); });
        return; }
      q("select f.path from vendors v join (select id,case_id,who from procs union all select 'M:'||m.case_id,m.case_id,v2.name from case_members m join vendors v2 on v2.id=m.vendor_id) p on p.who=v.name join photos f on f.case_id=p.case_id where v.token=$1 and v.active and p.id=$2 and f.id=$3 and (f.who=v.name or not exists (select 1 from settings s, jsonb_array_elements(s.value) x where s.org=v.org and s.key='photo_cats' and x->>'n'=f.cat and (x->>'hide')::boolean))",[g('t'),g('p'),g('i')]).then(r=>{
        const f=r.rows.length&&path.join(STORE,'reports',r.rows[0].path);
        if(f&&fs.existsSync(f)){ res.setHeader('Content-Type','image/jpeg'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } }).catch(()=>{ res.statusCode=404; res.end(); });
      return; }
    if(req.method==='GET'&&req.url.startsWith('/vendor/')){   // 台帳と一緒に置く部品（pdf.js など）
      const f=path.join(__dirname,'..','docs',decodeURIComponent(req.url.split('?')[0])); if(f.indexOf('..')<0||true){ if(fs.existsSync(f)&&fs.statSync(f).isFile()){ res.setHeader('Content-Type',/\.js$/.test(f)?'text/javascript':'application/octet-stream'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } } return; }
    if(req.method==='GET'&&/^\/help\/[\w.-]+\.(png|webp|jpg)(\?|$)/.test(req.url)){ const f=path.join(__dirname,'..','docs',req.url.split('?')[0]);   // 設定の「操作方法」の図
      if(fs.existsSync(f)){ res.setHeader('Content-Type',/\.png$/.test(f)?'image/png':/\.webp$/.test(f)?'image/webp':'image/jpeg'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } return; }
    if(req.method==='GET'&&/^\/(sw\.js|manifest\.webmanifest|icon-\d+\.png|apple-touch-icon\.png)(\?|$)/.test(req.url)){ const f=path.join(__dirname,'..','docs',req.url.split('?')[0]);   // 業者ページの通知の部品
      res.setHeader('Content-Type',/\.js$/.test(f)?'text/javascript':/\.png$/.test(f)?'image/png':'application/manifest+json'); res.end(fs.readFileSync(f)); return; }
    if(req.method==='GET'&&req.url.startsWith('/storage/')){ const f=path.join(STORE,decodeURIComponent(req.url.slice(9).split('?')[0]));
      if(fs.existsSync(f)){ res.setHeader('Content-Type','image/jpeg'); res.end(fs.readFileSync(f)); } else { res.statusCode=404; res.end(); } return; }
    if(req.method==='GET'){ const file=/^\/(me|order)\.html/.test(req.url)?req.url.split('?')[0].slice(1):'index.html'; let h=fs.readFileSync(DOCS+file,'utf8').split('https://stcvyehefqnrxibanlxg.supabase.co').join('http://localhost:8787').replace(/<script src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/,'<script src="/fake.js"></script>');
      if(req.url==='/fake.js'){res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(__dirname+'/fakesb-client.js'));return;}
      res.setHeader('Content-Type','text/html;charset=utf-8'); res.end(h); return; }
    let b=''; req.on('data',c=>b+=c); req.on('end',async()=>{
    res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Headers','*');
    if(req.method==='OPTIONS'){res.end();return;}
    try{ const data=await handleAs(JSON.parse(b||'{}')); res.end(JSON.stringify({data})); }
    catch(e){ res.end(JSON.stringify({error:{message:String(e.message||e),code:e.code||''}})); }
  }); }).listen(8787,()=>console.log('fakesb on 8787'));
});
