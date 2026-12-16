// 発注書を読み取る：真ん中の窓（ドロップでも入る）・読む列を選ぶ・依頼元ごとに覚える（./reset.sh のあとに node yomikata.js。先に node mkirai.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:+(process.env.DSF||1)});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1800);
  const shot=async n=>{ if(process.env.SHOT)await p.screenshot({path:process.env.SHOT+'-'+n+'.png'}); };
  const prices=()=>p.$$eval('.dlg.ested tbody tr input[data-pf="price"]',a=>a.map(x=>+x.value));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  await p.evaluate(()=>{ tab='order'; oFilter='すべて'; oCase='C1302'; render(); }); await w();
  ok('「発注書を読み取る」はボタン（押すまでファイルの選択は出ない）', !!(await p.$('#pdfOpen'))&&!(await p.$('#pdfFile')));
  await p.click('[data-more="mImp"]'); await p.click('#pdfOpen'); await w();
  const aw=await T('#pdfAskW');
  ok('真ん中に窓：落とす場所・ファイルを選ぶ・依頼元の読み方（まだ決めていない）', aw.includes('ここにファイルを落とす')&&aw.includes('ファイルを選ぶ')&&aw.includes('日本財託 の読み方')&&aw.includes('まだ決めていない'), aw);
  await shot(1);
  // ドロップで入れる
  const B=require('fs').readFileSync(__dirname+'/samples/multi-sample.xlsx').toString('base64');
  await p.evaluate(B=>{ const dt=new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(B),c=>c.charCodeAt(0))],'multi-sample.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    document.querySelector('#paDrop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})); },B);
  await p.waitForSelector('.dlg.ested',{timeout:20000}); await w();
  ok('落としたファイルを読む。窓は閉じる', !(await p.$('#pdfAskW')));
  const pc=await T('.pcol');
  ok('単価・金額らしい列がいくつもあるので「読む列」が開いている', pc.includes('単価・金額らしい列が')&&!!(await p.$('.pcol.open select[data-pc]')), pc.slice(0,120));
  ok('最初は見出しの左の単価（オーナー単価）で読む', JSON.stringify(await prices())===JSON.stringify([1300,38000,6000,18000]), await prices());
  const H=await p.$$eval('.pcw2 tr.hd td',a=>a.map(x=>x.textContent));
  const ix=t=>H.indexOf(t);
  await p.selectOption(`select[data-pc="${ix('オーナー単価')}"]`,'skip'); await w();
  await p.selectOption(`select[data-pc="${ix('オーナー金額')}"]`,'skip'); await w();
  await p.selectOption(`select[data-pc="${ix('管理会社 販売単価')}"]`,'price'); await w();
  await p.selectOption(`select[data-pc="${ix('販売金額')}"]`,'amt'); await w();
  ok('列を選ぶと読み直す：管理会社の販売単価', JSON.stringify(await prices())===JSON.stringify([1100,32000,5000,15000]), await prices());
  ok('合計も書類の金額で確かめる', (await T('.pdftot')).includes('78,400'));
  await p.evaluate(()=>{ const x=document.querySelector('.pcw2'); x.scrollLeft=x.scrollWidth; });
  await p.fill('#pcNote','単価は「管理会社 販売単価」の列。オーナー・入居者の列は読まない'); await p.dispatchEvent('#pcNote','change');
  await shot(2);
  await p.click('.dlg.ested #askYes'); await saved();
  const rr=(await one("select read_rule from clients where name='日本財託'")).read_rule;
  ok('依頼元（顧客）に読み方と指示メモを覚える', rr&&rr.cols['管理会社 販売単価']==='price'&&rr.cols['オーナー単価']==='skip'&&rr.note.includes('管理会社'), rr);
  ok('明細に入る（販売の単価）', (await one("select count(*)::int n from lines where case_id='C1302' and sell=1100")).n===1);
  // 2回目：覚えた読み方で読む
  await p.click('[data-more="mImp"]'); await p.click('#pdfOpen'); await w();
  const aw2=await T('#pdfAskW');
  ok('窓に、覚えた読み方と指示メモが出る', aw2.includes('単価＝「管理会社 販売単価」')&&aw2.includes('指示：単価は'), aw2);
  await shot(3);
  await p.setInputFiles('#pdfFile',__dirname+'/samples/multi-sample.xlsx'); await p.waitForSelector('.dlg.ested',{timeout:20000}); await w();
  ok('2回目は前に決めた読み方で読む（読む列はたたんで、指示メモを出す）', JSON.stringify(await prices())===JSON.stringify([1100,32000,5000,15000])&&(await T('.pcol')).includes('前に決めたもの')&&(await T('.pcol')).includes('指示：')&&!(await p.$('.pcol.open')), await T('.pcol'));
  await shot(4);
  await p.click('.dlg.ested #askNo'); await w();
  // 前に決めた読み方が、販売の単価・金額の列を全部「読まない」にしている：知らせて、見出しどおりに読む候補を出す（押すまで変えない）
  await p.evaluate(()=>{ clientRec('日本財託').readRule={cols:{'No':'skip','部位':'spec','工事内容':'name','数量':'qty','単位':'skip','オーナー単価':'skip','オーナー金額':'skip','入居者単価':'skip','借主負担額':'skip','管理会社 販売単価':'skip','販売金額':'skip','備考':'memo'},note:''}; });
  await p.click('[data-more="mImp"]'); await p.click('#pdfOpen'); await w(); await p.setInputFiles('#pdfFile',__dirname+'/samples/multi-sample.xlsx'); await p.waitForSelector('.dlg.ested',{timeout:20000}); await w();
  const pc3=await T('.pcol');
  ok('販売の単価を読まない読み方：知らせて「読む列」を開く', pc3.includes('販売の単価を読んでいない')&&!!(await p.$('.pcol.open #pcFix')), pc3.slice(0,160));
  ok('押すまでは変えない（販売は0円）・手がかりにも出す', JSON.stringify(await prices())==='[0,0,0,0]'&&(await T('.pdfwhy')).includes('販売の単価の列を読んでいない'));
  await shot(5);
  await p.click('#pcFix'); await w();
  ok('「見出しどおりに読む」で単価・金額・単位を読む', JSON.stringify(await prices())===JSON.stringify([1300,38000,6000,18000])&&!(await p.$('#pcFix'))&&(await T('.pdftot')).includes('書類の合計と合っている'), await prices());
  await p.click('.dlg.ested #askNo'); await w();
  // ほかの書類（見出しが違う）には当てない
  await p.click('[data-more="mImp"]'); await p.click('#pdfOpen'); await w(); await p.setInputFiles('#pdfFile',__dirname+'/samples/po-sample.xlsx'); await p.waitForSelector('.dlg.ested',{timeout:20000}); await w();
  ok('見出しの違う書類には当てない（いつもどおり読む）', !(await T('.dlg.ested')).includes('前に決めたもの'));
  ok('画面のエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  const ng=res.filter(x=>!x).length; console.log(ng?`NG ${ng}`:'ALL OK'); process.exit(ng?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
