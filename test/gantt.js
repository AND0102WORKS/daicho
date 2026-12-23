// 工程表（案件をまたぐ・見るだけ）：矢印で開く・状態・赤は起算日を過ぎるときだけ・絞り込み・押すと「工程を組む」へ・何も書き換えない（./reset.sh のあとに node gantt.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q('delete from procs'); await q('delete from cases');
  await q(`insert into vendors(id,name,full_name,type,def_kind) values ('VG1','見本内装','見本内装','外注','内装'),('VG2','見本クリーン','見本クリーン','外注','清掃') on conflict do nothing`);
  // want / kisan / 工程の終わり：G1＝間に合う、G2＝希望は過ぎるが起算日は過ぎない、G3＝起算日を過ぎる、G4＝起算日ちょうど、G5＝工程なし、G6＝ずっと先、G7＝完工、G8＝過去データ、G9＝日付なし
  await q(`insert into cases(id,client,prop,kind,st,live,ord,sales,want,kisan,done,sales_rep,site_mgr) values
   ('G1','日本財託','見本ハイツ 101','清掃・修繕','受注',true,'未',0,current_date+12,current_date+20,null,'山田',''),
   ('G2','日本財託','見本ハイツ 102','清掃・修繕','受注',true,'未',0,current_date+3,current_date+20,null,'山田','鈴木'),
   ('G3','日本財託','見本ハイツ 103','清掃・修繕','受注',true,'未',0,current_date+3,current_date+6,null,'佐藤',''),
   ('G4','日本財託','見本ハイツ 104','清掃・修繕','受注',true,'未',0,null,current_date+8,null,'',''),
   ('G5','日本財託','見本ハイツ 105','清掃・修繕','受付',true,'未',0,null,null,null,'',''),
   ('G6','日本財託','見本ハイツ 106','清掃・修繕','受注',true,'未',0,null,null,null,'',''),
   ('G7','日本財託','見本ハイツ 107','清掃・修繕','完工',true,'済',0,null,current_date-5,current_date-2,'',''),
   ('G8','日本財託','見本ハイツ 108','清掃・修繕','受注',false,'済',0,null,null,null,'',''),
   ('G9','日本財託','<b>見本</b> 109','清掃・修繕','受注',true,'未',0,null,null,null,'','')`);
  await q(`insert into orders(id,no,case_id,who,kind,st) values ('GO1','AW-H90001','G2','見本内装','内装','下書き'),('GO2','AW-H90002','G2','見本クリーン','清掃','送付済')`);
  await q(`insert into procs(id,case_id,kind,who,start_date,end_date,prog,ask,order_id) values
   ('GP1','G1','内装','見本内装',current_date-2,current_date-1,'完了','',''),('GP2','G1','清掃','見本クリーン',current_date+2,null,'','打診中',''),('GP3','G1','電気設備','',current_date+3,null,'','',''),
   ('GP4','G2','内装','見本内装',current_date+1,current_date+4,'','','GO1'),('GP5','G2','清掃','見本クリーン',current_date+5,null,'','','GO2'),
   ('GP6','G3','内装','見本内装',current_date+2,current_date+8,'','受諾',''),
   ('GP7','G4','内装','見本内装',current_date+5,current_date+8,'','受諾',''),
   ('GP8','G6','清掃','見本クリーン',current_date+60,null,'','受諾',''),
   ('GP9','G7','清掃','見本クリーン',current_date-3,null,'完了','',''),('GPA','G8','清掃','見本クリーン',current_date,null,'','受諾',''),
   ('GPB','G9','清掃','',null,null,'','','')`);
  const snap=async()=>JSON.stringify([await q('select * from cases order by id'),await q('select * from procs order by id'),await q('select * from orders order by id')]);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  p.setDefaultTimeout(5000); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=t=>p.waitForTimeout(t||300);
  const names=()=>p.$$eval('.ghv .r.c .nm b',a=>a.map(x=>x.textContent)), has=async n=>(await names()).some(x=>x.includes(n));
  const row=n=>p.evaluate(n=>{ const e=[...document.querySelectorAll('.ghv .r.c')].find(x=>x.querySelector('.nm b').textContent.includes(n)); if(!e)return null; const bar=e.querySelector('.b');
    return {t:e.textContent.replace(/\s+/g,' '),late:!!e.querySelector('.b.late'),bar:!!bar,ff:[...e.querySelectorAll('.ff')].map(x=>[x.textContent.split(' ')[0],getComputedStyle(x).backgroundColor])}; },n);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  const before=await snap();
  ok('メニューは「工程を組む」のすぐ下', (await p.$$eval('#tabs button',a=>a.map(x=>x.textContent.trim()))).join('|').includes('工程を組む|工程表|手配ボード'));
  await p.click('#tabs [data-t="gantt"]'); await w();
  let r=await names();
  ok('工程の早い順に並び、日付の無い案件は後ろ', r.slice(0,4).join()==='見本ハイツ 101,見本ハイツ 102,見本ハイツ 103,見本ハイツ 104'&&r.length===7, r);
  ok('完工・過去データは出ない・先の案件は出る', !(await has('107'))&&!(await has('108'))&&await has('106'));
  ok('物件名の記号はそのまま文字で出る', r.includes('<b>見本</b> 109'));
  let g1=await row('101'),g2=await row('102'),g3=await row('103'),g4=await row('104'),g5=await row('105');
  const RED='rgb(200, 55, 45)', BLUE='rgb(47, 109, 181)';
  ok('間に合う案件は赤くない・旗は希望（青）と起算', !g1.late&&g1.ff.length===2&&g1.ff[0][0]==='希望'&&g1.ff[0][1]===BLUE&&g1.ff.every(x=>x[1]!==RED), g1);
  ok('完了希望日を過ぎても、起算日を過ぎなければ赤くない', !g2.late&&!g2.t.includes('遅い')&&g2.ff.every(x=>x[1]!==RED), g2);
  ok('起算日を過ぎる案件は赤・日数が出る', g3.late&&g3.t.includes('起算日より 2日 遅い')&&g3.ff.some(x=>x[0]==='起算'&&x[1]===RED), g3);
  ok('起算日ちょうどは赤くない', !g4.late&&!g4.t.includes('遅い'), g4);
  ok('工程なし・未定の数が出る', g5.t.includes('工程なし')&&!g5.bar&&g1.t.includes('未定 1')&&(await row('109')).t.includes('未定 1'));
  ok('最初は閉じている', (await p.$$('.ghv .r.p')).length===0);
  await p.click('.ghv [data-ghc="G1"]'); await w();
  const pr=()=>p.$$eval('.ghv .r.p',a=>a.map(x=>[x.querySelector('.gkk').textContent,x.querySelector('.vn').textContent,x.querySelector('.vn').nextElementSibling.textContent]));
  r=await pr(); ok('矢印で開くと、工程ごとに業者と状態が出る', JSON.stringify(r)===JSON.stringify([['内装','見本内装','完了'],['清掃','見本クリーン','打診中'],['電気設備','—','業者未定']]), r);
  await p.click('.ghv [data-ghc="G1"]'); await w(); ok('もう一度押すと閉じる', (await pr()).length===0);
  await p.click('.ghv .hd [data-gh="all"]'); await w(); r=await pr();
  ok('全部開く', r.length===9&&r.some(x=>x[2]==='発注書 下書き')&&r.some(x=>x[2]==='発注済み')&&r.some(x=>x[2]==='承諾済み')&&r.some(x=>x[2]==='業者・日付未定'), r);
  // 帯が日付の見出しと同じ位置か
  const al=await p.evaluate(()=>{ const D=n=>{ const d=new Date(); d.setDate(d.getDate()+n); return d.getDate(); }; const ds=[...document.querySelectorAll('.ghv .hd .d')]; const t=ds.findIndex(x=>x.classList.contains('today'));
    const bar=[...document.querySelectorAll('.ghv .r.p')].find(x=>x.querySelector('.gkk').textContent==='内装'&&x.textContent.includes('承諾済み')).querySelector('.b').getBoundingClientRect(); const a=ds[t+2].getBoundingClientRect(), z=ds[t+8].getBoundingClientRect(); return [Math.abs(bar.left-a.left-2),Math.abs(bar.right-z.right+2),+ds[t+2].querySelector('b').textContent===D(2)]; });
  ok('帯の左右が、見出しの日付とそろう', al[0]<1.5&&al[1]<1.5&&al[2], al);
  await p.click('.ghv .hd [data-gh="all"]'); await w(); ok('全部たたむ', (await pr()).length===0);
  // 左右のスクロール：左端の日・開始日へ飛ぶ右矢印・月の移動
  const left=()=>p.evaluate(()=>{ const g=document.querySelector('.ghv'), x=g.getBoundingClientRect().left+g.querySelector('.hd .l').offsetWidth; const d=[...g.querySelectorAll('.hd .d')].find(e=>e.getBoundingClientRect().left>=x-1); return d.dataset.d; });
  const day=n=>p.evaluate(n=>addDays(fmtD(new Date()),n),n), mon=n=>p.evaluate(n=>addM(THIS_M,n)+'-01',n), mv=()=>w(1100);
  ok('最初は今日の6日前が左端', await left()===await day(-6), await left());
  ok('左右にスクロールできる（2か月前〜6か月先まで）', await p.evaluate(()=>{ const g=document.querySelector('.ghv'), d=[...g.querySelectorAll('.hd .d')]; return g.scrollWidth>g.clientWidth*3&&d[0].dataset.d===addM(THIS_M,-2)+'-01'&&d[d.length-1].dataset.d>=addM(THIS_M,6)+'-28'; }));
  await p.click('.ghv .r.c:has([data-ghc="G6"]) .go'); await mv();
  ok('右矢印を押すと、その案件の開始日へ動く', await left()===await day(58)&&await p.evaluate(()=>{ const g=document.querySelector('.ghv'), b=document.querySelector('.ghv .b[data-pcopen="G6"]').getBoundingClientRect(), x=g.getBoundingClientRect(); return b.left>x.left+g.querySelector('.hd .l').offsetWidth&&b.right<x.right; }), await left());
  ok('工程の無い・日付の無い案件には矢印を出さない', await p.evaluate(()=>['105','109'].every(k=>{ const e=[...document.querySelectorAll('.ghv .r.c')].find(x=>x.textContent.includes(k)); return !e.querySelector('[data-ghgo]'); })));
  await p.click('.ghv [data-ghc="G1"]'); await w(); ok('開いても、見ている所は動かない', await left()===await day(58), await left());
  await p.click('.ghv .r.p:has-text("電気設備") .go'); await mv(); ok('工程の行の右矢印は、その工程の開始日へ', await left()===await day(1), await left());
  await p.click('.ghv [data-ghc="G1"]'); await w();
  await p.click('#tabs [data-t="ledger"]'); await w(); await p.click('#tabs [data-t="gantt"]'); await w(); ok('ほかの画面から戻っても、同じ所が開く', await left()===await day(1), await left());
  await p.click('[data-gh="today"]'); await mv(); ok('今日へ戻る', await left()===await day(-6)&&!!(await p.$('.ghv .hd .d.today')));
  const a0=await p.evaluate(()=>ym(addDays(fmtD(new Date()),-6))); await p.click('[data-gh="next"]'); await mv(); const n1=await p.evaluate(m=>addM(m,1)+'-01',a0); ok('▶で次の月の1日へ', await left()===n1, await left());
  await p.click('[data-gh="next"]'); await w(80); await p.click('[data-gh="next"]'); await mv(); ok('続けて押しても1か月ずつ進む', await left()===await p.evaluate(m=>addM(m,3)+'-01',a0), await left());
  await p.click('[data-gh="prev"]'); await mv(); ok('◀で前の月へ', await left()===await p.evaluate(m=>addM(m,2)+'-01',a0), await left());
  ok('月の名前は、送っても左に残る', await p.evaluate(()=>{ const g=document.querySelector('.ghv'), x=g.getBoundingClientRect().left+g.querySelector('.hd .l').offsetWidth; g.scrollLeft+=27*10; return [...g.querySelectorAll('.hd .m b')].some(b=>Math.abs(b.getBoundingClientRect().left-x)<3); }));
  // 今日・土日の色が、見出しの日付とそろうか（背景の位置を計算し直して確かめる）
  ok('今日と土日の色が日付とそろう', await p.evaluate(()=>{ const g=document.querySelector('.ghv'), v=g.style.getPropertyValue('--gbg'), d=[...g.querySelectorAll('.hd .d')], t=d.findIndex(x=>x.classList.contains('today')), sat=d.findIndex(x=>x.textContent.endsWith('土')); return v.includes(`#FBEFD9) ${t*27}px`)&&v.includes(`transparent 0) ${(sat)*27}px`); }));
  await p.click('[data-gh="today"]'); await mv();
  await p.selectOption('#ghRep','鈴木'); await w(); ok('担当（施工管理も）で絞れる', (await names()).join()==='見本ハイツ 102', await names()); await p.selectOption('#ghRep','すべて'); await w();
  await p.selectOption('#ghKind','電気設備'); await w(); ok('職種で絞れる', (await names()).join()==='見本ハイツ 101'); await p.selectOption('#ghKind','すべて'); await w();
  await p.check('#ghBad'); await w(); r=await names(); ok('未定・遅れだけ', r.length===4&&['101','103','105','109'].every(k=>r.some(x=>x.includes(k))), r); await p.uncheck('#ghBad'); await w();
  await p.fill('#ghQ','クリーン'); await w(500); r=await names(); ok('業者の名前で探せる・入力の位置が残る', r.join()==='見本ハイツ 101,見本ハイツ 102,見本ハイツ 106'&&await p.evaluate(()=>document.activeElement.id)==='ghQ', r);
  await p.fill('#ghQ','どこにも無い'); await w(500); ok('当てはまらないときの案内', (await p.textContent('.ghv .no')).includes('当てはまる案件はない')); await p.fill('#ghQ',''); await w(500);
  await p.selectOption('#ghView','完工も含む'); await w(); const g7=await row('107'); ok('完工も含む・完工済みは起算日を過ぎていても赤くしない', g7&&!g7.late&&!(await has('108')), g7); await p.selectOption('#ghView','完工前の案件'); await w();
  await p.waitForTimeout(1800);
  ok('ここまで何も書き換えていない', (await snap())===before);
  await p.click('.ghv .r.c .nm[data-pcopen="G3"]'); await w(500);
  ok('物件名を押すと、その案件の「工程を組む」へ', await p.evaluate(()=>tab==='proc'&&pCase==='G3')&&(await p.textContent('#main')).includes('見本ハイツ 103'));
  await p.click('#tabs [data-t="gantt"]'); await w(); await p.click('.ghv .b[data-pcopen="G2"]'); await w(500); ok('帯を押しても「工程を組む」へ', await p.evaluate(()=>tab==='proc'&&pCase==='G2'));
  // 隠した案件（使い始めの日より前）は出ない
  await p.click('#tabs [data-t="gantt"]'); await w(); await p.evaluate(()=>{ DB.cases.find(x=>x.id==='G1').made='2020-01-01'; DB.startFrom='2020-06-01'; render(); }); await w(); ok('隠した案件は出ない', !(await has('101'))&&await has('102'));
  await p.setViewportSize({width:390,height:800}); await w(); ok('狭い画面でも、横に動かして見られる（ページは横にはみ出さない）', await p.evaluate(()=>{ const g=document.querySelector('.ghv'); return g.scrollWidth>g.clientWidth&&document.documentElement.scrollWidth<=window.innerWidth+1; }));
  ok('画面のエラーなし', !errs.length, errs);
  console.log(res.every(Boolean)?'ALL OK '+res.length:'SOME NG '+res.filter(x=>!x).length+'/'+res.length);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})();
