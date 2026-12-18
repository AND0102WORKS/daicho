// 発注の原価の呼び出し：単価の欄を押すと候補（単価表 → 前回の単価 → 実行予算）／職種の見出しで「単価を入れる」／候補から単価表に登録（./reset.sh のあとに node yobidashi.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const vs=await q("select name from vendors where active is not false order by id limit 2"); const VA=vs[0].name, VB=vs[1].name;
  await q("insert into cases(id,client,prop,st) select 'C9001',client,'前の現場 101',st from cases where id='C1302'"); const oc='C9001';   // 前に発注した案件
  await q("update cases set sales_rep='hq' where id='C1302'");
  await q("delete from lines where case_id in ('C1302',$1)",[oc]); await q("delete from prices");
  // 前の発注：VA に ルームクリーニング 18,000（送付済）・エアコン洗浄 5,500、VB に ルームクリーニング 19,000、下書きの発注（数えない）に 1,000
  await q("insert into orders(id,no,case_id,who,kind,st,start_date) values ('OH1','AW-T1',$1,$2,'清掃','送付済',current_date-20),('OH2','AW-T2',$1,$3,'清掃','完了',current_date-40),('OH3','AW-T3',$1,$2,'清掃','下書き',current_date-1)",[oc,VA,VB]);
  await q(`insert into lines(id,case_id,no,name,qty,unit,sell,price,kind,who,order_id) values
    ('H1',$1,1,'ルームクリーニング',1,'式',30000,18000,'清掃',$2,'OH1'),('H2',$1,2,'エアコン洗浄',2,'台',9000,5500,'清掃',$2,'OH1'),
    ('H3',$1,3,'ルームクリーニング',1,'式',30000,19000,'清掃',$3,'OH2'),('H4',$1,4,'ルームクリーニング',1,'式',30000,1000,'清掃',$2,'OH3')`,[oc,VA,VB]);
  // 今の案件：見積のときの原価（実行予算）20,000。発注のタブの実際原価は空
  await q(`insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,budget,kind) values
    ('LA','C1302',1,'ルームクリーニング','全室',1,'式',30000,0,20000,'清掃'),('LB','C1302',2,'エアコン洗浄','',2,'台',9000,0,null,'清掃'),
    ('LC','C1302',3,'浴室 防カビコート','浴室',1,'式',8000,0,null,'清掃'),('LD','C1302',4,'網戸張替','洋室',1,'枚',4000,0,null,'清掃')`);
  await q("insert into prices(id,name,unit,sell,price,who) values ('PRX','網戸張替','枚',4000,2500,'')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1540,height:840},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1700), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const open=async()=>{ await p.evaluate(()=>{ tab='order'; oCase='C1302'; oMode='発注'; render(); }); await w(); };
  const pr=id=>`tr[data-l="${id}"] input[data-lf="price"]`;
  const price=async id=>+(await one("select price from lines where id=$1",[id])).price;
  await open();
  // ① 単価の欄を押すと候補が出る（発注先を選ぶ前：前回の単価は新しい順）
  await p.click(pr('LA')); await w();
  let s=await p.$$eval('.psug .pi',a=>a.map(x=>x.textContent.replace(/\s+/g,' ')));
  const bud=await p.$eval('.psug [data-pbud]',x=>x.textContent).catch(()=>'');
  ok('単価の欄を押すと窓が出る：履歴のタブに前に発注した2社の単価（新しい順）、下に「実行予算と同じ」。下書きの発注書の単価は出ない', s.length===2&&s[0].includes('18,000')&&s[1].includes('19,000')&&bud.includes('20,000')&&!s.join().includes('1,000単'), {s,bud});
  ok('タブは「弊社の発注の履歴」と「単価表」', (await T('.psug .ptb')).includes('弊社の発注の履歴')&&(await T('.psug .ptb')).includes('単価表'));
  await p.keyboard.press('Escape'); await w();
  ok('Esc で候補が消える', !(await p.$('.psug')));
  // 発注先を選ぶと、その業者の前回が先頭に来る
  await p.selectOption('tr.ghead .gwho',VB); await w();
  await p.click(pr('LB')); await w(); await p.click(pr('LA')); await w();
  s=await p.$$eval('.psug .pi',a=>a.map(x=>x.textContent.replace(/\s+/g,' ')));
  ok('職種の見出しで発注先を選ぶと、その業者に前回発注した単価が先頭に来る', s[0].includes(VB)&&s[0].includes('19,000')&&s[1].includes('18,000'), s);
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await saved();
  ok('↓ と Enter で、先頭の候補（19,000）が入る', (await price('LA'))===19000, await price('LA'));
  ok('入れたあと、候補は消えている。知らせに「前回の単価」', !(await p.$('.psug'))&&(await T('body')).includes('前回の単価'));
  ok('実行予算は変わらない（20,000 のまま）', +(await one("select budget from lines where id='LA'")).budget===20000);
  // 単価表にある名称は「単価表」が先頭
  await p.click(pr('LD')); await w();
  s=await p.$$eval('.psug .pi',a=>a.map(x=>x.textContent.replace(/\s+/g,' ')));
  ok('履歴が無く単価表にある名称は、単価表のタブが開いて、その単価が出る', s.length>=1&&(await T('.psug .tb.on')).includes('単価表')&&s[0].includes('網戸張替')&&s[0].includes('2,500'), s);
  await p.click('.psug .pi'); await saved();
  ok('押すと入る', (await price('LD'))===2500);
  // 手で打てる（候補は邪魔しない）
  await p.click(pr('LC')); await w();
  ok('候補が1つも無い行は、窓に「履歴はまだ無い」', (await T('.psug .plist')).includes('まだ無い'));
  await p.fill(pr('LC'),'3300'); await p.press(pr('LC'),'Tab'); await saved();
  ok('手で打つこともできる', (await price('LC'))===3300);
  // 候補から単価表に登録
  await q("update lines set price=0 where id='LA'"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1400); await open();
  await p.selectOption('tr.ghead .gwho',VA); await w();
  await p.click(pr('LA')); await w();
  ok('前回の単価の横に「単価表に登録」', !!(await p.$('.psug [data-preg]')));
  await p.click('.psug [data-preg="0"]'); await saved();
  const np=await one("select * from prices where name='ルームクリーニング'");
  ok('押すと、その業者の単価として単価表に入り、行にも入る（設定を開かなくてよい）', !!np&&+np.price===18000&&np.who===VA&&(await price('LA'))===18000, np&&{p:np.price,w:np.who});
  // ② 職種の見出しの「単価を入れる」
  await q("update lines set price=0 where case_id='C1302'"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1400); await open();
  ok('職種の見出しに「単価を入れる（4行）」', (await T('[data-gprice]')).includes('単価を入れる（4行）'));
  await p.selectOption('tr.ghead .gwho',VA); await w();
  await p.click('[data-gprice]'); await saved();
  const g={a:await price('LA'),b:await price('LB'),c:await price('LC'),d:await price('LD')};
  ok('押すと：単価表にある行（ルームクリーニング 18,000・網戸 2,500）と、その業者の前回の単価（エアコン洗浄 5,500）が入る。どちらにも無い行は空のまま', g.a===18000&&g.b===5500&&g.c===0&&g.d===2500, g);
  ok('知らせに内訳（単価表から2行・前回の単価から1行・1行は手で入れる）', (t=>t.includes('単価表から 2行')&&t.includes('から 1行')&&t.includes('1行は無い'))(await T('body')));
  ok('見出しのボタンは「単価を入れる（1行）」になる', (await T('[data-gprice]')).includes('（1行）'));
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すで、入れる前に戻る', (await price('LA'))===0&&(await price('LB'))===0);
  // 発注先を選ばずに押す：単価表だけ
  await open(); await p.click('[data-gprice]'); await saved();
  ok('発注先を選ばずに押すと、単価表にある行だけ入る（前回の単価は使わない）', (await price('LD'))===2500&&(await price('LB'))===0, {d:await price('LD'),b:await price('LB')});
  // 実行予算の残り（下の帯・職種の見出し。打っている途中で変わる）
  await open();
  const zt=async()=>({box:await T('#zanBox'),g:await T('[data-gz]')});
  let z=await zt();
  ok('下の帯に：実行予算 22,500・使った 2,500・残り 20,000。職種の見出しにも残り', z.box.includes('22,500')&&z.box.includes('2,500')&&z.box.includes('20,000')&&z.g.includes('残り')&&z.g.includes('20,000'), z);
  await p.waitForTimeout(1500);   // 前の保存の描き直しが終わってから打つ
  await p.click(pr('LA')); await p.keyboard.press('Escape'); await p.fill(pr('LA'),''); await p.type(pr('LA'),'21000'); await p.waitForTimeout(200);
  z=await zt();
  ok('金額を打っている途中（欄を離れる前）に、残りがその場で変わる（−1,000・赤）。保存はまだ', z.box.includes('-1,000')&&!!(await p.$('#zanBox .zk.big.ng'))&&z.g.includes('-1,000')&&(await price('LA'))===0, z);
  await p.press(pr('LA'),'Tab'); await saved();
  z=await zt();
  ok('欄を離れて保存したあとも同じ数字。合計の行の差額とも同じ', (await price('LA'))===21000&&z.box.includes('-1,000')&&(await T('tr.sumrow')).includes('-1,000'), z);
  // 金額が入っている行でも、欄に入ると窓が出る（12/18 から）。Esc で消え、↓ でまた出る
  await p.click(pr('LD')); await w(); await p.click(pr('LA')); await w();
  ok('金額がすでに入っている行でも、欄に入ると窓が出る', !!(await p.$('.psug')));
  await p.keyboard.press('Escape'); await w();
  await p.keyboard.press('ArrowDown'); await w();
  ok('↓ キーを押すと窓がまた出る', !!(await p.$('.psug')));
  await p.keyboard.press('Escape'); await w();
  // ▾ のボタン・名称で探す・←→ でタブ・近い名称
  await p.click(`tr[data-l="LB"] [data-pick2]`); await w();
  ok('単価の横の ▾ を押すと窓が出る', !!(await p.$('.psug')));
  await p.fill('.psug .pq','クリーニング'); await w();
  s=await p.$$eval('.psug .pi',a=>a.map(x=>x.textContent.replace(/\s+/g,' ')));
  ok('名称で探すを書き換えると、その名称の履歴が出る（名称が違う行は印つき）', s.length>=2&&s.every(x=>x.includes('ルームクリーニング')), s);
  await p.click(pr('LB')); await w();
  const t0=await T('.psug .tb.on'); await p.keyboard.press('ArrowRight'); await w(); const t1=await T('.psug .tb.on');
  ok('← → でタブが切り替わる', t0!==t1, [t0,t1]);
  // スクロールしても閉じずに、欄についていく（12/19）
  await p.evaluate(()=>{ document.querySelectorAll('main,.main,#app,body').forEach(x=>x.style.paddingBottom='1500px'); });
  const y0=await p.$eval('.psug',x=>x.getBoundingClientRect().top), i0=await p.$eval(pr('LB'),x=>x.getBoundingClientRect().bottom);
  await p.evaluate(sel=>{ let e=document.querySelector(sel); while(e&&!(e.scrollHeight>e.clientHeight+10&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)))e=e.parentElement; (e||document.scrollingElement).scrollBy(0,120); },pr('LB')); await w();
  const y1=await p.$eval('.psug',x=>x.getBoundingClientRect().top).catch(()=>null), i1=await p.$eval(pr('LB'),x=>x.getBoundingClientRect().bottom);
  ok('ページをスクロールしても窓は閉じず、欄と一緒に動く', y1!==null&&i1!==i0&&Math.abs((y1-y0)-(i1-i0))<2, {y0,y1,i0,i1});
  await p.keyboard.press('Escape'); await w();
  ok('Esc で閉じる', !(await p.$('.psug')));
  // 見積のタブの予定原価にも同じ窓（12/18）：選ぶと予定原価（実行予算）が変わり、実際原価はそのまま
  await p.evaluate(()=>{ oMode='見積'; render(); }); await w();
  const la0=await one("select price,budget from lines where id='LA'");
  await p.click(pr('LA')); await w();
  ok('見積のタブでも、予定原価の欄に入ると窓が出る（下に「実行予算と同じ」は出ない）', !!(await p.$('.psug'))&&!(await p.$('.psug [data-pbud]')));
  const pk=await p.$eval('.psug .pi b',x=>+x.textContent.replace(/[^0-9]/g,''));
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await saved();
  const la1=await one("select price,budget from lines where id='LA'");
  ok('選ぶと予定原価（実行予算）に入り、実際原価は変わらない', +la1.budget===pk&&+la1.price===+la0.price, {la0,la1,pk});
  ok('知らせに「予定原価に入れた」', (await T('body')).includes('予定原価に入れた'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();
