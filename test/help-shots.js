// 設定の「操作方法」の図（画面の絵）を撮る。見本データ（help-mihon.sql。実在の会社・人・物件は使わない）で実際の台帳の画面を撮り、
// 押す所に枠と番号を付けて切り抜く。画面が変わったら：./reset.sh のあとに node help-shots.js（docs/help/ に書き出す）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');const fs=require('fs');const path=require('path');
const OUT=path.join(__dirname,'..','docs','help'), VT='tokhelp0000000000000001';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await c.query(fs.readFileSync(path.join(__dirname,'help-mihon.sql'),'utf8'));
  await q("update vendors set token=$1 where id='V1'",[VT]);
  fs.mkdirSync(OUT,{recursive:true}); fs.readdirSync(OUT).filter(f=>/\.png$/.test(f)).forEach(f=>fs.unlinkSync(path.join(OUT,f)));
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server','--lang=ja-JP'],env:Object.assign({},process.env,{LANG:'ja_JP.UTF-8',LANGUAGE:'ja'})});
  const errs=[]; const mk=async o=>{ const p=await b.newPage(Object.assign({deviceScaleFactor:2,locale:'ja-JP'},o)); p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>d.accept()); return p; };
  const p=await mk({viewport:{width:1440,height:900}}), v=await mk({viewport:{width:390,height:760}});
  const w=t=>p.waitForTimeout(t||450);
  const me=async m=>{ await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1300); if(m){ await v.click(`[data-m="${m}"]`); await v.waitForTimeout(900); } };
  /* 押す所に枠と番号を付ける。rings＝[[selector, 番号の文字（空なら枠だけ）]] */
  const mark=async(pg,rings)=>pg.evaluate(rs=>{
    document.querySelectorAll('.hpmk').forEach(x=>x.remove());
    rs.forEach(([sel,n])=>{ const e=sel.startsWith('TEXT:')?[...document.querySelectorAll('span,b,button,td')].reverse().find(x=>x.textContent.trim()===sel.slice(5)):document.querySelector(sel); if(!e){ console.log('枠が見つからない',sel); return; } const r=e.getBoundingClientRect();
      const d=document.createElement('div'); d.className='hpmk';
      d.style.cssText=`position:fixed;left:${r.left-5}px;top:${r.top-5}px;width:${r.width+10}px;height:${r.height+10}px;border:3px solid #E0A21B;border-radius:9px;z-index:99999;pointer-events:none;box-sizing:border-box`;
      if(n){ const s=document.createElement('b'); s.textContent=n; s.style.cssText='position:absolute;left:-14px;top:-14px;width:24px;height:24px;border-radius:50%;background:#E0A21B;color:#fff;font:700 13px/24px sans-serif;text-align:center'; d.appendChild(s); }
      document.body.appendChild(d); }); },rings);
  const box=async(pg,sel)=>pg.$$eval(sel,a=>{ const e=a[a.length-1]; const x=e.getBoundingClientRect(); return {x:x.left,y:x.top,width:x.width,height:x.height}; });
  /* 切り抜き：selector の箱（＋余白）か {x,y,width,height}。to を渡すと、その selector の下の端まで */
  const shot=async(name,clip,rings,o)=>{ o=o||{}; const pg=o.pg||p;
    await pg.evaluate(()=>{ const a=document.activeElement; if(a&&a.blur)a.blur(); document.querySelectorAll('#toast,.toast').forEach(t=>t.style.visibility='hidden'); });
    if(typeof clip==='string'&&!o.noScroll)await pg.$$eval(clip,a=>a.length&&a[a.length-1].scrollIntoView({block:'nearest'}));
    await mark(pg,rings||[]); await pg.waitForTimeout(150);
    let cl=clip; if(typeof clip==='string'){ const r=await box(pg,clip), d=o.pad==null?10:o.pad; cl={x:r.x-d,y:r.y-d,width:r.width+d*2,height:r.height+d*2};
      if(o.to){ const t=await box(pg,o.to); cl.height=t.y+t.height+d-cl.y; } }
    const vp=pg.viewportSize(); cl.x=Math.max(0,cl.x); cl.y=Math.max(0,cl.y); cl.width=Math.min(vp.width-cl.x,cl.width); cl.height=Math.min(vp.height-cl.y,cl.height);
    await pg.screenshot({path:path.join(OUT,name+'.png'),clip:cl}); await mark(pg,[]);
    await pg.evaluate(()=>document.querySelectorAll('#toast,.toast').forEach(t=>t.style.visibility=''));
    console.log('撮った',name); };
  const uni=async(sel,pad,pg)=>(pg||p).$$eval(sel,(a,d)=>{ let l=1e9,t=1e9,r=0,b=0; a.forEach(e=>{ const x=e.getBoundingClientRect(); if(!x.width)return; l=Math.min(l,x.left); t=Math.min(t,x.top); r=Math.max(r,x.right); b=Math.max(b,x.bottom); }); return {x:l-d,y:t-d,width:r-l+d*2,height:b-t+d*2}; },pad==null?14:pad);
  const MAIN=(y,h)=>({x:196,y,width:1244,height:h});
  const tabTo=async t=>{ await p.click(`.cptabs [data-cptab="${t}"]`); await w(500); await p.evaluate(()=>window.scrollTo(0,0)); };
  const open=async(id,t)=>{ await p.evaluate(([id,t])=>{ tab='case'; cpCase=id; cpTab=t||'概要'; render(); window.scrollTo(0,0); },[id,t]); await w(600); };
  const reload=async()=>{ await p.reload(); await w(1800); await p.evaluate(()=>{ try{ ME.name='山田'; }catch(e){} }); };

  await p.goto('http://localhost:8787/'); await w(2000); await p.evaluate(()=>{ try{ ME.name='山田'; }catch(e){} });

  // ---- 0 台帳の見方
  await shot('0-1-gamen',{x:0,y:0,width:1440,height:620},[['#tabs','1'],['#addCase','2'],['[data-cpage="C2004"]','3']]);
  await open('C2004','概要');
  await shot('0-2-anken',MAIN(0,470),[['.cphead .ns','1'],['.cptabs','2'],['.cptodo','3']]);
  await p.evaluate(()=>toast('見本：備考を保存した',()=>{})); await w(300);
  await p.evaluate(()=>{ const t=document.getElementById('toast'); t.dataset.keep=1; });
  { const r=await box(p,'#toast'); await mark(p,[['#toast button,#toast a','']]); await w(150);
    await p.screenshot({path:path.join(OUT,'0-3-modosu.png'),clip:{x:r.x-30,y:r.y-20,width:r.width+60,height:r.height+40}}); await mark(p,[]); console.log('撮った 0-3-modosu'); }
  await p.evaluate(()=>{ tab='ledger'; selCase=null; render(); window.scrollTo(0,0); }); await w(600);

  // ---- 1 案件を立てる
  await shot('1-1-tsuika',{x:0,y:0,width:1440,height:250},[['#addCase','1']]);
  await p.click('#addCase'); await w(600);
  await p.fill('#ncProp','みほんメゾン 103'); await p.selectOption('#ncClient','みほん管理'); await p.selectOption('#ncKind',{index:1});
  await p.click('[data-nctab="site"]'); await p.fill('#ncAddr','東京都見本区5-6-7'); await p.fill('#ncKey','キーボックス 玄関横 番号0000'); await p.selectOption('#ncRep','山田').catch(()=>{}); await w(300);
  await shot('1-2-mado','.ncdlg',[['[data-ncf="prop"]','1'],['[data-ncf="client"]','2'],['#ncKind','3'],['[data-ncf="addr"]','4'],['[data-ncf="key"]','5']],{pad:0,noScroll:true});
  await shot('1-4-tsukuru','.ncdlg .askbtn',[['#askYes','']],{pad:40});
  await p.click('#askYes'); await w(1500);
  const nid=await p.evaluate(()=>DB.cases.find(x=>x.prop==='みほんメゾン 103').id);
  await shot('1-5-ichiran',{x:200,y:240,width:720,height:330},[[`[data-cpage="${nid}"]`,'']]);
  await p.click(`[data-cpage="${nid}"]`); await w(800);
  await shot('1-6-anken',MAIN(0,560),[['.cptodo','']]);

  // ---- 2 見積
  const cid='C2001';
  await open(cid,'見積・発注');
  await shot('2-1-mitsumori',MAIN(130,100),[['[data-ested]','']]);
  await p.click('[data-ested]'); await w(600);
  const row='tr[data-l]';
  await p.fill(`${row} [data-lf="name"]`,'ルームクリーニング'); await p.keyboard.press('Tab'); await w(400);
  await p.selectOption(`${row} [data-lf="kind"]`,'清掃'); await w(400);
  await p.fill(`${row} [data-lf="sell"]`,'30000'); await p.keyboard.press('Tab'); await w(400);
  await p.fill(`${row} [data-lf="price"]`,'20000'); await p.keyboard.press('Tab'); await w(1800);
  await p.evaluate(()=>document.querySelectorAll('.tw,.lwrap,[class*=scroll]').forEach(x=>x.scrollLeft=0));
  await p.click('.cphead h2').catch(()=>{}); await w(300);
  await p.evaluate(()=>document.querySelectorAll('*').forEach(x=>{ if(x.scrollLeft)x.scrollLeft=0; }));
  await shot('2-2-meisai',MAIN(225,330),[[`${row} [data-lf="name"]`,'1'],[`${row} [data-lf="kind"]`,'2'],[`${row} [data-lf="sell"]`,'3'],[`${row} [data-lf="price"]`,'4']]);
  await p.fill('[data-est="estAmt"]','30000'); await p.keyboard.press('Tab'); await w(1800);
  await shot('2-3-teishutsu',MAIN(130,100),[['[data-est="estAmt"]','1'],['[data-estgo^="submit"]','2']]);
  await p.click('[data-estgo^="submit"]'); await w(800);

  // ---- 3 受注
  await shot('3-1-kakutei',MAIN(130,100),[['[data-estgo^="won"]','']]);
  await p.click('[data-estgo^="won"]'); await w(600);
  await shot('3-2-mado','.ask > div',[['#wonYes','']],{pad:0});
  await p.click('#wonYes'); await w(1500);
  await shot('3-3-kakutei-zumi',MAIN(0,240),[['.cphead .ns,.cphead .stsel',''],['.cpbody .kchip,.cpbody [class*=won],.cpbody .st',''],]);

  // ---- 4 工程・打診
  await tabTo('工程'); await w(300);
  await shot('4-1-kubun',await uni('.kk',16),[[`.kk[data-addkind="${cid}|清掃"]`,'']]);
  await p.click(`.kk[data-addkind="${cid}|清掃"]`); await w(800);
  const day=await p.evaluate(()=>{ const d=new Date(); d.setDate(d.getDate()+2); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; });
  const cell=`td.av[data-ask="見本クリーン|${day}"]`;
  if(!(await p.$(cell))){ await p.click('#pPrev'); await w(700); }   /* 予定表は完了予定の月で開く。月末に撮ると2日後が前の月になる */
  await p.$eval(cell,e=>e.scrollIntoView({block:'nearest',inline:'center'})); await w(300);
  await shot('4-2-yoteihyou',MAIN(270,260),[[cell,'']]);
  await p.click(cell); await w(300); await p.click(cell); await w(700);
  await shot('4-3-dashin','.ask > div',[['[data-askgo="ask"]','']],{pad:0});
  await p.click('[data-askgo="ask"]'); await w(1800);
  await me(); await shot('4-4-gyousha',{x:0,y:60,width:390,height:340},[['.askc .ok','']],{pg:v});
  await v.click('.askc .ok'); await v.waitForTimeout(1000);
  await reload(); await open(cid,'工程');
  await shot('4-5-uketa',Object.assign(await uni('.askline.ok',16),{width:820}),[['.askline.ok','']]);

  // ---- 5 発注
  await shot('5-1-tsukuru',Object.assign(await uni('.askline.ok',16),{width:820}),[['.askline.ok [data-ocopen]','']]);
  await p.click('.askline.ok [data-ocopen]'); await w(900);
  await shot('5-2-mado','.ask > div',[['#oqWho','1'],['#oqS','2']],{pad:0,noScroll:true});
  await p.click('#askYes'); await w(1600);
  await shot('5-3-shitagaki','.ask .ob',[['#oSent','']],{pad:0,noScroll:true});
  await p.click('#oSent'); await w(2200);
  await p.evaluate(()=>window.scrollTo(0,0)); await w(300);
  await shot('5-4-ichiran',MAIN(490,140),[['TEXT:送付済','']]);

  // 業者：承諾 → 完了報告（台帳の図のために進める）
  await v.goto('http://localhost:8787/order.html?t='+(await q("select token from orders where case_id=$1",[cid]))[0].token+'&v='+VT); await v.waitForTimeout(1300); await v.fill('#by','見本').catch(()=>{}); await v.click('#accept'); await v.waitForTimeout(1200);
  await me('cases'); await v.click('[data-rep]'); await v.waitForTimeout(400); await v.fill('#rNote','完了しました'); await v.click('#rSend'); await v.waitForTimeout(1800);

  // ---- 6 完了報告
  await reload(); await open(cid,'概要');
  await shot('6-1-tsugi',MAIN(0,420),[['.cptodo[data-cptab="完了報告・請求"]','']]);
  await p.click('.cptodo[data-cptab="完了報告・請求"]'); await w(700);
  await shot('6-2-shounin',MAIN(120,300),[['[data-rok]','1'],['[data-rng]','2']]);
  await p.click('[data-rok]'); await w(1800);

  // ---- 7 完工・請求
  await open(cid,'概要');
  await shot('7-1-kanryoubi',MAIN(0,420),[['.cptodo','']]);
  await p.click('.cptodo'); await w(700);
  await p.fill('#dkDone',await p.evaluate(()=>fmtD(new Date()))); await shot('7-2-kanryoubi-ran','#doneDlg .askbox',[['#dkDone','1'],['#dkBill','2'],['#dkGo','3']],{pad:0,noScroll:true});
  await p.click('#dkGo'); await w(1500);
  await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C2001'); iMonth=c.bill||THIS_M; tab='bill'; render(); window.scrollTo(0,0); }); await w(900);
  await shot('7-3-seikyu',MAIN(0,330),[['#iMonth','1'],['TEXT:請求書を作る','2']]);

  // ---- 8 ステータス
  await p.evaluate(()=>{ tab='ledger'; selCase=null; render(); window.scrollTo(0,0); }); await w(800);
  await shot('8-1-ichiran',{x:200,y:240,width:780,height:330},[['tr[data-c="C2004"] .ns','']]);
  await open('C2004','概要');
  await shot('8-2-rireki',{x:196,y:0,width:900,height:120},[['.cphead .ns',''],['[data-sthist]','']]);

  console.log(errs.length?'ページのエラー '+JSON.stringify(errs):'ページのエラーなし');
  await c.end(); await b.close(); srv.kill();
})();
