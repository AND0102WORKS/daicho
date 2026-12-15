// 案件ページの写真のタブ：パソコンから何十枚も入れる（縮めて 4枚ずつ並行で送る・全部入る・送っている間の案内）（./reset.sh のあとに node shashin.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.click('[data-cpage="C1302"]'); await p.waitForTimeout(400);
  await p.click('.cptabs button:has-text("写真")'); await p.waitForTimeout(600);
  const N=24;
  // 大きな写真（4032×3024）を N 枚作って入れる。同時に何本送っているかも数える
  const info=await p.evaluate(async N=>{
    const cv=document.createElement('canvas'); cv.width=4032; cv.height=3024; const x=cv.getContext('2d'); const fs=[];
    for(let i=0;i<N;i++){ x.fillStyle=`hsl(${i*15},60%,50%)`; x.fillRect(0,0,4032,3024); x.fillStyle='#fff'; x.fillRect(i*100,i*80,800,600);
      fs.push(new File([await new Promise(r=>cv.toBlob(r,'image/jpeg',0.9))],`p${i}.jpg`,{type:'image/jpeg'})); }
    let peak=0; const up=sb.storage.from('reports'), orig=up.upload.bind(up), stor=sb.storage.from;
    sb.storage.from=()=>({upload:async(...a)=>{ window.__run=(window.__run||0)+1; peak=Math.max(peak,window.__run); await new Promise(r=>setTimeout(r,150)); try{ return await orig(...a); }finally{ window.__run--; } }});
    window.__peak=()=>peak; window.__restore=()=>{ sb.storage.from=stor; };
    cpAddFiles(fs,'現地調査',''); return {sz:Math.round(fs[0].size/1024)};
  },N);
  await p.waitForTimeout(300);
  const msg=await p.evaluate(()=>cpUpMsg());
  ok('送っている間は「送信 n/24枚」と、画面を前に出しておく案内が出る', /送信 \d+\/24枚/.test(msg)&&msg.includes('前に出して'), msg);
  for(let i=0;i<80&&(await q("select count(*)::int n from photos where path like 'staff/C1302/%'"))[0].n<N;i++) await p.waitForTimeout(250);
  await p.waitForTimeout(800);
  const n=(await q("select count(*)::int n from photos where path like 'staff/C1302/%'"))[0].n;
  ok(`大きな写真 ${N}枚が全部入る（区分＝現地調査）`, n===N, n);
  const peak=await p.evaluate(()=>window.__peak());
  ok('同時に送るのは 4枚まで（4枚並んで送っている）', peak===4, peak);
  const fsz=require('fs'), path=require('path'), dir=path.join(require('os').tmpdir(),'fakesb-storage','reports','staff','C1302');
  const sizes=fsz.existsSync(dir)?fsz.readdirSync(dir).map(f=>fsz.statSync(path.join(dir,f)).size):[];
  ok(`送る前に縮めている（元は ${info.sz}KB、送ったのは一番大きくても 400KB 未満）`, sizes.length>=N&&Math.max(...sizes)<400*1024, Math.round(Math.max(...sizes,0)/1024)+'KB');
  ok('送り終わると案内が消える', (await p.evaluate(()=>cpUpMsg()))==='');
  ok('ページのエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(x=>x)?'ALL OK':'SOME NG'); process.exit(res.every(x=>x)?0:1);
})();
