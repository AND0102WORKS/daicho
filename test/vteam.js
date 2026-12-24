// 協力業者の「使えるチーム」：本部が付けたチームの人にだけ、その業者が見えて発注先に選べる。
// DB の行ごとの決まり・一覧・まとめて決める窓・業者のページ・登録と申請の窓・発注先の候補・予定表（./reset.sh のあとに node vteam.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const BB='00000000-0000-0000-0000-0000000000bb', HV='00000000-0000-0000-0000-0000000000ee';
  await q("insert into auth.users(id,email) values ($1,'b@example.com'),($2,'v@example.com') on conflict do nothing",[BB,HV]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'",[BB]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'v@example.com','本部見る人','hq','viewer') on conflict (id) do update set org='hq',role='viewer'",[HV]);
  await q("delete from vendors where id not in ('V1','V2')");
  await q("insert into vendors(id,name,type,def_kind,active,sched,taxable,teams) values ('VA','Aだけ内装','外注','内装',true,true,true,'fc_a'),('VB','B設備','外注','設備',true,true,true,'fc_b'),('VAB','AB内装','外注','内装',true,false,true,'fc_a,fc_b'),('VX','共通資材','経費','',true,false,true,'*'),('VN','未定クリーン','外注','清掃',true,false,false,''),('VO','前に頼んだ塗装','外注','内装',true,false,false,'fc_a')");
  await q("insert into prices(id,org,name,kind,unit,price,who) values ('PRA','hq','Aの単価','内装','㎡',900,'Aだけ内装'),('PRB','hq','Bの単価','設備','式',5000,'B設備'),('PRN','hq','共通の単価','内装','㎡',800,''),('PRF','hq','名簿に無い人の単価','内装','㎡',700,'だれか')");
  await q("insert into cases(id,org,client,prop,kind,st,live,ord,sales) values ('C9001','fc_b','','Bハイツ 101','清掃・修繕','受注',true,'未',50000)");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('P9001','fc_b','C9001','内装','前に頼んだ塗装',current_date,10000)");
  const as=async(uid,sql)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); const r=await q(sql); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };
  const ids=r=>Array.isArray(r)?r.map(x=>x.id).sort().join():JSON.stringify(r);

  // ---- DB
  let r=await as(BB,'select id from vendors'); ok('DB：B の人は、B に付いた業者・全チームの業者・もう頼んだことのある業者だけ読める', ids(r)==='VAB,VB,VO,VX', r);
  r=await as(HV,'select id from vendors'); ok('DB：本部の人（閲覧だけ）は全部読める', r.length===8, r);
  r=await as(BB,"select id from prices where id in ('PRA','PRB','PRN','PRF')"); ok('DB：見えない業者の単価は読めない（業者の無い単価・名簿に無い名前は読める）', ids(r)==='PRB,PRF,PRN', r);
  r=await as(BB,"update vendors set teams='fc_b' where id='VAB' returning id"); ok('DB：チームの人は、使えるチームを変えられない', Array.isArray(r)&&r.length===0, r);

  // 休み：自分のチームで使える業者の分だけ
  await q("update vendors set sched_org=case id when 'VA' then 'fc_a' when 'VB' then 'fc_b' else '' end");
  await q("insert into days_off(org,who,month,days) values ('hq','Aだけ内装',to_char(current_date,'YYYY-MM'),'{3}'),('hq','B設備',to_char(current_date,'YYYY-MM'),'{5,6}')");
  r=await as(BB,'select who as id from days_off'); ok('DB：B の人は、B で使える職人の休みだけ読める', ids(r)==='B設備', r);
  const up=w=>`insert into days_off(org,who,month,days) values ('hq','${w}',to_char(current_date,'YYYY-MM'),'{9}') on conflict (org,who,month) do update set days=excluded.days returning who`;
  r=await as(BB,up('B設備')); ok('DB：B の人は、B が予定を管理する職人の休みを直せる', r.length===1, r);
  r=await as(BB,up('AB内装')); ok('DB：B で使えても、B が管理していない職人の休みは入れられない', !!r.err, r);
  const set=(o,a,d)=>`select vendor_sched_set('${o}','{${a}}','{${d}}')`, st=async(uid,sql,id)=>{ await q('begin'); try{ await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); await q(sql); await q('reset role'); const x=await one('select sched,sched_org from vendors where id=$1',[id]); await q('rollback'); return x.sched+':'+x.sched_org; }catch(e){ await q('rollback'); return 'ERR '+e.message; } };
  r=await st(BB,set('fc_b','VAB',''),'VAB'); ok('DB：B の人は、だれも管理していない職人を選べる', r==='true:fc_b', r);
  r=await st(BB,set('fc_b','','VB'),'VB'); ok('DB：B の人は、自分のチームの管理を外せる', r==='false:', r);
  r=await st(BB,set('fc_a','VAB',''),'VAB'); ok('DB：B の人は、よそのチームの分は選べない', r.startsWith('ERR'), r);
  r=await st(BB,set('fc_b','VA',''),'VA'); ok('DB：ほかのチームが管理している職人は選べない（1人に1チーム）', /ほかのチーム/.test(r), r);
  r=await st(BB,set('fc_b','','VA'),'VA'); ok('DB：ほかのチームの管理は外せない', r==='true:fc_a', r);
  r=await st(BB,set('fc_b','VN',''),'VN'); ok('DB：自分のチームで使えない業者は選べない', /使えない/.test(r), r);
  r=await st(HV,set('fc_b','VAB',''),'VAB'); ok('DB：見るだけの人は選べない', r.startsWith('ERR'), r);
  r=await as(BB,up('Aだけ内装')); ok('DB：B の人は、よその職人の休みは直せない', !!r.err, r);



  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const mk=async(me,org)=>{ const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2}); await p.addInitScript(([m,o])=>{ if(m)window.__FAKEME=m; if(o&&!localStorage.getItem('aw-org'))localStorage.setItem('aw-org',o); },[me,org]); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept());
    await p.goto('http://localhost:8787/'); await p.waitForTimeout(1700); return p; };
  const toV=async p=>{ await p.click('#tabs [data-t="vendor"]'); await p.waitForTimeout(500); if(await p.$('#vpBack')){ await p.click('#vpBack'); await p.waitForTimeout(400); } };
  const names=p=>p.$$eval('#main tr.vrow',a=>a.map(x=>x.dataset.vn).sort().join());
  const T=(p,s)=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));

  // ---- チームの人
  const s=await mk({id:BB,role:'staff',org:'fc_b',name:'B太郎',fin:false}); await toV(s);
  ok('B の人の一覧：B に付いた業者だけ', (await names(s))===['AB内装','B設備','共通資材'].sort().join(), await names(s));
  ok('B の人：上の件数も自分の分だけ', (await T(s,'#main .kpi .k b'))==='3');
  ok('B の人：使えるチームの列・決める窓・招待するは出ない', !(await T(s,'#main')).includes('使えるチーム')&&!(await s.$('#vTeamSet'))&&!(await s.$('[data-vinvite]')));
  await s.screenshot({path:__dirname+'/vteam1.png'});
  await s.click('#main tr.vrow'); await s.waitForTimeout(500);
  ok('B の人：業者のページに「業者ページを見る」「リンクを作り直す」「招待する」は出ない', !(await s.$('[data-vinvite]'))&&!(await s.$('[data-vreset]'))&&!(await T(s,'#main')).includes('業者ページを見る'));
  // 業者のページは見るだけ
  const inputs=()=>s.$$eval('#main .cpbody input,#main .cpbody select,#main .cpbody textarea',a=>a.length);
  await q("update vendors set phone='03-1111-2222',contact='緑川' where id='VB'");
  await s.reload(); await s.waitForTimeout(1700); await toV(s); await s.click('tr[data-vn="B設備"]'); await s.waitForTimeout(500);
  let bt=await T(s,'#main');
  ok('B の人：業者のページは文字だけ（電話・担当者が読めて、入力欄が無い）', (await inputs())===0&&bt.includes('03-1111-2222')&&bt.includes('緑川'), bt.slice(0,300));
  ok('B の人：名前を変える・使用停止・削除が出ず、「本部に連絡」と出る', !(await s.$('#vRename,[data-vactive],[data-delv],[data-vkmain]'))&&bt.includes('直したいときは本部に連絡'));
  await s.screenshot({path:__dirname+'/vteam6.png'});
  for(const x of ['手配中の現場','支払','単価','休み']){ await s.click(`[data-vptab="${x}"]`); await s.waitForTimeout(250); if((await inputs())||(await s.$('.cpbody [data-mtab]')))ok('B の人：'+x+'のタブに直す物が残っている',false); }
  // 業者の変更が画面の中で起きても、ほかの入力は保存される
  await s.evaluate(()=>{ vendorOf('B設備').phone='999'; DB.clients.unshift({id:'CLT1',name:'Bの新しい顧客',full:'',method:'弊社仕様',close:31,site:30,mail:'',note:'',src:'手で追加',tpls:[]}); save(); }); await s.waitForTimeout(1500);
  r=[(await one("select phone from vendors where id='VB'")).phone,(await one("select org from clients where id='CLT1'")||{}).org,await s.evaluate(()=>dbState)];
  ok('B の人：業者の変更は送らず、顧客などほかの入力は保存される', r[0]==='03-1111-2222'&&r[1]==='fc_b'&&r[2].startsWith('保存した'), r);
  r=await s.evaluate(()=>{ const d=document.createElement('select'); d.innerHTML=vendorSel(''); const o=[...d.options].map(x=>x.value).filter(Boolean).sort().join(); d.innerHTML=vendorSel('前に頼んだ塗装'); return {o,v:d.value,g:d.selectedOptions[0].parentNode.label,sen:SEN.slice().join(),kinds:avKinds().join()}; });
  ok('B の人：発注先の候補は B に付いた業者だけ', r.o===['AB内装','B設備','共通資材'].sort().join(), r);
  ok('前に頼んだ業者が入っている工程は、名前がそのまま残る（（未定）に化けない）', r.v==='前に頼んだ塗装'&&r.g==='このチームに付いていない', r);
  ok('手配ボードにいつも出る人も、B に付いた人だけ', r.sen==='B設備', r);
  ok('免税などの条件は、付いていない業者でも正しいまま', await s.evaluate(()=>vendorTaxable('前に頼んだ塗装')===false));
  // 手配ボード：予定を管理する職人をチームが選ぶ（1人の職人に1つのチーム）
  await s.click('#tabs [data-t="board"]'); await s.waitForTimeout(500);
  const rows=pg=>pg.$$eval('table.bd tbody th.nm',a=>a.map(x=>x.firstChild.textContent));
  ok('手配ボード：B が予定を管理する人と、B の現場がある人だけ', (await rows(s)).join()==='B設備,前に頼んだ塗装', await rows(s));
  await s.click('#watchBtn'); await s.waitForTimeout(300);
  ok('選ぶ窓：B で使える業者だけ並ぶ', (await s.$$eval('[data-wt]',a=>a.map(x=>x.dataset.wt).sort().join()))==='VAB,VB,VX');
  await s.check('[data-wt="VAB"] input'); await s.screenshot({path:__dirname+'/vteam7.png'}); await s.click('#askYes'); await s.waitForTimeout(900);
  ok('選ぶと、手配ボードにその職人が出る', (await rows(s)).slice().sort().join()===['AB内装','B設備','前に頼んだ塗装'].sort().join(), await rows(s));
  await s.click('[data-off="AB内装"]'); await s.fill('#offT','7,14'); await s.click('#askYes'); await s.waitForTimeout(1500);
  ok('選んだ職人の休みを、B の人が入れられる', JSON.stringify((await one("select days from days_off where who='AB内装' and org='hq'")||{}).days)==='[7,14]');
  await s.screenshot({path:__dirname+'/vteam8.png'});
  await s.reload(); await s.waitForTimeout(1700); await s.click('#tabs [data-t="board"]'); await s.waitForTimeout(500);
  ok('開き直しても、選んだ人と休みが残る', (await rows(s)).indexOf('AB内装')>=0&&(await T(s,'table.bd')).includes('休み2日'));
  await s.evaluate(()=>{ tab='case'; cpCase='C9001'; cpTab='見積・発注'; render(); });

  // ---- 本部の人
  const p=await mk(null,'hq'); await toV(p);
  ok('本部：全部見える・使えるチームの列', (await names(p)).split(',').length===8&&(await T(p,'#main thead')).includes('使えるチーム'));
  ok('本部：印（全チーム／A・B／本部だけ）', (await T(p,'tr[data-vn="共通資材"]')).includes('全チーム')&&(await T(p,'tr[data-vn="AB内装"]')).includes('Aチーム Bチーム')&&(await T(p,'tr[data-vn="未定クリーン"]')).includes('本部だけ'));
  await p.screenshot({path:__dirname+'/vteam2.png'});
  await p.click('#vTeamSet'); await p.waitForTimeout(300);
  await p.check('[data-vtid="VN"] [data-vteam="fc_b"]'); await p.check('[data-vtid="VA"] [data-vteam="*"]');
  ok('窓：「全チーム」を入れると、ほかのチェックも入って固まる', await p.$eval('[data-vtid="VA"] [data-vteam="fc_c"]',e=>e.checked&&e.disabled));
  await p.uncheck('[data-vtid="VA"] [data-vteam="*"]');
  ok('窓：外すと、前のチェックに戻る', await p.$eval('[data-vtid="VA"]',e=>[...e.querySelectorAll('[data-vteam]')].filter(x=>x.checked).map(x=>x.dataset.vteam).join())==='fc_a');
  await p.fill('#vtQ','未定'); await p.waitForTimeout(100);
  ok('窓：名前で絞れる', (await p.$$eval('[data-vtid]',a=>a.filter(x=>x.style.display!=='none').length))===1);
  await p.fill('#vtQ',''); await p.screenshot({path:__dirname+'/vteam3.png'});
  await q("update vendors set phone='03-0000-0000' where id='VB'");
  await p.click('#askYes'); await p.waitForTimeout(1500);
  r=await q("select id,teams from vendors where id in ('VN','VA','VAB','VX') order by id"); ok('窓：保存すると、変えた業者だけ変わる', r.map(x=>x.id+':'+x.teams).join(' ')==='VA:fc_a VAB:fc_a,fc_b VN:fc_b VX:*', r);
  await p.click('#tabs [data-t="board"]'); await p.waitForTimeout(500);
  ok('本部の手配ボード：選ぶボタンは出ず、全チームの職人がチームの順に並ぶ', !(await p.$('#watchBtn'))&&(await rows(p)).filter(x=>['Aだけ内装','AB内装','B設備'].includes(x)).join()==='Aだけ内装,AB内装,B設備', await rows(p));
  const tg=()=>p.$$eval('table.bd tbody th.nm',a=>a.map(x=>x.firstChild.textContent+':'+((x.querySelector(':scope > .st')||{}).textContent||'')).join());
  ok('本部の手配ボード：名前の横に、管理するチームの印', (await tg()).includes('Aだけ内装:A')&&(await tg()).includes('AB内装:B')&&(await tg()).includes('B設備:B'), await tg());
  await p.screenshot({path:__dirname+'/vteam9.png'});
  { // 本部の人が A に切り替えて選ぶ窓を開くと、B が管理中の人は選べない
    const a=await mk(null,'fc_a'); await a.click('#tabs [data-t="board"]'); await a.waitForTimeout(400); await a.click('#watchBtn'); await a.waitForTimeout(300);
    ok('選ぶ窓：ほかのチームが管理中の人は選べず、チーム名が出る', await a.$eval('[data-wt="VAB"]',x=>x.querySelector('input').disabled&&!x.querySelector('input').checked&&x.textContent.includes('Bチームが管理中')));
    ok('選ぶ窓：自分のチームの人は、チェック済み', await a.$eval('[data-wt="VA"] input',x=>x.checked&&!x.disabled));
    await a.uncheck('[data-wt="VA"] input'); await a.click('#askYes'); await a.waitForTimeout(900);
    r=await one("select sched,sched_org from vendors where id='VA'"); ok('外して保存すると、だれも管理していない人になる', r.sched===false&&r.sched_org==='', r);
    ok('A の画面：エラーなし', !a.errs.length, a.errs); await a.close(); }
  await p.reload(); await p.waitForTimeout(1700); await toV(p); await p.click('tr[data-vn="Aだけ内装"] [data-vpage], tr[data-vn="Aだけ内装"] td'); await p.waitForTimeout(500);
  const so='[data-vf="schedOrg"]'; ok('業者のページ：予定を管理するチームは、使えるチームからだけ選べる', (await p.$$eval(so+' option',a=>a.map(x=>x.value).join()))===',hq,fc_a', await p.$$eval(so+' option',a=>a.map(x=>x.value).join()));
  await p.selectOption(so,'fc_a'); await p.waitForTimeout(1200); r=await one("select sched,sched_org from vendors where id='VA'"); ok('業者のページで選んでも保存される', r.sched===true&&r.sched_org==='fc_a', r);
  await p.uncheck('.vtbox [data-vteam="fc_a"]'); await p.waitForTimeout(1200); r=await one("select sched,sched_org,teams from vendors where id='VA'"); ok('使えるチームから外すと、予定の管理も外れる', r.sched===false&&r.sched_org===''&&r.teams==='', r);
  await q("update vendors set sched=true,sched_org='fc_a',teams='fc_a' where id='VA'"); await p.reload(); await p.waitForTimeout(1700);
  await toV(p);
  // 業者のページ
  await p.click('tr[data-vn="未定クリーン"]'); await p.waitForTimeout(500);
  await p.check('.vtbox [data-vteam="fc_c"]'); await p.waitForTimeout(1500);
  ok('業者のページでも変えられる', (await one("select teams from vendors where id='VN'")).teams==='fc_b,fc_c');
  await p.screenshot({path:__dirname+'/vteam4.png'});
  await p.fill('[data-vf="phone"]','03-9999-0000'); await p.press('[data-vf="phone"]','Tab'); await p.waitForTimeout(1500);
  ok('本部の管理者：今までどおり業者のページで直せる', (await one("select phone from vendors where id='VN'")).phone==='03-9999-0000'&&!!(await p.$('#vRename'))&&!!(await p.$('[data-vactive]')));
  await p.click('#vpBack'); await p.waitForTimeout(400);
  // B に切り替え
  await p.click('#orgBtn'); await p.waitForTimeout(250); await p.click('[data-orgsw="fc_b"]'); await p.waitForTimeout(1900); await toV(p);
  ok('本部の人も、左上を B にすると B の業者だけ', (await names(p))===['AB内装','B設備','共通資材','未定クリーン'].sort().join(), await names(p));
  await p.click('#vAdd'); await p.waitForTimeout(300);
  ok('登録の窓：見ているチームにチェックが入っている', await p.$eval('.ask .vtbox',e=>[...e.querySelectorAll('[data-vteam]')].filter(x=>x.checked).map(x=>x.dataset.vteam).join())==='fc_b');
  await p.fill('#vaName','B新人'); await p.click('#askYes'); await p.waitForTimeout(1500);
  ok('登録：付けたチームで入る', (await one("select teams from vendors where name='B新人'")||{}).teams==='fc_b');
  ok('B を見て保存しても、ほかの業者は消えない', (await one("select count(*)::int n from vendors")).n===9);
  // 登録済みの業者を、チームが申請した（チームの人には見えないので申請できる）→ 本部が足すだけ
  await q("insert into vendor_requests(id,org,name,kind,by_name) values ('VR1','fc_b','Aだけ内装','内装','B太郎')");
  await p.reload(); await p.waitForTimeout(1700); await toV(p); await p.click('[data-vreqsee="VR1"]'); await p.waitForTimeout(300);
  await p.screenshot({path:__dirname+'/vteam5.png'});
  await p.click('#vsDup'); await p.waitForTimeout(1800);
  r=await one("select v.teams,r.st,r.vendor_id from vendors v, vendor_requests r where v.id='VA' and r.id='VR1'"); ok('登録済みの業者の申請：「Bチームで使えるようにする」で、チームが足されて承認になる', r.teams==='fc_a,fc_b'&&r.st==='承認'&&r.vendor_id==='VA', r);
  // 新しい業者の申請
  await q("insert into vendor_requests(id,org,name,kind,by_name) values ('VR2','fc_c','C塗装','内装','C花子')");
  await p.reload(); await p.waitForTimeout(1700); await toV(p); await p.click('[data-vreqsee="VR2"]'); await p.waitForTimeout(300); await p.click('#askYes'); await p.waitForTimeout(2000);
  ok('新しい業者の申請を承認すると、申請したチームに付く', (await one("select teams from vendors where name='C塗装'")||{}).teams==='fc_c');
  // 全チーム：見るだけ
  await p.click('#orgBtn'); await p.waitForTimeout(250); await p.click('[data-orgsw="*"]'); await p.waitForTimeout(1900); await toV(p);
  ok('全チーム：全部見えて、決める窓は押せない', (await names(p)).split(',').length===10&&await p.$eval('#vTeamSet',e=>e.disabled));
  // チームが1つだけの会社
  await q("update orgs set active=false where id<>'hq'"); await p.evaluate(()=>localStorage.setItem('aw-org','hq')); await p.reload(); await p.waitForTimeout(1700); await toV(p);
  ok('チームが1つだけの会社：列も窓も出ず、業者は全部見える', !(await p.$('#vTeamSet'))&&!(await T(p,'#main')).includes('使えるチーム')&&(await names(p)).split(',').length===10);
  ok('画面のエラーなし', s.errs.length===0&&p.errs.length===0, s.errs.concat(p.errs));
  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})().catch(e=>{ console.error('NG  途中で止まった',e.message); process.exit(1); });
