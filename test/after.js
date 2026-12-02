// アフター対応（手直し・入居中修繕）：左のメニュー・一覧・足す・最初の連絡・状態・案件ページの欄（./reset.sh のあとに node after.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("update cases set addr='東京都見本区1-2-3', key_info='キーボックス 1234', madori='1K', prop_code='000111-0608' where id='C1302'");
  const prop=(await one("select prop from cases where id='C1302'")).prop;
  // 古い手直し（3日前に連絡が来て、最初の連絡がまだ）を1件入れておく
  await q("insert into afters(id,case_id,kind,note,recv_date,st) values ('AFold','C1302','手直し','古い手直し。連絡がまだ',current_date-3,'受付')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1600,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1600), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const menu=await T('#tabs [data-t="after"]');
  ok('左のメニューに「アフター対応」。終わっていない件数（1）が数字で出る', menu.includes('アフター対応')&&menu.includes('1'), menu);
  await p.click('#tabs [data-t="after"]'); await w();
  let row=await T('tr[data-af="AFold"]');
  ok('連絡が来てから1日を過ぎて、最初の連絡がまだの行は、赤で「最初の連絡がまだ（3日）」', row.includes('最初の連絡がまだ（連絡が来てから3日）')&&!!(await p.$('tr[data-af="AFold"] .afal.ng')), row.slice(0,160));
  // 手直しを足す：元の案件を選ぶ
  await p.click('#afAdd'); await w();
  ok('元の案件の候補には、案件の番号が付く（同じ物件名でも取り違えない）', (await p.$$eval('#afCaseL option',o=>o.map(x=>x.value))).some(v=>v===prop+'　〔C1302〕'));
  await p.fill('#afCaseQ',prop+'　〔C1302〕'); await p.fill('#afNote','浴室のコーキングが切れている'); await p.click('.ask #askYes'); await saved();
  const a1=await one("select * from afters where note like '浴室%'");
  ok('手直し：元の案件にぶら下がる（新しい案件は立たない）。連絡の来た日は今日、ステータスは受付', !!a1&&a1.case_id==='C1302'&&a1.kind==='手直し'&&a1.st==='受付'&&!a1.contact_date&&(await q("select 1 from cases where kind='入居中修繕'")).length===0, a1&&{c:a1.case_id,st:a1.st});
  row=await T(`tr[data-af="${a1.id}"]`);
  ok('今日来たばかりの行は、黄で「今日中に、最初の連絡をする」', row.includes('今日中に、最初の連絡をする')&&!!(await p.$(`tr[data-af="${a1.id}"] .afal.warn`)));
  await p.click(`[data-afcontact="${a1.id}"]`); await saved();
  const a1b=await one("select contact_date,st from afters where id=$1",[a1.id]);
  ok('「連絡した」を押すと、最初に連絡した日が入り、ステータスが「1次連絡済み」になる', !!a1b.contact_date&&a1b.st==='1次連絡済み', a1b);
  ok('ステータスは、案件とは別の12個', (await p.$$eval(`tr[data-af="${a1.id}"] [data-aff="st"] option`,o=>o.map(x=>x.value).join(',')))==='受付,1次連絡済み,現地確認済み,見積提出・承認待ち,日程調整中,日程調整済み,部材の入荷待ち,対応中,対応済み,報告済み,保留（連絡が取れない）,見送り');
  // 入居中修繕を足す：前の案件から住所・鍵情報を写して、新しい案件が立つ
  await p.click('#afAdd'); await w(); await p.click('.ask [data-afk="入居中修繕"]'); await w();
  await p.fill('#afCaseQ',prop+'　〔C1302〕'); await p.dispatchEvent('#afCaseQ','change'); await w();
  ok('入居中修繕：前の案件を選ぶと、物件名と顧客が入る', (await p.inputValue('#afProp'))===prop&&(await p.inputValue('#afClient'))!=='');
  await p.fill('#afNote','エアコンが動かない'); await p.click('.ask #askYes'); await saved();
  const a2=await one("select a.*, c.kind ckind, c.addr, c.key_info, c.madori, c.prop_code, c.prop from afters a join cases c on c.id=a.case_id where a.note like 'エアコン%'");
  ok('入居中修繕：新しい案件（区分＝入居中修繕）が立ち、住所・鍵情報・間取り・物件コードが写る', !!a2&&a2.case_id!=='C1302'&&a2.ckind==='入居中修繕'&&a2.addr==='東京都見本区1-2-3'&&a2.key_info==='キーボックス 1234'&&a2.madori==='1K'&&a2.prop_code==='000111-0608', a2&&{c:a2.case_id,k:a2.ckind,addr:a2.addr});
  ok('一覧に3件。赤（遅れ）の行がいちばん上', (await p.$$('#afT tbody tr')).length===3&&(await p.$eval('#afT tbody tr',r=>r.dataset.af))==='AFold');
  ok('上の数字：終わっていない3件・最初の連絡がまだ2件・遅れている1件', (await T('.kpi')).replace(/\s/g,'').includes('終わっていない3件')&&(await T('.kpi')).replace(/\s/g,'').includes('最初の連絡がまだ2件')&&(await T('.kpi')).replace(/\s/g,'').includes('遅れている（赤）1件'), await T('.kpi'));
  await p.screenshot({path:__dirname+'/after.png'});
  // 状態・期限・担当を変える
  // 待ちの状態（返事・部材・連絡）：期限を過ぎても赤にしない。「待ち」として数える
  await q("update afters set due_date=current_date-2 where id=$1",[a1.id]); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1300); await p.evaluate(()=>render()); await w();
  ok('期限を過ぎると赤（期限を2日過ぎている）', (await T(`tr[data-af="${a1.id}"]`)).includes('期限を2日過ぎている')&&!!(await p.$(`tr[data-af="${a1.id}"] .afal.ng`)));
  await p.selectOption(`tr[data-af="${a1.id}"] [data-aff="st"]`,'部材の入荷待ち'); await saved();
  ok('「部材の入荷待ち」にすると、期限を過ぎていても赤にならず、「部材が届いたら、日程を決める」と出る。上の「待ち」に数える', (await T(`tr[data-af="${a1.id}"]`)).includes('部材が届いたら')&&!!(await p.$(`tr[data-af="${a1.id}"] .afal.wait`))&&(await T('.kpi')).replace(/\s/g,'').includes('待ち（返事・部材・連絡）1件'), await T('.kpi'));
  await p.selectOption(`tr[data-af="${a1.id}"] [data-aff="st"]`,'保留（連絡が取れない）'); await saved();
  ok('「保留（連絡が取れない）」も待ち', (await T(`tr[data-af="${a1.id}"]`)).includes('入居者と連絡が取れたら'));
  await q("update afters set due_date=null where id=$1",[a1.id]); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1300);
  await p.selectOption(`tr[data-af="${a1.id}"] [data-aff="st"]`,'日程調整済み'); await saved();
  ok('ステータスを変えられる（日程調整済み）', (await one("select st from afters where id=$1",[a1.id])).st==='日程調整済み');
  await p.selectOption('tr[data-af="AFold"] [data-aff="st"]','対応済み'); await saved();
  let od=await one("select st,done_date,contact_date from afters where id='AFold'");
  ok('対応済みにすると、対応した日と最初の連絡の日が入る。まだ一覧に残り「依頼元へ報告」と出る', od.st==='対応済み'&&!!od.done_date&&!!od.contact_date&&(await T('tr[data-af="AFold"]')).includes('依頼元へ報告'), od);
  await p.selectOption('tr[data-af="AFold"] [data-aff="st"]','報告済み'); await saved();
  od=await one("select st,done_date from afters where id='AFold'");
  ok('報告済みにすると、一覧から消える（メニューの数字も減る）', od.st==='報告済み'&&!!od.done_date&&!(await p.$('tr[data-af="AFold"]'))&&(await T('#tabs [data-t="after"]')).includes('2'), od);
  await p.check('#afDone'); await w();
  ok('「済んだものも見る」で、対応済みが薄く出る（3日で対応）', !!(await p.$('tr[data-af="AFold"].afdone'))&&(await T('tr[data-af="AFold"]')).includes('3日で対応'));
  await p.uncheck('#afDone'); await w();
  await p.click('[data-afkind="入居中修繕"]'); await w();
  ok('種類で絞れる（入居中修繕だけ）', (await p.$$('#afT tbody tr')).length===1&&(await p.inputValue('#afT tbody [data-aff="note"]')).includes('エアコン'));
  await p.click('[data-afkind="すべて"]'); await w();
  // 「手配する」→ その案件の工程へ
  await p.click(`[data-afgo="${a2.case_id}"]`); await w();
  ok('「手配する」で、その案件の「工程」が開く', await p.evaluate(id=>tab==='case'&&cpCase===id&&cpTab==='工程',a2.case_id));
  // 案件ページの欄
  await p.evaluate(()=>openCasePage('C1302','案件情報')); await w();
  const card=(await p.$$eval('#afCard [data-aff="note"]',a=>a.map(x=>x.value))).join('|');
  ok('案件ページの「案件情報」に、その案件のアフター対応が並ぶ（済んだものも。ほかの案件の分は出ない）', card.includes('浴室のコーキング')&&card.includes('古い手直し')&&!card.includes('エアコン'), card);
  await p.click('[data-afnew="C1302"]'); await w();
  ok('「＋ 手直しを足す」：元の案件が最初から入っている', (await p.inputValue('#afCaseQ'))===prop+'　〔C1302〕');
  await p.fill('#afNote','巾木の浮き'); await p.click('.ask #askYes'); await saved();
  ok('案件ページから手直しを足せる（同じ物件名の別の案件があっても、この案件に付く）', (await q("select 1 from afters where case_id='C1302' and note='巾木の浮き'")).length===1);
  // 評価：担当ごとの表に「手直し」の列
  await p.evaluate(()=>{ tab='pl'; plView='担当'; render(); }); await w();
  ok('月次の「担当ごと」に「手直し」の列がある', (await T('#main')).includes('手直し'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();
