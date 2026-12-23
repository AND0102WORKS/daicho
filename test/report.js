// 完了報告と請求：業者ページで報告（写真・追加金額）→ 台帳で承認 → 業者ページで請求書を発行 → 台帳で支払済
// 会社の支払明細書：台帳で作る → 業者ページで確認。  使い方：./reset.sh && node report.js
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66', VT2='5c1d9e0a7b3f2e6d4a8c1b90';
const ok=(name,cond,extra)=>{ console.log((cond?'OK  ':'NG  ')+name+(extra!==undefined?'  '+JSON.stringify(extra):'')); if(!cond)process.exitCode=1; };
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  // 長沼（専属）：今日の清掃 20,000円。FORCE-ONE（外注・月末締め）：今日の内装 50,000円、承認済みの報告あり（支払明細書用）
  await q("update vendors set token=$1, active=true, close_day=31, taxable=true where id='V1'",[VT]);
  await q("update vendors set token=$1, active=true, close_day=31, taxable=false where id='V2'",[VT2]);
  await q("update procs set start_date=current_date, end_date=null, amt=20000, prog='' where id='P1'");
  await q("insert into procs(id,case_id,kind,who,start_date,amt) values ('P9','C1302','内装','FORCE-ONE',current_date,50000) on conflict (id) do nothing");
  await q("insert into reports(proc_id,case_id,who,done_date,base,st) values ('P9','C1302','FORCE-ONE',current_date,50000,'承認') on conflict (proc_id) do nothing");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore'}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const errs=[]; const page=async(o)=>{ const p=await b.newPage(o||{viewport:{width:390,height:800},deviceScaleFactor:2}); p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>{ if(d.type()==='alert')console.log('ALERT',d.message()); d.accept('写真が足りない'); }); return p; };

  // 1) 業者ページ：写真（清掃・施工前1枚／施工後2枚）→ 完了報告（追加 3,000円）
  const v=await page(); await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  await v.click('[data-m="sched"]'); await v.waitForTimeout(300);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const img=n=>({name:n+'.png',mimeType:'image/png',buffer:png});
  await v.click('.job [data-photo]'); await v.waitForTimeout(800);
  ok('写真の区分は工程（清掃）から自動で選ばれる',await v.$eval('[data-pcat].on',x=>x.dataset.pcat)==='清掃');
  ok('写真の画面：最初は、この工程に合う区分（清掃）だけ。ほかは「ほかの区分」にたたんである',(await v.$$eval('[data-pcat]',a=>a.map(x=>x.dataset.pcat).join(',')))==='清掃'&&(await v.textContent('[data-pmore]')).includes('ほかの区分（8）'));
  ok('写真を選ぶ所は、大きなボタン1つ（「＋ 写真を選ぶ」）',(await v.textContent('label.pick .pickb')).includes('写真を選ぶ')&&(await v.$eval('#pFiles',x=>x.getBoundingClientRect().width))<=2);
  await v.click('[data-pmore]'); await v.waitForTimeout(200);
  await v.click('[data-pcat="是正"]'); await v.waitForTimeout(200);
  ok('是正は「是正前・是正後」',(await v.$eval('[data-pph="前"]',x=>x.textContent))==='是正前'&&(await v.$eval('[data-pph="後"]',x=>x.textContent))==='是正後');
  ok('選んだ区分（是正）は、たたんでも出たまま',(await v.$$eval('[data-pcat]',a=>a.map(x=>x.dataset.pcat).join(',')))==='清掃,是正');
  await v.click('[data-pmore]'); await v.waitForTimeout(200);
  ok('「ほかの区分」を開くと、水道設備・電気設備・是正なども選べる',(await v.$$eval('[data-pcat]',a=>a.map(x=>x.dataset.pcat).join(','))).includes('水道設備,電気設備,その他,完了検査,是正'));
  await v.click('[data-pcat="清掃"]'); await v.waitForTimeout(200);
  await v.click('[data-pph="前"]'); await v.setInputFiles('#pFiles',[img('b1')]); await v.waitForTimeout(1500);
  await v.click('[data-pph="後"]'); await v.setInputFiles('#pFiles',[img('a1'),img('a2')]); await v.waitForTimeout(2000);
  const ph=await q("select cat,phase from photos where proc_id='P1' order by phase");
  ok('写真が写真台帳に入った（清掃・前1／後2）',ph.length===3&&ph.filter(x=>x.phase==='後').length===2&&ph.every(x=>x.cat==='清掃'),ph);
  ok('業者ページに自分の写真が出る',(await v.$$('#pMine .thumbs img')).length===3);
  await v.waitForTimeout(500);
  const imgs=await v.$$eval('#pMine .thumbs img',xs=>xs.map(x=>({src:x.getAttribute('src'),w:x.naturalWidth})));
  ok('自分の写真も会社の窓口を通して見る（保存領域を直接は見ない）・画像が出る',imgs.length===3&&imgs.every(x=>x.src.includes('/functions/v1/case-photos?')&&!x.src.includes('/storage/')&&x.w>0),imgs);
  const fsx=require('fs'), pth=require('path'), STO=pth.join(require('os').tmpdir(),'fakesb-storage','reports');
  const delPath=(await q("select path from photos where id=$1",[await v.getAttribute('#pMine [data-delph]','data-delph')]))[0].path;
  await v.screenshot({path:'photo-sheet.png'});
  await v.click('#pMine [data-delph]'); await v.waitForTimeout(1200);
  ok('自分の写真を外せる',(await q("select count(*)::int n from photos where proc_id='P1'"))[0].n===2);
  ok('外した写真は本体も消える',!fsx.existsSync(pth.join(STO,delPath)),delPath);
  await v.click('#pClose'); await v.waitForTimeout(300);
  await v.click('.job [data-rep]'); await v.waitForTimeout(1500);
  ok('完了報告の画面に、入れた写真の枚数と小さい写真が出る',(await v.textContent('#rPhotoNote')).includes('入れた写真　2枚')&&(await v.$$('#rPhotoNote .thumbs img')).length===2, await v.textContent('#rPhotoNote'));
  await v.fill('#rNote','清掃完了。ベランダも清掃済み');
  await v.click('#rPhotoNote [data-photo]'); await v.waitForTimeout(800);
  ok('完了報告から写真の画面を開ける',!(await v.$eval('#pm',x=>x.hidden))&&(await v.$eval('#rm',x=>x.hidden)));
  await v.click('#pClose'); await v.waitForTimeout(1200);
  ok('写真の画面を閉じると完了報告に戻り、書きかけのコメントが残っている',!(await v.$eval('#rm',x=>x.hidden))&&(await v.inputValue('#rNote'))==='清掃完了。ベランダも清掃済み');
  await v.fill('#rExtra','3000'); await v.fill('#rExtraNote','換気扇の追加清掃');
  await v.screenshot({path:'report-form.png'});
  await v.click('#rSend'); await v.waitForTimeout(2000);
  let r=(await q("select * from reports where proc_id='P1'"))[0];
  ok('報告が保存された',r&&r.st==='報告済'&&r.extra===3000&&r.base===20000,r&&{st:r.st,extra:r.extra});
  ok('工程が完了になった',(await q("select prog from procs where id='P1'"))[0].prog==='完了');
  ok('業者ページに「確認待ち」',(await v.textContent('.job .rst')).includes('確認待ち'));

  // 2) 台帳で写真を見て承認
  const L=await page({viewport:{width:1280,height:900}}); await L.goto('http://localhost:8787/'); await L.waitForTimeout(1500);
  await L.evaluate(()=>{tab='pay';render();}); await L.waitForTimeout(400);
  ok('台帳の支払に確認待ちが出る',(await L.$$('[data-rok]')).length===1);
  await L.click('[data-rphotos]'); await L.waitForTimeout(800);
  const imgOk=await L.$eval('.ask img',im=>im.complete&&im.naturalWidth>0).catch(()=>false);
  ok('写真が台帳で見られる',imgOk);
  ok('報告の写真は写真台帳のその工程の分',(await L.$$('.ask img')).length===2);
  await L.click('.ask #askNo');
  // 案件の写真台帳：右の入力欄の「写真」→ 区分ごとに見る
  await L.evaluate(()=>{tab='ledger';selCase='C1302';render();}); await L.waitForTimeout(1500);
  ok('案件に写真の区分と枚数が出る',(await L.textContent('#dw')).includes('清掃 2枚'));
  await L.click('[data-phcat]'); await L.waitForTimeout(1000);
  ok('写真台帳が開き、施工後でまとまる',(await L.textContent('#phg')).includes('施工後（2枚）')&&(await L.$$('#phg img')).length===2);
  ok('まとめてダウンロードのボタン',(await L.$$('#phg [data-phzip]')).length>=2);
  await L.screenshot({path:'photo-ledger.png'});
  await L.click('#phClose');
  await L.evaluate(()=>{tab='pay';render();}); await L.waitForTimeout(400);
  await L.click('[data-rok]'); await L.waitForTimeout(1500);
  r=(await q("select * from reports where proc_id='P1'"))[0];
  ok('承認された',r.st==='承認'&&!!r.approved_at);
  ok('追加金額が工程の発注金額に足された',(await q("select amt from procs where id='P1'"))[0].amt===23000);

  // 3) 業者ページで請求書を発行
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  await v.click('[data-m="bill"]'); await v.waitForTimeout(1000);
  ok('請求に承認済みが出る',(await v.textContent('#blist')).includes('この期間の承認済み 1件')&&(await v.textContent('#bctaGo')).includes('1件で請求書を作る'));
  await v.click('#bctaGo'); await v.waitForTimeout(400); await v.click('#preGo'); await v.waitForTimeout(1500);
  const inv=(await q("select * from invoices where who='長沼俊介'"))[0];
  ok('請求書ができた（23,000＋消費税2,300）',inv&&inv.kind==='請求書'&&inv.subtotal===23000&&inv.tax===2300&&inv.total===25300,inv&&{sub:inv.subtotal,tax:inv.tax,total:inv.total});
  ok('請求書の書面が開く',(await v.textContent('#docBody')).includes('25,300'));
  await v.screenshot({path:'invoice.png'});
  ok('同じ報告で二重に請求できない',(await q("select count(*)::int n from reports where proc_id='P1' and invoice_id=''"))[0].n===0);

  // 4) 台帳：請求書が届き、支払済にできる。FORCE-ONE（免税）に支払明細書を作る
  await L.goto('http://localhost:8787/'); await L.waitForTimeout(1500);
  await L.evaluate(()=>{tab='pay';payMon=THIS_M;render();}); await L.waitForTimeout(400);
  ok('台帳に請求書が出る',(await L.$$('[data-invpaid]')).length===1);
  await L.click('[data-invpaid]'); await L.waitForTimeout(300); await L.click('#ipYes'); await L.waitForTimeout(1200);
  ok('支払済になった',(await q("select st from invoices where who='長沼俊介'"))[0].st==='支払済');
  await L.click('[data-mkstmt="FORCE-ONE"]'); await L.waitForTimeout(1500);
  const st=(await q("select * from invoices where who='FORCE-ONE'"))[0];
  ok('支払明細書ができた（免税：消費税なし）',st&&st.kind==='支払明細書'&&st.total===50000&&st.tax===0,st&&{total:st.total,tax:st.tax});
  await L.screenshot({path:'pay-tab.png'});

  // 5) FORCE-ONE の業者ページで支払明細書を確認
  const f=await page(); await f.goto('http://localhost:8787/me.html?t='+VT2); await f.waitForTimeout(1500);
  await f.click('[data-m="bill"]'); await f.waitForTimeout(1000);
  await f.click('[data-doc]'); await f.waitForTimeout(500);
  ok('支払明細書に確認のボタン',await f.$eval('#docOk',x=>!x.hidden));
  await f.click('#docOk'); await f.waitForTimeout(1200);
  ok('業者が確認済みにした',(await q("select st from invoices where who='FORCE-ONE'"))[0].st==='確認済');

  // 社員（現地調査）：工程を「現地調査」で入れると、写真の区分も現地調査になる
  await q("insert into procs(id,case_id,kind,who,start_date) values ('P8','C1302','現地調査','FORCE-ONE',current_date) on conflict (id) do nothing");
  await f.goto('http://localhost:8787/me.html?t='+VT2); await f.waitForTimeout(1500);
  await f.click('[data-m="sched"]'); await f.waitForTimeout(800);
  await f.click('.job[data-id="P8"] [data-photo]'); await f.waitForTimeout(800);
  ok('現地調査の工程なら区分は現地調査',await f.$eval('[data-pcat].on',x=>x.dataset.pcat)==='現地調査');
  await f.click('#pClose'); await f.waitForTimeout(300);
  await q("insert into procs(id,case_id,kind,who,start_date) values ('P7','C1302','水道設備','FORCE-ONE',current_date) on conflict (id) do nothing");
  await f.goto('http://localhost:8787/me.html?t='+VT2); await f.waitForTimeout(1500);
  await f.click('[data-m="sched"]'); await f.waitForTimeout(800);
  await f.click('.job[data-id="P7"] [data-photo]'); await f.waitForTimeout(800);
  ok('水道設備の工程なら区分は水道設備（施工前後あり）',await f.$eval('[data-pcat].on',x=>x.dataset.pcat)==='水道設備'&&await f.$eval('#pPhase',x=>!x.hidden));
  // 6) 台帳の案件ページ：物件名から開く → 工程と進み具合・発注・写真・請求。パソコンから写真を入れる。見積書。写真を外す
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price) values ('LX1','C1302',1,'クロス貼替','洋室',10,'㎡',1200,900) on conflict (id) do nothing");
  await L.goto('http://localhost:8787/'); await L.waitForTimeout(1500);
  await L.evaluate(()=>{tab='ledger';render();}); await L.waitForTimeout(300);
  await L.click('a.cplink[data-cpage="C1302"]'); await L.waitForTimeout(1500);
  const go=async t=>{ await L.click(`.cptabs [data-cptab="${t}"]`); await L.waitForTimeout(500); return L.textContent('#main'); };
  const cp=(await L.textContent('#main'))+(await go('完了報告・請求'));
  ok('案件ページが開く（概要の次にやること・工程と進み具合・請求支払）',['次にやること','工程と進み具合','請求・支払'].every(x=>cp.includes(x)));
  ok('案件ページに業者ごとの完了報告の状態',cp.includes('承認済み'));
  ok('写真タブ：区分ごとに入れる所がある',(await go('写真')).includes('写真を入れる')&&!!(await L.$('.phin[data-k="現地調査"]')));
  await L.setInputFiles('.phin[data-k="現地調査"]',[img('s1'),img('s2')]); await L.waitForTimeout(2500);
  const sp=await q("select cat,who,path from photos where path like 'staff/%'");
  ok('パソコンから写真を入れた（現地調査2枚・スタッフ名）',sp.length===2&&sp.every(x=>x.cat==='現地調査'&&x.who==='hq'),sp);
  await L.waitForTimeout(800); await L.evaluate(()=>render()); await L.waitForTimeout(300);
  await L.waitForTimeout(1500);
  ok('案件ページの写真：「現地調査」のフォルダに、小さい写真が2枚並ぶ',(await L.$$('.phfold[data-phk="現地調査"] .phth img')).length===2&&(await L.textContent('.phfold[data-phk="現地調査"] .cfh')).includes('2枚'));
  ok('業者が入れた写真も、区分ごとのフォルダに並ぶ',(await L.$$('.cfold.phfold')).length>=2, await L.$$eval('.cfold.phfold .cfh',a=>a.map(x=>x.textContent.replace(/\s+/g,' ').slice(0,30))));
  await L.screenshot({path:'case-page.png',fullPage:true});
  await go('見積・発注'); await L.click('[data-estimate]'); await L.waitForTimeout(500);
  const est=await L.textContent('.ask');
  ok('見積書（販売単価から。12,000＋消費税＝13,200）',est.includes('見積書')&&est.includes('13,200'));
  await L.click('.ask #askNo'); await go('写真');
  await L.click('[data-phcat="C1302|現地調査"]'); await L.waitForTimeout(800);
  await L.click('#phg [data-phdel]'); await L.waitForTimeout(1500);
  ok('スタッフが写真を外せる',(await q("select count(*)::int n from photos where path like 'staff/%'"))[0].n===1);
  ok('ページのエラーなし',!errs.length,errs);
  await b.close(); srv.kill(); await c.end();
})();
