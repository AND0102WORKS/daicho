// 読み取りの窓の左の書類から、文字を選んでコピーし、右の欄に貼れる（./reset.sh のあとに node copy.js。先に node mkirai.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');
(async()=>{
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const ctx=await b.newContext({viewport:{width:1440,height:900},deviceScaleFactor:+(process.env.DSF||1),permissions:['clipboard-read','clipboard-write']}); const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(400), shot=async n=>{ if(process.env.SHOT)await p.screenshot({path:process.env.SHOT+'-'+n+'.png'}); };
  /* 重ねた文字のうち、text を含むものを、左から右へなぞって選ぶ */
  const drag=async(page,text)=>{ const sp=await p.$(`${page} .bktl span >> text=${text}`); await sp.scrollIntoViewIfNeeded(); const bx=await sp.boundingBox();
    await p.mouse.move(bx.x+1,bx.y+bx.height/2); await p.mouse.down(); await p.mouse.move(bx.x+bx.width-1,bx.y+bx.height/2,{steps:6}); await p.mouse.up(); return p.evaluate(()=>String(getSelection()));  };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  // ① 新しい案件：文字を持つ PDF
  await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/irai-sample.pdf'); await p.waitForSelector('.nccand',{timeout:20000}); await p.waitForTimeout(800);
  const n1=await p.$$eval('#ncPage .bktl span',a=>a.length);
  ok('文字を持つ PDF：絵の上に文字が重なる', n1>=8, n1);
  ok('文字のある PDF には「読み取った文字」の注意を出さない', !(await p.$('#ncPage .bkocr')));
  const pos=await p.$eval('#ncPage .bktl span >> text=/見本町/',s=>{ const a=s.getBoundingClientRect(), c=s.closest('.bkpg').getBoundingClientRect(); return {x:(a.left-c.left)/c.width,y:(a.top-c.top)/c.width,w:a.width/c.width}; });
  const sel=await drag('#ncPage','見本町');
  ok('なぞって選べる（住所）', /見本町/.test(sel), sel);
  await p.keyboard.press('Control+c'); await p.click('[data-nctab="site"]'); await p.click('#ncAddr'); await p.keyboard.press('Control+v'); await w();
  ok('コピーして右の欄に貼れる', /見本町/.test(await p.inputValue('#ncAddr')), await p.inputValue('#ncAddr'));
  await shot(1);
  await p.click('[data-ncz="1"]'); await p.click('[data-ncz="1"]'); await w();
  const pos2=await p.$eval('#ncPage .bktl span >> text=/見本町/',s=>{ const a=s.getBoundingClientRect(), c=s.closest('.bkpg').getBoundingClientRect(); return {x:(a.left-c.left)/c.width,y:(a.top-c.top)/c.width,w:a.width/c.width}; });
  ok('拡大しても文字の位置がずれない', Math.abs(pos.x-pos2.x)<0.005&&Math.abs(pos.y-pos2.y)<0.005&&Math.abs(pos.w-pos2.w)<0.01, [pos,pos2]);
  ok('拡大しても選べる', /見本町/.test(await drag('#ncPage','見本町')));
  await p.click('#askNo'); await w();
  // ② 文字を持たない PDF（絵の PDF）：読み取った文字を重ねる
  await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/web-sample.pdf'); await p.waitForSelector('.nccand',{timeout:120000}); await p.waitForTimeout(800);
  const n2=await p.$$eval('#ncPage .bktl span',a=>a.length);
  ok('絵の PDF：読み取った文字を重ねる', n2>=8, n2);
  ok('絵の PDF：読み間違いもそのまま、と知らせる', /読み取った文字を重ねて/.test(await p.textContent('#ncPage')));
  const t2=await p.$$eval('#ncPage .bktl span',a=>a.map(s=>s.textContent).join(' '));
  const pick=(t2.match(/\S{3,}/)||[''])[0]; const s2=await drag('#ncPage',pick);
  ok('絵の PDF でも選べる', s2.includes(pick.slice(1,-1)), [pick,s2]);
  await shot(2);
  await p.click('#askNo'); await w();
  // ③ 案件ページの「書類から読み取る」も同じ
  await p.click('[data-cpage="C1302"]'); await w(); await p.click('.cptabs [data-cptab="案件情報"]'); await w();
  const btn=await p.$('#cpRead');
  if(btn){ await btn.click(); await w();
    await p.setInputFiles('#crFile',__dirname+'/samples/irai-sample.pdf'); await p.waitForSelector('.crtab',{timeout:20000}); await p.waitForTimeout(800);
    ok('案件ページの窓でも文字が重なる', (await p.$$eval('#crPage .bktl span',a=>a.length))>=8);
    ok('案件ページの窓でも選べる', /見本町/.test(await drag('#crPage','見本町')));
    await shot(3);
  } else ok('案件ページの「書類から読み取る」が見つかる', false);
  ok('画面のエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); const ng=res.filter(x=>!x).length; console.log(ng?`NG ${ng}`:'全部 OK'); process.exit(ng?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
