// 手で先に立てた案件と、あとから届いた依頼元の発注書：書き方が違っても候補に出す・見つからなくても勝手に「新しい案件」を選ばない（./reset.sh のあとに node tenki.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  // 手で先に立てた案件（書き方がそれぞれ少し違う）
  await q(`insert into cases(id,client,prop,kind,st,live,sales) values
    ('TK1','見本不動産','見本タワー MASTER''S VILLA 1203','清掃のみ','受付',true,0),
    ('TK2','見本不動産','見本ガーデン 507','清掃のみ','受付',true,0),
    ('TK3','見本不動産','見本コート 302号室','清掃のみ','現調済',true,0),
    ('TK4','見本不動産','見本レジデンス 405','清掃のみ','完工',true,0),
    ('TK5','見本不動産','見本レジデンス 406','清掃のみ','完工',true,0),
    ('TK6','ほかの会社','見本ヒルズ 101','清掃のみ','完工',true,0)`);
  await q("update cases set done=current_date-10 where id in ('TK4','TK6')");
  await q("update cases set done=current_date-200 where id='TK5'");
  await q(`insert into inbox(key,client,prop,room,net) values
    ('IK1','見本不動産','見本タワー ＭＡＳＴＥＲ’Ｓ ＶＩＬＬＡ','1203',100000),
    ('IK2','見本不動産','見本ガーデン ＥＡＳＴ','507',90000),
    ('IK3','見本不動産','見本コート','302',80000),
    ('IK4','見本不動産','見本レジデンス','405',70000),
    ('IK5','見本不動産','見本ヒルズ','101',60000),
    ('IK6','見本不動産','見本レジデンス','406',50000)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(400);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  const n0=(await one("select count(*)::int n from cases")).n;
  await p.click('#impInbox'); await w();
  const cards=await p.$$eval('.ibx',a=>a.map(x=>({t:x.querySelector('.ibh').textContent.replace(/\s+/g,' '),v:x.querySelector('.ibsel').value,
    opts:[...x.querySelectorAll('.ibsel option')].filter(o=>!o.closest('optgroup')).map(o=>o.value), txt:[...x.querySelectorAll('.ibsel option')].map(o=>o.textContent).join('|')})));
  const by=k=>cards.find(x=>x.t.includes(k));
  const c1=by('ＭＡＳＴＥＲ')||by('MASTER');
  ok('記号の違い（’ と \'）だけなら同じ物件：手で立てた案件を最初から選んである', c1&&c1.v==='m:TK1'&&c1.t.includes('同じ物件の案件がある'), c1);
  const c3=by('見本コート');
  ok('「号室」の有る無しだけなら同じ物件：最初から選んである', c3&&c3.v==='m:TK3', c3);
  const c2=by('見本ガーデン');
  ok('手で略して立てた案件（部屋番号が同じ・名前の頭が同じ）：候補に出すが、最初からは選ばない', c2&&c2.v===''&&c2.opts.indexOf('m:TK2')>=0&&c2.txt.includes('名前が近い'), c2);
  const c4=by('見本レジデンス 405');
  ok('先に完工にした案件（10日前）も候補に出す。「完工にした案件」と分かり、最初からは選ばない', c4&&c4.v===''&&c4.opts.indexOf('m:TK4')>=0&&c4.t.includes('完工にした案件に、同じ物件がある')&&c4.txt.includes('※完工にした案件')&&!c4.txt.includes('完工にした案件　※名前が近い'), c4);
  const c6=by('見本レジデンス 406');
  ok('ずっと前（200日前）に完工した案件は候補に出さない', c6&&c6.opts.indexOf('m:TK5')<0, c6);
  const c5=by('見本ヒルズ');
  ok('ほかの会社の完工した案件は候補に出さない。見つからないときも「新しい案件」を最初から選ばない', c5&&c5.opts.indexOf('m:TK6')<0&&c5.v===''&&c5.t.includes('手で立てた案件が無いか確かめてください')&&c5.txt.includes('ほかの案件から選ぶ'), c5);
  ok('選んでいないものがあっても、選んだ分は取り込める（選んでいないものは残すと出る）', (await T('#ibsum')).includes('まだ選んでいないもの')&&(await T('#ibsum')).includes('残しておきます')&&!(await p.$eval('#askYes',x=>x.disabled)));
  await p.screenshot({path:__dirname+'/tenki1.png'});
  // 選ぶ：略した案件にくっつける・完工した案件にくっつける・見つからないものは新しい案件・残りはあとで
  for(const [k,v] of [['見本ガーデン','m:TK2'],['見本レジデンス 405','m:TK4'],['見本ヒルズ','new'],['見本レジデンス 406','later']]){
    const i=cards.indexOf(by(k)); await p.selectOption(`.ibx[data-i="${i}"] .ibsel`,v); }
  await w();
  ok('全部選ぶと取り込める', !(await p.$eval('#askYes',x=>x.disabled)));
  await p.click('#askYes'); await saved();
  const r=await q("select id,recv,sales,st from cases where id in ('TK1','TK2','TK3','TK4') order by id");
  ok('手で立てた案件にくっつき、受注額が入る（完工にした案件は状態をそのまま）', r[0].recv==='IK1'&&r[1].recv==='IK2'&&r[1].sales===90000&&r[2].recv==='IK3'&&r[3].recv==='IK4'&&r[3].st==='完工'&&r[3].sales===70000, r);
  const n1=(await one("select count(*)::int n from cases")).n;
  ok('新しくできたのは「新しい案件として作る」を選んだ1件だけ（同じ部屋が2つできない）', n1===n0+1&&!!(await one("select id from cases where recv='IK5'")), {n0,n1});
  // 逆の順番：届いた依頼があるのに手で立てようとすると、書き方が違っても知らせる
  await p.evaluate(()=>{ DB.skip=DB.skip||{}; }); 
  const lk=await p.evaluate(()=>[lkey('見本タワー MASTER\'S VILLA 1203')===lkey('見本タワー ＭＡＳＴＥＲ’Ｓ ＶＩＬＬＡ 1203'), lkey('見本コート 302号室')===lkey('見本コート 302'), propNear('見本ガーデン 507','見本ガーデン ＥＡＳＴ 507'), propNear('見本ガーデン 507','見本パーク 507'), propNear('見本ガーデン 507','見本ガーデン 508')]);
  ok('見分け方：記号・号室は同じ扱い／略しは近い／部屋番号や名前の違うものは別', lk[0]&&lk[1]&&lk[2]===2&&lk[3]===0&&lk[4]===0, lk);
  // 使い始めの日より前の案件を隠していても、それに付いている発注書は「届いている」に数えない
  await q(`insert into settings(org,key,value) values ('hq','vendor_from',to_jsonb(to_char(current_date+1,'YYYY-MM-DD'))) on conflict (org,key) do update set value=excluded.value`);
  await p.reload(); await p.waitForTimeout(2500);
  const bar=await T('.selbar');
  ok('使い始めの日より前の案件を隠していても、くっつけ済みの発注書は数えない（残りの「あとで」1件だけ）', bar.includes('依頼元の発注書が 1件 届いている'), bar);
  // 使い始めの日より前に届いた依頼は、帯と確かめの窓に出さない（消さない）。使い始めの日を変えれば戻る
  await q("update inbox set recv_date=current_date-1");
  await q(`update settings set value=to_jsonb(to_char(current_date,'YYYY-MM-DD')) where key='vendor_from'`);
  await p.reload(); await p.waitForTimeout(2500);
  const bar2=await T('.selbar');
  ok('使い始めの日より前に届いた依頼は「届いている」に出さず、出していない数だけ灰色で知らせる', !(await p.$('#impInbox'))&&bar2.includes('未取り込みなし')&&bar2.includes('より前に届いた 1件は出していません'), bar2);
  ok('データは消えていない', (await one("select count(*)::int n from inbox where key='IK6'")).n===1);
  await q("delete from settings where key='vendor_from'"); await p.reload(); await p.waitForTimeout(2500);
  ok('使い始めの日を外すと、また出る', (await T('.selbar')).includes('依頼元の発注書が 1件 届いている'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();
