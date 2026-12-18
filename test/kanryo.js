// 業者ページの完了報告を見つけやすく：作業日の前（これから）のカードにも、案件の詳細の中にも「完了報告をする」を出す（./reset.sh のあとに node kanryo.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='kk11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q("update vendors set token=$1, active=true, type='外注', sched=false where id='V1'",[VT]);
  await q("update procs set who='' where who='長沼俊介'");
  const mk=(id,prop)=>q("insert into cases(id,client,prop,kind,st,live,sales,addr,key_info) values ($1,'日本財託',$2,'原状回復工事一式','受注',true,50000,'東京都見本区1-2-3','キーボックス 1234')",[id,prop]);
  for(const [i,p] of [['K1','見本これから 201'],['K2','見本しょうだくまち 101'],['K3','見本かり 108'],['K4','見本いま 305']]) await mk(i,p);
  const pr=(id,cs,d,o,prog)=>q(`insert into procs(id,case_id,kind,who,start_date,end_date,amt,order_id,prog) values ($1,$2,'クロス','長沼俊介',current_date+$3::int,current_date+$3::int,30000,$4,$5)`,[id,cs,d,o||'',prog||'']);
  const od=(id,cs,st,pid,d)=>q("insert into orders(id,no,case_id,who,kind,st,token,proc_id,start_date) values ($1,$2,$3,'長沼俊介','クロス',$4,$5,$6,current_date+$7::int)",[id,'AW-H08'+id.slice(1),cs,st,'tok'+id+'000000000000000',pid,d]);
  await pr('Q1','K1',5,'O1'); await od('O1','K1','承諾','Q1',5);     // 5日後・承諾済み（これから）
  await pr('Q2','K2',5,'O2'); await od('O2','K2','送付済','Q2',5);   // 発注書の承諾待ち
  await pr('Q3','K3',6,'','仮');                                     // 仮の予定
  await pr('Q4','K4',0,'O4'); await od('O4','K4','承諾','Q4',0);     // 今日・作業中
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const v=await b.newPage({viewport:{width:390,height:844}});
  const errs=[]; v.on('pageerror',e=>errs.push(e.message)); v.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=n=>v.waitForTimeout(n||500);
  const card=id=>`.job[data-id="${id}"]`;
  const go=async t=>{ await v.click('[data-m="cases"]'); await w(); await v.click(`[data-ctab="${t}"]`); await w(); };
  await v.goto('http://localhost:8787/me.html?t='+VT); await w(2200);
  await go('go');
  ok('これから（承諾済み）のカードに「完了報告をする」', !!(await v.$(card('Q1')+' [data-rep]')));
  ok('カードのボタンは塗りつぶし（目立つ）', await v.$eval(card('Q1')+' button.done',x=>getComputedStyle(x).color==='rgb(255, 255, 255)'));
  ok('早く終わったときの案内', (await v.textContent(card('Q1'))).includes('作業日より早く終わったとき'));
  ok('作業中のカードにも（今までどおり）', !!(await v.$(card('Q4')+' [data-rep]')));
  ok('仮の予定には出さない', !!(await v.$(card('Q3')))&&!(await v.$(card('Q3')+' [data-rep]')));
  await go('ans');
  ok('承諾前（発注書の承諾待ち）には出さない', !!(await v.$(card('Q2')))&&!(await v.$(card('Q2')+' [data-rep]')));
  await v.click(card('Q2')+' [data-info]').catch(()=>{}); await w(1200);
  ok('承諾前の詳細にも出さない', !(await v.$('#docBody [data-rep]')));
  await v.click('#docClose'); await w();
  await go('go');
  await v.click(card('Q1')+' [data-info]'); await w(1200);
  ok('詳細の中に「完了報告をする」', (await v.textContent('#docBody [data-rep]'))==='完了報告をする');
  await v.click('#docBody [data-rep]'); await w(800);
  ok('押すと詳細が閉じて、完了報告の窓が開く', await v.$eval('#docm',x=>x.hidden)&&!(await v.$eval('#rm',x=>x.hidden))&&(await v.textContent('#rProp')).includes('見本これから 201'));
  await v.fill('#rNote','予定より早く終わりました'); await v.click('#rSend'); await w(1800);
  const r=(await q("select st,note from reports where proc_id='Q1'"))[0];
  ok('完了報告が会社に届く', !!r&&r.st==='報告済'&&r.note.includes('早く終わりました'), r);
  await go('rep');
  ok('報告のタブに移る', !!(await v.$(card('Q1'))));
  await v.click(card('Q1')+' [data-info]'); await w(1200);
  ok('報告したあとの詳細は「確認待ち」の文字（ボタンは出さない）', (await v.textContent('#docBody')).includes('完了報告済み（会社の確認待ち）')&&!(await v.$('#docBody [data-rep]')));
  await v.click('#docClose'); await w();
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ぜんぶ OK':'NG あり'); await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();
