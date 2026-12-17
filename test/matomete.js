// まとめて案件を立てる：依頼元の一覧表を横に見ながら、何件かを1つの表で入れて、一度に案件にする（./reset.sh のあとに node matomete.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  // もう台帳にある案件（コードあり／コード無しで名前だけ）
  await q("insert into cases(id,client,prop,kind,st,live,sales,prop_code) values ('CB1','日本財託','見本ハウス野方 502','工事一式','受付',true,0,'005086-0502'),('CB2','日本財託','見本グレイス新宿 602','工事一式','受付',true,0,'')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(2000), w=()=>p.waitForTimeout(400);
  const fill=async(i,o)=>{ for(const k of Object.keys(o)){ const s=`[data-bk="${i}|${k}"]`; if(k==='kind')await p.selectOption(s,o[k]); else { await p.fill(s,o[k]); await p.dispatchEvent(s,'change'); } } };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  const n0=(await one("select count(*)::int n from cases")).n;
  ok('案件台帳に「まとめて立てる」がある', !!(await p.$('#bulkCase')));
  await p.click('[data-more="ledMore"]'); await p.click('#bulkCase'); await w();
  ok('開くと、15行の空の表が出る。顧客と区分を選ぶまで、案件にするは押せない', (await p.$$('#bkBody tr')).length===15&&await p.$eval('#bkGo',x=>x.disabled)&&(await p.$$('#bkBody tr:first-child input, #bkBody tr:first-child select')).length===10);
  // 今日から3日後・4日後（年をまたいでも通るように、その場で作る）
  const dd=n=>{ const d=new Date(); d.setDate(d.getDate()+n); return d; }, iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const d3=dd(3), d4=dd(4);
  await fill(0,{code:'001612-0204',prop:'見本ロード北千住',room:'204',addr:'東京都足立区見本1-20-9',cancel:`${String(d3.getFullYear()).slice(2)}/${d3.getMonth()+1}/${d3.getDate()}`,meet:`${d4.getMonth()+1}/${d4.getDate()}`,time:'10',kind:'室内確認',key:'右2回3・左1回5',memo:'当社'});
  ok('日付は「26/12/3」「12/4」のように打てる。時刻は「10」で 10:00 になる', (await p.inputValue('[data-bk="0|time"]'))==='10:00'&&(await p.getAttribute('[data-bk="0|cancel"]','title'))===iso(d3)&&(await p.getAttribute('[data-bk="0|meet"]','title'))===iso(d4), {c:await p.getAttribute('[data-bk="0|cancel"]','title'),m:await p.getAttribute('[data-bk="0|meet"]','title')});
  await fill(1,{code:'005086-0502',prop:'ミホンハウスノガタ',room:'502'});                      // コードが同じ（名前の書き方は違う）
  await fill(2,{prop:'見本グレイス新宿',room:'602'});                                          // コード無し・物件名が同じ
  await fill(3,{code:'007588-0103',prop:'見本パーク堀切',room:'103',meet:'13/45'});            // 日付がおかしい
  await p.selectOption('#bkClient','日本財託'); await p.selectOption('#bkKind','原状回復工事一式'); await w();
  const st=await p.$$eval('#bkBody tr',a=>a.slice(0,5).map(x=>x.querySelector('.bks').textContent.replace(/\s+/g,' ')));
  ok('行ごとに印：新しく立てる／台帳にある（コードが同じ・物件名が同じ）／直す所／空の行は何も出ない', st[0].includes('新しく立てる')&&st[1].includes('台帳にある（コードが同じ）')&&st[2].includes('台帳にある（物件名が同じ）')&&st[3].includes('立会日 を直す')&&st[4]==='', st);
  ok('直す所のある行があるあいだは、案件にできない', await p.$eval('#bkGo',x=>x.disabled)&&(await T('#bkSum')).includes('直す所のある行が 1件'));
  await fill(3,{meet:`${d4.getMonth()+1}/${d4.getDate()}`}); await w();
  // Excel からの貼り付け（タブ区切り2行を、5行目のコードのマスに）
  await p.focus('[data-bk="4|code"]');
  await p.evaluate(()=>{ const t=document.querySelector('[data-bk="4|code"]'), dt=new DataTransfer(); dt.setData('text','090531-0501\t見本アール神田\t501\t東京都千代田区見本1-34-13\n048887-0304\t見本シア幡ヶ谷\t304\t東京都渋谷区見本2-16-2\n'); t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); }); await w();
  ok('Excel の表を貼り付けると、押していたマスから右・下へ入る', (await p.inputValue('[data-bk="4|prop"]'))==='見本アール神田'&&(await p.inputValue('[data-bk="5|code"]'))==='048887-0304'&&(await p.inputValue('[data-bk="5|addr"]'))==='東京都渋谷区見本2-16-2'&&(await T('#bkGo')).includes('4件を案件にする'), await T('#bkSum'));
  // 一覧表を横に映す（見るだけ）
  await p.setInputFiles('#bkFile',__dirname+'/samples/po-sample.png'); await p.waitForTimeout(700);
  ok('一覧表（画像）を横に映せる。＋で大きくできる', !(await p.$eval('#bkView',x=>x.hidden))&&!!(await p.$('#bkPage img'))&&await (async()=>{ await p.click('[data-bkz="1"]'); return (await p.$eval('#bkPage .bkpg',x=>x.style.width))==='125%'; })());
  await p.setInputFiles('#bkFile',__dirname+'/samples/list-sample.pdf'); await p.waitForTimeout(2500);
  ok('PDF も映せる', !!(await p.$('#bkPage canvas')));
  await p.screenshot({path:__dirname+'/matomete1.png'});
  // やめても、入れた内容は残る
  await p.click('#askNo'); await w(); await p.click('[data-more="ledMore"]'); await p.click('#bulkCase'); await w();
  ok('「やめる」で閉じても、入れた内容は残っている', (await p.inputValue('[data-bk="0|prop"]'))==='見本ロード北千住'&&(await p.inputValue('[data-bk="5|prop"]'))==='見本シア幡ヶ谷'&&(await one("select count(*)::int n from cases")).n===n0);
  await p.selectOption('#bkClient','日本財託'); await p.selectOption('#bkKind','原状回復工事一式'); await w();
  await p.click('#bkGo'); await saved();
  const made=await q("select prop,addr,prop_code,cancel_date::text cd,out_date::text od,meet_date::text md,meet_time,meet_kind,key_info,memo,st,sales,client,kind,src from cases where src='一覧表' order by prop_code");
  ok('4件が案件になる（台帳にあった2件は立てない）', made.length===4&&(await one("select count(*)::int n from cases")).n===n0+4, made.map(x=>x.prop));
  const m0=made.find(x=>x.prop_code==='001612-0204');
  ok('入れた項目が案件に入る：物件名＋号室・住所・コード・解約日・立会日・時刻・種類・鍵情報・メモ。退去日と金額は空・状態は受付', !!m0&&m0.prop==='見本ロード北千住 204'&&m0.addr==='東京都足立区見本1-20-9'&&m0.cd===iso(d3)&&m0.od===null&&m0.md===iso(d4)&&m0.meet_time==='10:00'&&m0.meet_kind==='室内確認'&&m0.key_info==='右2回3・左1回5'&&m0.memo==='当社'&&m0.st==='受付'&&m0.sales===0&&m0.client==='日本財託'&&m0.kind==='原状回復工事一式', m0);
  ok('立てたあと、案件台帳に出る', (await T('#main')).includes('見本ロード北千住 204')&&(await T('#toast')).includes('4件 立てた'));
  // もう一度開くと、空の表から
  await p.click('[data-more="ledMore"]'); await p.click('#bulkCase'); await w();
  ok('立てたあとに開くと、空の表から始まる', (await p.inputValue('[data-bk="0|prop"]'))==='');
  await fill(0,{code:'001612-0204',prop:'見本ロード北千住',room:'204'}); await p.selectOption('#bkClient','日本財託'); await w();
  ok('さっき立てた物件を、もう一度入れると「台帳にある」になる（二重に立たない）', (await T('#bkBody tr:first-child .bks')).includes('台帳にある（コードが同じ）'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();
