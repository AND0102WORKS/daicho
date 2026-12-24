// 材料・経費の子明細：項目の「＋材」で足す・見積のタブ＝予定／発注のタブ＝実際に注文した額・注文済みの分が案件の原価と月次に入る・案件No（./reset.sh のあとに node zairyo.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("update cases set sales_rep='hq', sales=28000 where id='C1302'");
  await q("delete from lines where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LA','C1302',1,'シングルレバー水栓交換','洗面所',1,'台',28000,8000,'設備'),('LB','C1302',2,'ルームクリーニング','全室',1,'式',30000,20000,'清掃')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const ctx=await b.newContext({viewport:{width:1540,height:840},deviceScaleFactor:1,permissions:['clipboard-read','clipboard-write']}); const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1700), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  const num=s=>+String(s).replace(/[^\d-]/g,'');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const open=async m=>{ await p.evaluate(m=>{ tab='order'; oCase='C1302'; oMode=m; render(); },m); await w(); };
  await open('見積');
  const cost0=await p.evaluate(()=>costOf('C1302'));
  // 案件No
  ok('明細の上に「案件No AW-1302」。押すとコピーする', (await T('.ccode')).includes('AW-1302'));
  await p.click('[data-more="mMore"]'); await p.click('.ccode'); await w();
  ok('コピーした知らせが出る', (await T('body')).includes('案件No AW-1302 をコピーした'));
  // 見積のタブ：＋材 で子明細を足す
  ok('項目の名称の右に「＋材」', !!(await p.$('tr[data-l="LA"] [data-madd="LA"]')));
  await p.click('tr[data-l="LA"] [data-madd="LA"]'); await w();
  ok('押すと、その項目のすぐ下に子の行ができる（親と同じ表の中）', await p.evaluate(()=>{ const a=document.querySelector('tr[data-l="LA"]'), k=a&&a.nextElementSibling; return !!k&&k.classList.contains('ko')&&k.children.length>=10; }));
  const fill=async(f,v)=>{ const i=await p.$(`tr.ko .mi[data-mf="${f}"]`); await i.fill(String(v)); await i.dispatchEvent('change'); await w(); };
  await fill('name','シングルレバー混合水栓 TKS05301J'); await fill('shop','Amazon'); await fill('budget',9300); await saved();
  let m=await one("select * from mats where case_id='C1302'");
  ok('保存される（品名・買う先・予定の単価・親の項目）', !!m&&m.name.includes('TKS05301J')&&m.shop==='Amazon'&&+m.budget===9300&&m.line_id==='LA'&&!m.bought_date, m&&{n:m.name,s:m.shop,b:m.budget,l:m.line_id});
  const est=await p.evaluate(()=>{ const tr=document.querySelector('tr[data-l="LA"]'), td=[...tr.children]; return {prof:td[13].textContent, sum:document.querySelector('#sumK').textContent, mbk:(document.querySelector('.mbk')||{}).textContent||''}; });
  ok('見積のタブ：親の粗利は、子の予定も引く（28,000 − 8,000 − 9,300 ＝ 10,700）', num(est.prof)===10700, est);
  ok('合計の行：原価に子の予定が入る（8,000＋20,000＋9,300）・「うち材料・経費」', est.sum.includes('37,300')&&est.mbk.includes('9,300'), est);
  ok('まだ注文していないので、案件の原価（案件台帳・月次）は変わらない', (await p.evaluate(()=>costOf('C1302')))===cost0);
  // 発注のタブ：実際の額
  await open('発注');
  const od0=await p.evaluate(()=>{ const td=[...document.querySelector('tr.ko').children]; return {bud:td[7].textContent, act:td[11].textContent, btn:document.querySelector('tr.ko .mst').textContent}; });
  ok('発注のタブ：実行予算に 9,300、実際原価の金額の欄に「注文した」のボタン（右の端ではなく、見える所に）', num(od0.bud)===9300&&od0.act.includes('注文した')&&od0.btn==='注文した', od0);
  await fill('price',9980); await saved();
  m=await one("select * from mats where case_id='C1302'");
  ok('実際の単価を入れると「注文済み」になる（注文した日が入る）', +m.price===9980&&!!m.bought_date, {p:m.price,d:m.bought_date});
  const od1=await p.evaluate(()=>{ const td=[...document.querySelector('tr.ko').children]; return {act:td[11].textContent, diff:td[12].textContent, btn:document.querySelector('tr.ko .mst').textContent, cost:costOf('C1302'), inc:costIncOf('C1302')}; });
  ok('実際原価 9,980・差額 −680・「注文済」', num(od1.act)===9980&&num(od1.diff)===-680&&od1.btn.includes('注文済'), od1);
  ok('案件の原価に入る（＋9,980。税込は＋10,978）', od1.cost===cost0+9980, {cost0,...od1});
  // ボタンで注文済みにする（予定の単価のまま）
  await p.click('tr[data-l="LA"] [data-madd="LA"]'); await w();
  const id2=await p.evaluate(()=>DB.mats[DB.mats.length-1].id);
  await p.evaluate(id=>{ const i=document.querySelector(`tr[data-m="${id}"] .mi[data-mf="name"]`); i.value='フレキ管'; i.dispatchEvent(new Event('change',{bubbles:true})); },id2); await w();
  const yo=await p.evaluate(id=>{ const td=[...document.querySelector(`tr[data-m="${id}"]`).children]; return td[7].textContent; },id2);
  ok('発注のタブで足した子明細は、予定が無い（—）', yo.includes('—'), yo);
  await p.evaluate(id=>{ const i=document.querySelector(`tr[data-m="${id}"] .mi[data-mf="price"]`); i.value='660'; i.dispatchEvent(new Event('change',{bubbles:true})); },id2); await saved();
  ok('実際の額を入れると「予算外」の印', (await p.evaluate(id=>document.querySelector(`tr[data-m="${id}"]`).textContent,id2)).includes('予算外'));
  await p.click(`tr[data-m="${id2}"] .mst`); await saved();
  ok('「注文済」をもう一度押すと、まだ注文していないに戻る（原価から外れる）', (await p.evaluate(()=>costOf('C1302')))===cost0+9980&&!(await one("select bought_date from mats where id=$1",[id2])).bought_date);
  await p.click(`tr[data-m="${id2}"] .mst`); await saved();
  ok('「注文した」を押すと注文済みになり、原価に入る', (await p.evaluate(()=>costOf('C1302')))===cost0+9980+660);
  // 合計・月次
  const sum=await p.evaluate(()=>{ const td=[...document.querySelector('tr.sumrow').children].map(x=>x.textContent); return td; });
  ok('合計の行：実行予算 37,300・実際原価 38,640（8,000＋20,000＋9,980＋660）', sum.some(x=>num(x)===37300)&&sum.some(x=>num(x)===38640), sum.slice(1));
  const pl=await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1302'); c.done=fmtD(new Date()); tab='pl'; plSga=true; render(); const tr=[...document.querySelectorAll('.plt tr')].find(r=>r.textContent.includes('材料・経費（台帳）')); return tr?tr.textContent:''; });
  ok('月次の表：売上原価の内訳に「材料・経費（台帳）」の行が出て、注文済みの額が入る', pl.replace(/,/g,'').includes('10640'), pl.slice(0,120));
  // 発注書・見積書には出ない
  await open('まとめ');
  ok('まとめのタブ：子の行が親の下に出る（注文済の印）', (await p.$$('tr.ko')).length===2&&(await T('tr.ko')).includes('注文済'));
  const lines=await one("select count(*)::int n from lines where case_id='C1302'");
  ok('子明細は明細の行とは別（発注書・見積書に載る行は増えていない）', lines.n===2);
  // 消す・元に戻す
  await open('発注');
  await p.click(`tr[data-m="${id2}"] [data-mdel]`); await saved();
  ok('子明細を×で消せる', (await one("select count(*)::int n from mats where case_id='C1302'")).n===1);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すで戻る', (await one("select count(*)::int n from mats where case_id='C1302'")).n===2);
  await p.click('tr[data-l="LA"] [data-dell]'); await saved();
  ok('親の項目を消すと、子明細も消える', (await one("select count(*)::int n from mats where case_id='C1302'")).n===0);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すと、親も子も戻る', (await one("select count(*)::int n from mats where case_id='C1302'")).n===2&&(await one("select count(*)::int n from lines where case_id='C1302'")).n===2);
  // 項目に付けない材料・経費
  await p.click('#addMat'); await w();
  ok('下の「＋ 材料・経費」：項目に付けない行（駐車場代など）を足せる', !!(await p.$('tr.khead'))&&(await T('tr.khead')).includes('付けていないもの'));
  // チェックを入れてから下のボタン：その項目の下に足す
  await p.click('tr[data-l="LA"] .lchk'); await w(); await p.click('tr[data-l="LB"] .lchk'); await w();
  ok('チェックを入れると、下のボタンが「＋ 材料・経費（チェックした 2行に）」になる', (await T('#addMat')).includes('チェックした 2行に'));
  await p.click('#addMat'); await saved();
  const ck=await p.evaluate(()=>({a:DB.mats.filter(m=>m.line==='LA').length,b:DB.mats.filter(m=>m.line==='LB').length,sel:Object.keys(oSel).filter(k=>oSel[k]).length,bar:!!document.querySelector('#mkOrder'),next:document.querySelector('tr[data-l="LB"]').nextElementSibling.classList.contains('ko')}));
  ok('押すと、チェックした項目それぞれの下に1行ずつできる。チェックは外れ、「発注を作る」の帯も消える', ck.a===3&&ck.b===1&&ck.sel===0&&!ck.bar&&ck.next, ck);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すで、足した行が消える', (await one("select count(*)::int n from mats where case_id='C1302'")).n===3);
  // 読み直しても残る
  await p.reload(); await p.waitForTimeout(1800); await open('発注');
  ok('読み直しても、子明細と原価はそのまま', (await p.$$('tr.ko')).length===3&&(await p.evaluate(()=>costOf('C1302')))===cost0+9980+660);
  // 単価の呼び出し：前に買った品名を入れると、単価・買う先が入る
  await open('見積'); await p.click('tr[data-l="LB"] [data-madd="LB"]'); await w();
  const idr=await p.evaluate(()=>DB.mats[DB.mats.length-1].id);
  ok('品名の欄の候補に、前に買った品名が出る', await p.evaluate(()=>[...document.querySelectorAll('#dlMat option')].some(o=>o.value.includes('TKS05301J'))));
  await p.evaluate(id=>{ const i=document.querySelector(`tr[data-m="${id}"] .mi[data-mf="name"]`); i.value='シングルレバー混合水栓 TKS05301J'; i.dispatchEvent(new Event('change',{bubbles:true})); },idr); await saved();
  const rc=await one("select budget,shop,bought_date from mats where id=$1",[idr]);
  ok('前に買った品名を選ぶと、そのときの単価（9,980）と買う先（Amazon）が予定に入る。注文済みにはならない', +rc.budget===9980&&rc.shop==='Amazon'&&!rc.bought_date, rc);
  ok('知らせに「前に買った単価」と出る', (await T('body')).includes('前に買った単価'));
  // ---- 注文履歴の取り込み（Amazon ビジネス＝UTF-8、モノタロウ＝Shift-JIS）
  const fs=require('fs'), os=require('os'), path=require('path'), {execFileSync}=require('child_process');
  const prop=(await one("select prop from cases where id='C1302'")).prop;
  await q("insert into mats(id,case_id,line_id,name,shop,qty,unit,budget) values ('MTX','C1302','LB','養生シート 業務用','Amazon',1,'個',1200)");
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1400); await open('発注');
  const costA=await p.evaluate(()=>costOf('C1302'));
  const fa=path.join(os.tmpdir(),'amz_test.csv'), fm=path.join(os.tmpdir(),'mnt_test.csv');
  fs.writeFileSync(fa,'﻿注文日,注文番号,発注番号,注文状況,ASIN,商品名,商品の数量,商品の小計（税抜）\n'
    +'2026/12/02,250-1,AW-1302,保留中,B001,"養生シート 業務用 1.8m×50m, 厚手",1,1350\n'
    +'2026/12/02,250-1,在庫用,保留中,B002,養生テープ,10,5345\n'
    +'2026/12/02,250-2,,保留中,B003,電球 E26,2,1000\n'
    +`2026/12/01,250-3,${prop},保留中,B004,コーキング材,3,1500\n`
    +'2026/12/01,250-4,AW-1302,キャンセル済み,B005,取り消した品,1,9999\n');
  execFileSync('python3',['-c',"import sys;open(sys.argv[1],'wb').write(sys.argv[2].encode('cp932'))",fm,
    '注文書番号,日時,参照番号,特記事項,明細番号,商品名,品番,商品単価,数量,金額,うち消費税,配送状況,費用負担先,摘要\r\n'
    +'77001,2026/12/03 10:46:13,AW1302,,1,ミニレフ球,R50,599,2,1318,120,出荷済,,\r\n'
    +'77001,2026/12/03 10:46:13,AW1302,,2,配送費,,500,1,550,50,-,,\r\n'
    +'77002,2026/12/03 11:00:00,,,1,軍手,G1,300,1,330,30,出荷済,在庫用,\r\n']);
  await p.click('[data-more="mImp"]'); await p.click('#matImp'); await w();
  await p.setInputFiles('#mtFile',fa); await w();
  const ia=await p.evaluate(()=>({n:document.querySelectorAll('.mtimp tbody tr').length, head:document.querySelector('.ask .bar').textContent.replace(/\s+/g,' '),
    cs:[...document.querySelectorAll('.mtimp [data-mic]')].map(i=>i.value), d0:(document.querySelector('.mtimp tr[data-mi="0"] select')||{}).value, btn:(document.querySelector('.ask #askYes')||{}).textContent, warn:document.querySelector('.mtimp tr[data-mi="3"]').textContent.includes('物件名が同じ')}));
  ok('Amazon の表：キャンセルの行は出ない（4行）。案件No の行と、物件名がぴったり同じ行は、案件が入っている', ia.n===4&&ia.cs[0].startsWith('AW-1302')&&ia.cs[1]===''&&ia.cs[2]===''&&ia.cs[3].startsWith('AW-1302')&&ia.warn, ia);
  ok('予定していた材料（養生シート）と品名が近いので、「金額を入れる先」に選ばれている', ia.d0==='m:MTX', ia.d0);
  ok('在庫用・番号なしは取り込まない。ボタンは「2行を取り込む（¥2,850）」', ia.btn.includes('2行を取り込む')&&ia.btn.includes('2,850')&&ia.head.includes('在庫用・社内用 1行'), ia.btn);
  await p.click('.ask #askYes'); await saved();
  const mx=await one("select * from mats where id='MTX'"), mk=await one("select * from mats where ext_key='AMZ:250-3:B004'");
  ok('予定の行に実際の額が入り、注文済みになる（注文日・目印つき）', +mx.price===1350&&!!mx.bought_date&&mx.ext_key==='AMZ:250-1:B001'&&+mx.budget===1200, {p:mx.price,e:mx.ext_key});
  ok('予定に無い品は、新しい子明細として入る（数量3・単価500・項目に付けない）', !!mk&&+mk.qty===3&&+mk.price===500&&mk.line_id===''&&mk.shop==='Amazon', mk&&{q:mk.qty,p:mk.price});
  ok('案件の原価に入る（＋1,350＋1,500）', (await p.evaluate(()=>costOf('C1302')))===costA+2850);
  await p.click('[data-more="mImp"]'); await p.click('#matImp'); await w(); await p.setInputFiles('#mtFile',fa); await w();
  const ia2=await p.evaluate(()=>({n:document.querySelectorAll('.mtimp tbody tr').length, head:document.querySelector('.ask .bar').textContent}));
  ok('同じ表をもう一度選ぶと、取り込み済みの2行は出ない（残りの2行だけ）', ia2.n===2&&ia2.head.includes('2行は取り込み済み'), ia2);
  // 手で案件を選ぶ
  await p.evaluate(()=>{ const i=document.querySelector('.mtimp tr[data-mi="1"] [data-mic]'); i.value='AW-1302 '; i.dispatchEvent(new Event('change',{bubbles:true})); }); await w();
  ok('決まっていない行は、番号を入れて案件を選べる', (await T('.ask #askYes')).includes('1行を取り込む'));
  await p.click('.ask #askNo'); await w();
  // モノタロウ（Shift-JIS）
  await p.click('[data-more="mImp"]'); await p.click('#matImp'); await w(); await p.setInputFiles('#mtFile',fm); await w();
  const im=await p.evaluate(()=>({head:document.querySelector('.ask .bar').textContent, rows:[...document.querySelectorAll('.mtimp tbody tr')].map(r=>r.textContent.replace(/\s+/g,' ').slice(0,60)), cs:[...document.querySelectorAll('.mtimp [data-mic]')].map(i=>i.value), btn:(document.querySelector('.ask #askYes')||{}).textContent}));
  ok('モノタロウの表（Shift-JIS）：文字化けせずに読める。参照番号の AW1302 で案件に入る。金額は税抜（1,198・配送費 500）', im.head.includes('モノタロウ')&&im.rows[0].includes('ミニレフ球')&&im.rows[0].includes('1,198')&&im.rows[1].includes('配送費')&&im.cs[0].startsWith('AW-1302')&&im.cs[2]===''&&im.btn.includes('1,698'), im);
  await p.click('.ask #askYes'); await saved();
  ok('取り込める（2行。在庫用は入らない）', (await one("select count(*)::int n from mats where ext_key like 'MNT:%'")).n===2&&(await p.evaluate(()=>costOf('C1302')))===costA+2850+1698);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すで、取り込みをやめられる', (await one("select count(*)::int n from mats where ext_key like 'MNT:%'")).n===0);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();
