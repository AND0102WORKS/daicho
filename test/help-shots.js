// 設定の「操作方法」の図（画面の絵）を撮る。見本データ（help-mihon.sql。実在の会社・人・物件は使わない）で、実際の台帳の画面を撮り、
// 押す所に丸（枠）を付けて切り抜く。画面が変わったら：./reset.sh のあとに node help-shots.js（docs/help/ に書き出す）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');const fs=require('fs');const path=require('path');
const OUT=path.join(__dirname,'..','docs','help');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  await c.query(fs.readFileSync(path.join(__dirname,'help-mihon.sql'),'utf8'));
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const p=await b.newPage({viewport:{width:1280,height:800},deviceScaleFactor:2,locale:'ja-JP'});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>d.accept());
  const w=(t)=>p.waitForTimeout(t||450);
  /* 押す所に枠と番号を付ける。rings＝[[selector, 番号の文字（省略可）]] */
  const mark=async rings=>p.evaluate(rs=>{
    document.querySelectorAll('.hpmk').forEach(x=>x.remove());
    rs.forEach(([sel,n])=>{ const e=document.querySelector(sel); if(!e)return; const r=e.getBoundingClientRect();
      const d=document.createElement('div'); d.className='hpmk';
      d.style.cssText=`position:fixed;left:${r.left-5}px;top:${r.top-5}px;width:${r.width+10}px;height:${r.height+10}px;border:3px solid #E0A21B;border-radius:9px;z-index:99999;pointer-events:none;box-sizing:border-box`;
      if(n){ const s=document.createElement('b'); s.textContent=n; s.style.cssText='position:absolute;left:-14px;top:-14px;width:24px;height:24px;border-radius:50%;background:#E0A21B;color:#fff;font:700 13px/24px sans-serif;text-align:center'; d.appendChild(s); }
      document.body.appendChild(d); }); },rings);
  /* 切り抜き：selector の箱（＋余白）か、{x,y,width,height} */
  const shot=async(name,clip,rings,pad)=>{ await p.evaluate(()=>document.activeElement&&document.activeElement.blur&&document.activeElement.blur());
    if(typeof clip==='string')await p.$eval(clip,e=>e.scrollIntoView({block:'nearest'})); await mark(rings||[]); await w(150);
    let cl=clip; if(typeof clip==='string'){ const r=await p.$eval(clip,e=>{const x=e.getBoundingClientRect();return {x:x.left,y:x.top,width:x.width,height:x.height};}); const d=pad==null?12:pad;
      const vp=p.viewportSize(); cl={x:Math.max(0,r.x-d),y:Math.max(0,r.y-d)}; cl.width=Math.min(vp.width-cl.x,r.width+d*2); cl.height=Math.min(vp.height-cl.y,r.height+d*2); }
    await p.screenshot({path:path.join(OUT,name+'.png'),clip:cl}); await mark([]); console.log('撮った',name); };

  await p.goto('http://localhost:8787/'); await w(2200);
  // 1 案件を立てる
  await shot('1-1-tsuika',{x:0,y:0,width:1280,height:250},[['#addCase','1']]);
  await p.click('#addCase'); await w(600);
  await p.fill('#ncProp','みほんメゾン 103'); await p.selectOption('#ncClient','みほん管理'); await p.selectOption('#ncKind',{index:1});
  await p.fill('#ncAddr','東京都見本区5-6-7'); await p.fill('#ncKey','キーボックス 玄関横 番号0000'); await p.selectOption('#ncRep','山田').catch(()=>{}); await w(300);
  { const r=await p.evaluate(()=>{ const d=document.querySelector('.ncdlg').getBoundingClientRect(), k=document.querySelector('#ncKind').getBoundingClientRect(); return {x:d.left,y:d.top,width:d.width,height:k.bottom-d.top+16}; });
    await shot('1-2-mado',r,[['[data-ncf="prop"]','1'],['[data-ncf="client"]','2'],['#ncKind','3'],['[data-ncf="addr"]','4'],['[data-ncf="key"]','5']]); }
  await shot('1-4-tsukuru','.ncdlg .askbtn',[['#askYes','']],40);
  await p.click('#askYes'); await w(1500);
  const cid=await p.evaluate(()=>DB.cases.find(x=>x.prop==='みほんメゾン 103').id);
  await shot('1-5-ichiran',{x:200,y:240,width:640,height:330},[[`[data-cpage="${cid}"]`,'']]);
  await p.click(`[data-cpage="${cid}"]`); await w(800);
  await shot('1-6-anken',{x:200,y:0,width:1080,height:560},[['.cptodo','']]);
  console.log(errs.length?'ページのエラー '+JSON.stringify(errs):'ページのエラーなし');
  await c.end(); await b.close(); srv.kill();
})();
