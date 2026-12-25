/* ================= v4：Supabase が正。DB（メモリ）は画面用の写し =================
   方針：
   ・開くときに表を読んで DB を組み立てる。保存は「変わった行だけ upsert、消えた行は delete」。
   ・他の人の変更は Realtime（postgres_changes）で行単位に受け取り、その行だけ差し替える。
   ・合流・墓標・箱分け・採番ロックは無い（サーバー側で行単位に決まる）。
   ・列名と JS の項目名が違うものだけ MAP で変換する。 */
const M={seed:'db',cases:[],procs:[],clients:[],vendors:[],off:{},
  kensa:'',          /* AW検査の担当：発注先マスタで既定の工程区分が AW検査 の人（読み込み時に入る） */
  status:["受付","現調済","見積提出","受注","発注書送付","施工中","清掃済","完工","報告済","請求済"],
  senzoku:[],        /* 予定を管理する人：協力業者で「予定を管理する」に印のある人（手配ボードにいつも出る・休みを入れられる）。配列は同じものを使い回す */
  termNote:{},asof:'Supabase'};
const SB_URL='__SB_URL__', SB_KEY='__SB_KEY__';
let sb=null, SESSION=null, ME=null, ORG='hq';
/* ---- 所属（チーム）。本部の人は左上で見るチームを切り替える（'*'＝全チームを見るだけ）。チームの人は自分のチームだけ ----
   案件・工程・明細・発注・顧客・入金・支払・完了報告・請求書・アフター対応・材料は、見ているチームの分だけ読む。
   業者は、本部が「使えるチーム」に付けたチームだけ（vendors.teams）。単価表は全チーム共通（見えない業者の単価は出ない）。設定はチームに無ければ本部のものを使う。番号（発注番号・請求書の番号）は会社で1本 */
let ORGS=[];
const ORG_ALL='*', ORG_TBL={cases:1,procs:1,lines:1,orders:1,clients:1,receipts:1,reports:1,bills:1,afters:1,mats:1};   /* 業者への支払・業者の休み・振込先は会社で1つ（本部） */
const orgAll=()=>ORG===ORG_ALL;
const orgNew=()=>orgAll()?'hq':ORG;   /* 新しい行の所属 */
const orgOk=(t,r)=>!ORG_TBL[t]||orgAll()||!r||!r.org||r.org===ORG;
const orgList=()=>ORGS.filter(o=>o.active!==false).sort((a,b)=>(+a.sort||0)-(+b.sort||0)||String(a.id).localeCompare(String(b.id)));
const orgName=id=>id===ORG_ALL?'全チーム':((ORGS.find(o=>o.id===id)||{}).name||id||'');
const orgMulti=()=>orgList().length>1;   /* チームが1つだけの会社では、切り替えもチームの列も出さない */
/* 本部の人＝管理者と、本部の所属のスタッフ・閲覧だけの人。全チームが見える（DB の行ごとの決まりも同じ）。書けるのは管理者と本部のスタッフ */
const seesAll=()=>!!(ME&&(ME.role==='hq'||ME.org==='hq'));
const isHq=()=>!!(ME&&(ME.role==='hq'||(ME.role==='staff'&&ME.org==='hq')));
let orgPicked=true;   /* この端末で、見るチームを選んだことがあるか */
function orgPick(){ if(!ME)return 'hq'; orgPicked=true;
  if(!seesAll())return ME.org||'hq';
  let v=''; try{ v=localStorage.getItem('aw-org')||''; }catch(e){}
  if(v===ORG_ALL&&orgMulti())return v;
  if(v&&orgList().some(o=>o.id===v))return v;
  orgPicked=false; return ME.org||'hq'; }
function orgSwitch(id){ try{ localStorage.setItem('aw-org',id); }catch(e){} location.reload(); }
let DB=null, undoStack=[];
let reseeded=false;
const DEV=(()=>{ try{ let d=localStorage.getItem('aw-dev'); if(!d){ d='-'+Math.random().toString(36).slice(2,5); localStorage.setItem('aw-dev',d);} return d; }catch(e){ return '-'+Math.random().toString(36).slice(2,5); } })();
let dbState='', dbDirty=false, dbBusy=false, dbSaveTimer=null;
const AWLOG=(()=>{try{return JSON.parse(localStorage.getItem('aw-log')||'[]');}catch(e){return [];}})();
function alog(ev,x){ try{ AWLOG.push([new Date().toISOString().slice(5,19),DEV,ev,x==null?'':String(x).slice(0,160)]); while(AWLOG.length>80)AWLOG.shift(); localStorage.setItem('aw-log',JSON.stringify(AWLOG)); }catch(e){} }

/* ---- 表と JS 項目の対応 ---- */
const TABLES={
  cases: {cols:['id','org','client','prop','kind','st','live','ord','ord_by','sales','add_amt','bill','kisan','want','plan','plan_manual','done','keyx','warr','recv','case_no','src','memo','items','report','photo','addr','key_info','madori','est_amt','est_date','est_file','recv_add','prop_code','cancel_date','out_date','meet_date','meet_time','meet_kind','sales_rep','site_mgr','troubles','st_why','done_check','work_start','from_order','from_org','stop_at','stop_why','stop_by'],
          map:{rep:'sales_rep',mgr:'site_mgr',add:'add_amt',planManual:'plan_manual',caseNo:'case_no',ordBy:'ord_by',keyInfo:'key_info',estAmt:'est_amt',estDate:'est_date',estFile:'est_file',recvAdd:'recv_add',propCode:'prop_code',cancelDate:'cancel_date',outDate:'out_date',meetDate:'meet_date',meetTime:'meet_time',meetKind:'meet_kind',doneChk:'done_check',workStart:'work_start',fromOrder:'from_order',fromOrg:'from_org',stopAt:'stop_at',stopWhy:'stop_why',stopBy:'stop_by'}, dates:['kisan','want','plan','done','est_date','cancel_date','out_date','meet_date','work_start'], bools:['live','plan_manual'], ts:['stop_at']},
  procs: {cols:['id','org','case_id','kind','who','start_date','end_date','amt','month','prog','order_id','auto','memo','ask','ask_at','ask_prev'],
          map:{case:'case_id',date:'start_date',end:'end_date',order:'order_id',askAt:'ask_at',askPrev:'ask_prev'}, dates:['start_date','end_date'], bools:['auto'], ts:['ask_at']},
  lines: {cols:['id','org','case_id','no','name','spec','qty','unit','sell','price','kind','who','memo','cut','src','order_id','cost_qty','cost_unit','budget'],
          map:{case:'case_id',order:'order_id',cqty:'cost_qty',cunit:'cost_unit'}, dates:[], bools:['cut']},
  orders:{cols:['id','org','no','case_id','who','kind','start_date','end_date','due','naiyo','memo','st','sent','proc_id','taxable','token','to_org','cancel_info','talk_done_at'],
          map:{case:'case_id',start:'start_date',end:'end_date',proc:'proc_id',toOrg:'to_org',cancelInfo:'cancel_info',talkDone:'talk_done_at'}, dates:['start_date','end_date','due','sent'], bools:['taxable'], ts:['talk_done_at']},
  /* seen_at・first_seen_at（業者が業者ページを開いた日時）は DB が入れる。画面は読むだけ */
  vendors:{cols:['id','org','name','full_name','type','def_kind','inv','close_day','site','phone','email','taxable','kinds','active','src','contact','addr','invited_at','pay_m','pay_d','sched','bill_whole','pay_by','teams','sched_org'],
          map:{full:'full_name',defKind:'def_kind',close:'close_day',invitedAt:'invited_at',payM:'pay_m',payD:'pay_d',billWhole:'bill_whole',payBy:'pay_by',schedOrg:'sched_org'}, dates:[], bools:['active','taxable','sched','bill_whole'], ts:['invited_at']},
  clients:{cols:['id','org','name','full_name','mail','method','close_day','site','note','src','est_mode','contact','phone','addr','pay_m','pay_d','tpls','own','read_rule'],
          map:{full:'full_name',close:'close_day',estMode:'est_mode',payM:'pay_m',payD:'pay_d',readRule:'read_rule'}, dates:[], bools:['own']},
  prices:{cols:['id','org','name','alias','kind','unit','price','sell','who','client','memo'], map:{}, dates:[], bools:[]},
  /* 完了報告（業者ページから出る）。スタッフは承認・差し戻しだけ書く */
  reports:{cols:['id','org','proc_id','case_id','who','done_date','note','base','extra','extra_note','photos','st','reply','approved_at','invoice_id'],
          map:{proc:'proc_id',case:'case_id',done:'done_date',extraNote:'extra_note',approvedAt:'approved_at',invoiceId:'invoice_id'}, dates:['done_date'], bools:[], ts:['approved_at']},
  /* 業者の請求書（業者ページで発行）／支払明細書（台帳で発行） */
  invoices:{cols:['id','org','who','kind','month','period_from','period_to','items','subtotal','tax','total','taxable','inv','st','issued_at','confirmed_at','paid_date','acct'],
          map:{from:'period_from',to:'period_to',issuedAt:'issued_at',confirmedAt:'confirmed_at',paidDate:'paid_date'}, dates:['period_from','period_to','paid_date'], bools:['taxable'], ts:['issued_at','confirmed_at']},
  /* 顧客への請求書（台帳で作る）。作った時点の中身（items）を写して固定する */
  afters:{cols:['id','org','case_id','kind','note','recv_date','contact_date','due_date','st','done_date','rep','by','st_at'],
          map:{case:'case_id',recv:'recv_date',contact:'contact_date',due:'due_date',done:'done_date',stAt:'st_at'}, dates:['recv_date','contact_date','due_date','done_date','st_at'], bools:[]},
  /* 材料・経費（Amazon などで買う物）。明細の項目の子明細。line_id＝親の明細（空＝案件に直接）。budget＝見積のときの予定の単価、price＝実際に注文した単価 */
  mats:{cols:['id','org','case_id','line_id','name','shop','qty','unit','budget','price','bought_date','memo','ext_key','by'],
          map:{case:'case_id',line:'line_id',bought:'bought_date',ext:'ext_key'}, dates:['bought_date'], bools:[]},
  bills:{cols:['id','org','no','client','client_id','month','period_from','period_to','items','subtotal','tax','total','issued_date','due_date','st','paid_date','paid_amt','memo'],
          map:{clientId:'client_id',from:'period_from',to:'period_to',issued:'issued_date',due:'due_date',paidDate:'paid_date',paidAmt:'paid_amt'}, dates:['period_from','period_to','issued_date','due_date','paid_date'], bools:[]},
};
const REV={}; Object.keys(TABLES).forEach(t=>{ REV[t]={}; Object.entries(TABLES[t].map).forEach(([j,c])=>{REV[t][c]=j;}); });
/* 行（DBの列）→ JS のレコード */
function rowToRec(t,row){
  const T=TABLES[t], r={};
  if(t==='cases'&&row.created_at){ const d=new Date(row.created_at); if(!isNaN(d))r.made=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }   /* 案件を作った日（読むだけ。使い始めの日より前の案件を隠す） */
  if(t==='orders'&&row.created_at){ const d=new Date(row.created_at); if(!isNaN(d))r.made=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }   /* 作った日（読むだけ。アフター対応の発注かどうかを見る） */
  Object.keys(row).forEach(c=>{ if(c==='updated_at'||c==='created_at')return;   /* token は読むだけ（職人・業者のリンク用。書き戻さない） */
    let v=row[c]; const j=REV[t][c]||c;
    if(v===null||v===undefined) v=(T.bools.indexOf(c)>=0)?(c==='taxable'):'';   /* 課税区分が空なら課税として扱う */
    if(T.dates.indexOf(c)>=0&&v){ if(v instanceof Date) v=`${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`; else v=String(v).slice(0,10); }
    if(t==='lines'&&c==='cut') v=v?1:0;
    r[j]=v; });
  if(t==='vendors'||t==='clients'){ if(r.full==null)r.full=''; }
  return r;
}
/* JS のレコード → 行 */
function recToRow(t,rec){
  const T=TABLES[t], row={};
  T.cols.forEach(c=>{ const j=REV[t][c]||c; let v=rec[j];
    if(c==='org'){ row.org=rec.org||orgNew(); return; }
    if(v===undefined) return;
    if(T.dates.indexOf(c)>=0) v=(v&&/^\d{4}-\d{2}-\d{2}/.test(String(v)))?String(v).slice(0,10):null;
    else if((T.ts||[]).indexOf(c)>=0) v=v?String(v):null;   /* 日時。空は null */
    else if(T.bools.indexOf(c)>=0) v=!!v;
    else if(['sales','add_amt','est_amt','amt','sell','price','close_day','site','base','extra','subtotal','tax','total'].indexOf(c)>=0||(t==='lines'&&c==='no')) v=(v===''||v==null)?(c==='no'?null:0):Math.round(+v||0);   /* DB は int。小数だと保存が全部止まる */
    else if(c==='qty') v=(v===''||v==null)?0:(+v||0);
    else if(c==='cost_qty') v=(v===''||v==null)?null:(+v||0);
    else if(c==='troubles') v=Array.isArray(v)?v:[];
    else if(c==='done_check') v=(v&&typeof v==='object'&&!Array.isArray(v))?v:{};   /* 完工の窓のチェック {k:{項目id:日付},note:申し送り}。空は {} */   /* 事故・苦情の記録。空は [] */
    else if(c==='budget') v=(v===''||v==null)?null:Math.round(+v||0);   /* 実行予算の単価。空＝実際原価と同じ */
    else if(c==='cancel_info'||c==='ask_prev') v=(v&&typeof v==='object')?v:null;   /* 取り消したときの控え・打診し直す前の日程（jsonb）。空は null */
    else if(c==='read_rule') v=(v&&typeof v==='object')?v:null;   /* 発注書の読み方（jsonb）。空は null */
    else if(c==='pay_m'||c==='pay_d') v=(v===''||v==null)?null:Math.round(+v||0);   /* 支払日（何か月後の何日）。空＝サイトから決める */   /* 空＝販売の数量と同じ */
    else if(v===null) v='';
    row[c]=v; });
  return row;
}
const sig=r=>{ const o={}; Object.keys(r).sort().forEach(k=>{ if(k!=='_u'&&k!=='token')o[k]=r[k]; }); return JSON.stringify(o); };
/* 職人・業者向けページのリンク */
const siteBase=()=>location.origin+location.pathname.replace(/[^/]*$/,'');
const vendorLink=v=>v&&v.token?siteBase()+'me.html?t='+v.token:'';
const orderLink=o=>o&&o.token?siteBase()+'order.html?t='+o.token:'';
function copyText(t,msg){ navigator.clipboard.writeText(t).then(()=>toast(msg||'コピーした')).catch(()=>prompt('コピーできなかった。手で選んでコピー：',t)); }
let recLast={};   /* 'table:id' → sig。変わった行を見つけるため */
const COLS={cases:1,procs:1,lines:1,orders:1,vendors:1,clients:1,prices:1,reports:1,invoices:1,bills:1,afters:1,mats:1};
/* ---- 取り消した発注・請求書は、消さずに印（状態＝取り消し）で残す ----
   DB.orders・DB.invoices には生きている分だけを置き、取り消した分は DB.ordX・DB.invX に分けて持つ（合計・一覧・完工の判定などに混ざらないように）。
   保存・受け取りでは、2つを合わせて1つの表として扱う */
const XBOX={orders:'ordX',invoices:'invX'}, XST='取り消し';
const boxOf=(t,r)=>XBOX[t]&&r&&r.st===XST?XBOX[t]:t;
const allRecs=t=>(DB[t]||[]).concat(XBOX[t]?(DB[XBOX[t]]||[]):[]);
const recFind=(t,id)=>allRecs(t).find(r=>r.id===id);
function recDrop(t,id){ [t,XBOX[t]].forEach(b=>{ const a=b&&DB[b]; if(!a)return; const i=a.findIndex(r=>r.id===id); if(i>=0)a.splice(i,1); }); }
/* 状態に合わせて、入れる場所を直す（生きている分 ⇄ 取り消した分） */
function recPlace(t,rec){ const b=boxOf(t,rec), a=DB[b]||(DB[b]=[]); if(a.indexOf(rec)>=0)return; recDrop(t,rec.id); if(t==='cases')a.unshift(rec); else a.push(rec); }
/* DB が入れる項目（画面は書かない）。いつも DB の値を受け取る */
const DBONLY=['vendor_id','client_id','seen_at','first_seen_at','token'], DBONLY2=['cancelled_at','cancelled_by','cancel_ack_at','talk','ask_note','ask_days'];
const dbSame=(a,b)=>a===b||(!!a&&!!b&&typeof a==='object'&&JSON.stringify(a)===JSON.stringify(b));
function rememberAll(){ recLast={}; Object.keys(COLS).forEach(t=>allRecs(t).forEach(r=>{ if(r.id)recLast[t+':'+r.id]=sig(r); })); kvSaved=kvFlat(); }
/* 入金・支払済・休み・計上基準・見送り：最後に保存した値（キーごと）。
   全件をまとめて書くと、古い画面の人が他の人の入力を古い値で上書きしてしまうので、変わったキーだけ書く */
let kvSaved={recv:{},paid:{},off:{},skip:{},basis:'完工',pl:'null',co:'null',sts:'null',kinds:'null',reps:'null',ctypes:'null',vtypes:'null',afsts:'null',dchk:'null'};
let setOrgs={};   /* 設定の項目ごとに、どの所属の行があるか */
function kvFlat(){
  const num=o=>{ const r={}; Object.entries(o||{}).forEach(([k,v])=>{ const n=Math.round(+v||0); if(n)r[k]=n; }); return r; };
  const off={}; Object.entries(DB.off||{}).forEach(([who,m])=>Object.entries(m||{}).forEach(([month,days])=>{ const d=(days||[]).map(Number).join(','); if(d)off[who+'|'+month]=d; }));
  const skip={}; Object.keys(DB.skip||{}).forEach(k=>{ if(DB.skip[k])skip[k]=1; });
  return {recv:num(DB.recv),paid:num(DB.paid),off,skip,basis:DB.basis||'完工',pl:JSON.stringify(DB.plItems||null),co:JSON.stringify(DB.co||null),sts:JSON.stringify(DB.sts||null),kinds:JSON.stringify(DB.kinds||null),reps:JSON.stringify(DB.reps||null),ibx:JSON.stringify(DB.ibx||null),vview:JSON.stringify(DB.vview||null),ckd:JSON.stringify(DB.ckd||null),stel:JSON.stringify(DB.stel||null),ctypes:JSON.stringify(DB.ctypes||null),vtypes:JSON.stringify(DB.vtypes||null),afsts:JSON.stringify(DB.afsts||null),dchk:JSON.stringify(DB.dchk||null)};
}
const kvChanged=(cur,old)=>[...new Set([...Object.keys(cur),...Object.keys(old)])].filter(k=>cur[k]!==old[k]);
/* 業者・顧客の名前を変えたとき：支払済み・休み・入金の「保存済みの控え」も新しい名前に付け替える。
   行の名前はデータベースが番号をたどって直すので、画面からは書かない（前の名前の行を 0 で上書きしない） */
function kvRenamed(kinds,old,nw){
  if(!old||!nw||old===nw)return;
  kinds.forEach(k=>{ const o=kvSaved[k]||{}; Object.keys(o).forEach(key=>{ if(key.indexOf(old+'|')===0){ o[nw+key.slice(old.length)]=o[key]; delete o[key]; } }); });
}
const kvSplit=k=>{ const i=k.lastIndexOf('|'); return [k.slice(0,i),k.slice(i+1)]; };
const SKIP_KEY='inbox_skip:';

/* ---- 読み込み ---- */
/* 所属で絞らずに読む（見える行は DB の行ごとの決まりで決まる） */
async function fetchRaw(t,select){ const out=[]; let from=0; const step=1000;
  for(;;){ const {data,error}=await sb.from(t).select(select||'*').range(from,from+step-1); if(error)throw error; out.push(...(data||[])); if(!data||data.length<step)break; from+=step; }
  return out; }
async function fetchAll(t,select){
  const out=[]; let from=0; const step=1000;
  for(;;){ const {data,error}=await sb.from(t).select(select||'*').range(from,from+step-1); if(error)throw error; out.push(...(data||[])); if(!data||data.length<step)break; from+=step; }
  return ORG_TBL[t]?out.filter(r=>orgOk(t,r)):out;
}
/* 職人が業者ページから出した予定：本人が出した日時・ひとこと・休みの希望（まだ認めていない日）。DB.offx[名前|月] */
function offxSet(r){ if(!r||!r.who)return; const req=(r.req||[]).map(Number); if(!r.submitted_at&&!req.length&&!r.note)return;
  (DB.offx=DB.offx||{})[r.who+'|'+r.month]={at:r.submitted_at||'',note:r.note||'',req,reqNote:r.req_note||'',reqAt:r.req_at||''}; }
/* 休みの希望を認める／認めない。認めると休みに入る。希望の欄は空にする */
async function offDecide(who,month,ok){
  const k=who+'|'+month, x=(DB.offx||{})[k]; if(!x||!(x.req||[]).length)return false;
  const cur=((DB.off[who]||{})[month])||[], days=ok?[...new Set([...cur,...x.req])].sort((a,b)=>a-b):cur.slice();
  const {error}=await sb.from('days_off').upsert({org:'hq',who,month,days,req:[],req_note:'',req_at:null},{onConflict:'org,who,month'}); if(error)throw error;
  (DB.off[who]=DB.off[who]||{})[month]=days; x.req=[]; x.reqNote='';
  const f=days.join(','); if(f)kvSaved.off[k]=f; else delete kvSaved.off[k];
  return true;
}
/* ---- 金額（案件ごとの売上・原価・粗利）はデータベースが計算する（case_money）。画面はその数字を出すだけ ----
   MONEY[案件id]={s:売上（税抜・追加受注こみ）, c:原価, m:うち材料・経費, p:下書きの発注書の分（予定。原価に入れない）}。保存のあと・ほかの人が直したあとに読み直す。
   まだ保存していない新しい案件（DB に行が無い）と、case_money の無い古い DB だけ、画面の側で同じ決まりで計算する */
let MONEY=null, moneyTimer=null;
async function moneyLoad(){
  if(!sb)return false;
  try{ const rows=await fetchAll('case_money','id,org,sales,cost,cost_mat,cost_plan'), m={};
    rows.forEach(r=>{ if(orgOk('cases',r))m[r.id]={s:+r.sales||0,c:+r.cost||0,m:+r.cost_mat||0,p:+r.cost_plan||0}; });
    const ch=JSON.stringify(m)!==JSON.stringify(MONEY); MONEY=m; return ch;
  }catch(e){ alog('money',(e&&e.message)||e); return false; }
}
function moneySoon(){ clearTimeout(moneyTimer); moneyTimer=setTimeout(async()=>{ if(dbBusy||dbDirty){ moneySoon(); return; } const a=await moneyLoad(), b=await teamLoad(); if(a||b)renderIdle(); },200); }
/* ---- チームどうしの発注のつながり（頼んだ側・受けた側の両方）：決めた金額・今の金額・追加の申請・受けられないの返事・取り消し。DB の team_links が返す ---- */
let TLINK=[];
async function teamLoad(){
  if(!sb||!ME||!orgMulti())return false;
  try{ const {data,error}=await sb.rpc('team_links',{p_org:ORG}); if(error)throw error; const l=Array.isArray(data)?data:[];
    const ch=JSON.stringify(l)!==JSON.stringify(TLINK); TLINK=l; return ch;
  }catch(e){ alog('tlink',(e&&e.message)||e); return false; }
}
/* チームの人の「支払」：自分のチームの完了報告が、請求済みか・支払済みか（請求書そのものは本部の分なので読めない）。PAYST[完了報告id]={kind,st,month,paid} */
let PAYST={};
async function payStateLoad(){ if(!sb||!ME||isHq()||ME.role==='hq'){ PAYST={}; return; }
  try{ const {data,error}=await sb.rpc('team_pay_state',{p_org:ORG}); if(error)throw error; PAYST=(data&&typeof data==='object')?data:{}; }catch(e){ PAYST={}; alog('payst',(e&&e.message)||e); } }
/* 業者の追加の申請（vendor_requests）。見えるのは、管理者は全部・ほかの人は自分のチームの分（DB の行ごとの決まり）。表がまだ無い DB では空 */
let VREQ=[];
async function vreqLoad(){ if(!sb)return; try{ VREQ=(await fetchAll('vendor_requests')).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))); }catch(e){ VREQ=[]; } }
async function dbLoad(){
  const [cases,procs,lines,orders,vendors,clients,prices,recv,paid,off,settings,reports,invoices,bills,afters,mats]=await Promise.all([
    fetchAll('cases'),fetchAll('procs'),fetchAll('lines'),fetchAll('orders'),fetchAll('vendors'),fetchAll('clients'),fetchAll('prices'),
    fetchAll('receipts'),fetchAll('payments'),fetchAll('days_off'),fetchAll('settings'),
    fetchAll('reports').catch(()=>[]),fetchAll('invoices').catch(()=>[]),fetchAll('bills').catch(()=>[]),fetchAll('afters').catch(()=>[]),fetchAll('mats').catch(()=>[])]);   /* 表がまだ無い DB でも台帳は開けるように */
  /* 業者への通知：通知を受け取る端末の数（業者ごと）と、知らせた記録。表がまだ無い DB でも台帳は開けるように */
  let ckm=[], vchg=[]; try{ ckm=await fetchAll('check_marks'); }catch(e){} try{ vchg=await fetchAll('vendor_changes'); }catch(e){}   /* 表がまだ無い DB でも台帳は開けるように */
  let pushRows=[], nlog=[]; try{ pushRows=await fetchAll('vendor_push','vendor_id'); }catch(e){} try{ nlog=await fetchAll('notify_log'); }catch(e){}
  /* 振込先：経理の印（profiles.fin）のある人だけが読める表。印が無ければ DB が1行も返さない */
  let bankRows=[]; if(ME&&ME.fin){ try{ bankRows=await fetchAll('vendor_bank'); }catch(e){ alog('bank',(e&&e.message)||e); } }   /* 表がまだ無い DB でも台帳は開けるように */
  DB={cases:cases.map(r=>rowToRec('cases',r)),procs:procs.map(r=>rowToRec('procs',r)),lines:lines.map(r=>rowToRec('lines',r)),
      orders:orders.map(r=>rowToRec('orders',r)),vendors:vendors.map(r=>rowToRec('vendors',r)),clients:clients.map(r=>rowToRec('clients',r)),
      prices:prices.map(r=>rowToRec('prices',r)),
      reports:reports.map(r=>rowToRec('reports',r)),invoices:invoices.map(r=>rowToRec('invoices',r)),bills:bills.map(r=>rowToRec('bills',r)),afters:afters.map(r=>rowToRec('afters',r)),mats:mats.map(r=>rowToRec('mats',r)),
      recv:{},paid:{},off:{},skip:{},basis:'完工',seed:'db',seq:0,pseq:0,lseq:0,oseq:0,prseq:0};
  Object.keys(XBOX).forEach(t=>{ DB[XBOX[t]]=DB[t].filter(r=>r.st===XST); DB[t]=DB[t].filter(r=>r.st!==XST); });   /* 取り消した分を分ける */
  DB.pushN={}; pushRows.forEach(r=>{ DB.pushN[r.vendor_id]=(DB.pushN[r.vendor_id]||0)+1; }); DB.nlog=nlog; DB.ckm=ckm; DB.vchg=vchg;
  DB.bank={}; bankRows.forEach(r=>{ if(r.bank)DB.bank[r.vendor_id]=r.bank; });
  recv.forEach(r=>{ if(+r.amount)DB.recv[r.client+'|'+r.month]=r.amount; });      /* 0 は「消した」の意味 */
  paid.forEach(r=>{ if(+r.amount)DB.paid[r.who+'|'+r.month]=r.amount; });
  off.forEach(r=>{ if((r.days||[]).length)(DB.off[r.who]=DB.off[r.who]||{})[r.month]=(r.days||[]).slice(); });
  DB.offx={}; off.forEach(offxSet);
  setOrgs={}; settings.forEach(r=>{ if(r.org)(setOrgs[r.key]=setOrgs[r.key]||[]).push(r.org); });
  settings.filter(r=>!r.org||r.org==='hq'||r.org===ORG).sort((a,b)=>(a.org==='hq'?0:1)-(b.org==='hq'?0:1)).forEach(r=>{ if(r.key==='basis')DB.basis=r.value;
    else if(r.key==='vendor_from')DB.startFrom=typeof r.value==='string'?r.value:'';   /* 使い始めの日：これより前に作った案件は台帳の画面から隠し、業者ページにも出さない（データは消さない） */
    else if(r.key==='cfg'&&r.value&&typeof r.value==='object')DB.cfg=r.value;
    else if(r.key==='statuses'&&Array.isArray(r.value)&&r.value.length)DB.sts=r.value;
    else if(r.key==='kinds'&&Array.isArray(r.value)&&r.value.length)DB.kinds=r.value;   /* 職種（工程の区分）の一覧（会社ごと）。無ければ画面の既定 */   /* 案件のステータスの一覧（会社ごと）。無ければ画面の既定 */
    else if(r.key==='file_folders'&&Array.isArray(r.value)&&r.value.length)DB.folders=r.value;   /* ファイルのフォルダ（会社ごと）。無ければ画面の既定 */
    else if(r.key==='photo_cats'&&Array.isArray(r.value)&&r.value.length)DB.pcats=r.value;   /* 写真の区分（会社ごと）。無ければ画面の既定 */
    else if(r.key==='case_types'&&Array.isArray(r.value)&&r.value.length)DB.ctypes=r.value;   /* 案件タイプの一覧（会社ごと）。無ければ画面の既定 */
    else if(r.key==='vendor_types'&&Array.isArray(r.value)&&r.value.length)DB.vtypes=r.value;   /* 協力業者の取引の種類 */
    else if(r.key==='after_sts'&&Array.isArray(r.value)&&r.value.length)DB.afsts=r.value;
    else if(r.key==='done_checks'&&Array.isArray(r.value)&&r.value.length)DB.dchk=r.value;   /* 完工にするときの確認の項目（会社ごと）。無ければ画面の既定 */   /* アフター対応のステータス */
    else if(r.key==='reps'&&r.value&&typeof r.value==='object'&&!Array.isArray(r.value))DB.reps=r.value;
    else if(r.key==='vendor_view'&&r.value&&typeof r.value==='object'&&!Array.isArray(r.value))DB.vview=r.value;   /* 業者ページに出すもの {client:依頼元の名前, tel:現場の担当の電話} */
    else if(r.key==='check_days'&&r.value&&typeof r.value==='object'&&!Array.isArray(r.value))DB.ckd=r.value;   /* 要確認に出すまでの日数 {ask,ord,rep,est} */
    else if(r.key==='staff_tel'&&r.value&&typeof r.value==='object'&&!Array.isArray(r.value))DB.stel=r.value;   /* 担当者の電話 {名前: 電話} */
    else if(r.key==='inbox'&&r.value&&typeof r.value==='object'&&!Array.isArray(r.value))DB.ibx=r.value;   /* {off:届いた依頼の帯・印を出さないか}（自動の読み込みを止めている間など） */   /* {req:営業担当が空の案件を止めるか} */
    else if(r.key==='co'&&r.value&&typeof r.value==='object')DB.co=r.value;   /* 請求書に載せる自社の情報 */
    else if(r.key==='pl_items'&&r.value&&typeof r.value==='object')DB.plItems=r.value;   /* 月次の科目（売上原価の内訳・販管費）。無ければ画面の既定 */   /* 会社ごとの設定（ボリュームの点数など）。無ければ画面の既定 */
    else if(String(r.key).indexOf(SKIP_KEY)===0&&r.value===true)DB.skip[String(r.key).slice(SKIP_KEY.length)]=1; });   /* 見送った受注受付 */
  /* 案件は新しいものが上。採番は既存の最大＋1 から */
  DB.cases.sort((a,b)=>String(b.id).localeCompare(String(a.id)));
  const mx=(arr,re)=>arr.reduce((m,r)=>{const k=re.exec(String(r.id)); return k?Math.max(m,+k[1]):m;},0);
  DB.seq=mx(DB.cases,/^[CRN](\d+)/); DB.pseq=mx(DB.procs,/^[PQ](\d+)/); DB.lseq=mx(DB.lines,/^L(\d+)/); DB.prseq=mx(DB.prices,/^PR(\d+)/);
  migrate(); rememberAll();
  if(typeof undoStack!=='undefined')undoStack.length=0; remoteLog.length=0;   /* 読み直す前の控えに戻すと、その間の他の人の変更を消してしまう */
  senRefresh(); if(typeof stApply==='function')stApply(); if(typeof kApply==='function')kApply();
  M.kensa=(DB.vendors.find(v=>isInsp(v.defKind))||{}).name||'';
  await moneyLoad(); await vreqLoad(); await teamLoad(); await payStateLoad();
  dbState='読み込んだ '+new Date().toTimeString().slice(0,5);
  alog('load','cases='+DB.cases.length+' procs='+DB.procs.length+' lines='+DB.lines.length+' orders='+DB.orders.length);
}
function migrate(){
  if(!DB.basis)DB.basis='完工';
  if(!DB.skip)DB.skip={};
  DB.cases.forEach(c=>{ if(!c.ord)c.ord='未'; if(c.live==null)c.live=true; if(c.keyx==null)c.keyx=''; if(c.warr==null)c.warr='';
    if(c.st==='新規案件')c.st='受付'; });   /* v4 の状態一覧に「新規案件」は無い */
}
function reset(){ toast('v4 では「元データに戻す」は無い（データベースが正）'); }
function load(){ DB={cases:[],procs:[],lines:[],orders:[],vendors:[],clients:[],prices:[],reports:[],invoices:[],bills:[],afters:[],mats:[],ordX:[],invX:[],recv:{},paid:{},off:{},skip:{},basis:'完工',seed:'db',seq:0,pseq:0,lseq:0,oseq:0,prseq:0}; }

/* ---- 保存：変わった行だけ ---- */
/* 予定を管理するチーム：1人の職人に1つだけ（空＝だれも管理していない。印だけでチームが空なら本部） */
const schOrg=v=>v&&v.sched?(v.schedOrg||'hq'):'';
/* 手配ボードにいつも出す人。チームを見ているときは、そのチームが管理する職人だけ。本部・全チームでは全員（チームの並び順） */
function senRefresh(){ M.senzoku.length=0; const team=ORG!=='hq'&&!orgAll(), a=DB.vendors.filter(v=>v.sched===true&&(!team||(schOrg(v)===ORG&&v.active!==false)));
  if(!team){ const os=orgList(), ix=v=>{ const i=os.findIndex(o=>o.id===schOrg(v)); return i<0?999:i; }; a.sort((x,y)=>ix(x)-ix(y)); }
  a.forEach(v=>M.senzoku.push(v.name)); }
function save(){ if(typeof syncOrdersFromProcs==='function'){ try{ syncOrdersFromProcs(); }catch(e){} } dbSaveSoon(); }
function dbSaveSoon(){ dbDirty=true; clearTimeout(dbSaveTimer); dbSaveTimer=setTimeout(dbSaveNow,400); }
/* 保存できなかったとき：消えない帯を出し、間をあけて自動で送り直す。回線が戻ったらすぐ送り直す（知らせが6秒で消え、読み直すと打った内容が消えていた） */
let saveFailN=0, saveRetryT=null, savePerm=false;
function saveBar(){ let el=document.getElementById('saveBar');
  if(!dbDirty||!saveFailN){ if(el)el.remove(); return; }
  if(!el){ el=document.createElement('div'); el.id='saveBar'; el.setAttribute('role','alert'); document.body.appendChild(el);
    el.addEventListener('click',e=>{ if(e.target.closest('button')){ clearTimeout(saveRetryT); dbSaveNow(); } }); }
  const off=typeof navigator!=='undefined'&&navigator.onLine===false;
  el.innerHTML='<b>まだ保存できていません</b><span>'+(savePerm?'ログインが切れている可能性があります。再読み込みすると、いま直した内容は消えます'
    :(off?'回線が切れています。':'')+'つながると自動で保存します。このページを閉じたり、再読み込みしたりしないでください')+'</span><button class="btn small" type="button">いま保存する</button>'; }
/* 閲覧だけの人：保存しない。手元の変更は、データベースの中身に戻す */
let roBusy=false;
async function roRevert(){ dbDirty=false; clearTimeout(dbSaveTimer); if(roBusy)return; roBusy=true;
  try{ await dbLoad(); }catch(e){} finally{ roBusy=false; }
  toast('「閲覧だけ」の権限なので、変更は保存されません（元に戻しました）。直すときは、管理者に役割を変えてもらってください'); render(); }
async function dbSaveNow(){
  if(!sb||!dbDirty)return; if(dbBusy){dbSaveSoon();return;}
  if(ME&&ME.role==='viewer'){ return roRevert(); }
  const all=orgAll(), bad=[];   /* bad＝データベースに断られた行（あとで元に戻す） */
  dbBusy=true; dbDirty=false;
  try{
    /* 画面側で id 無しで作られたマスタ行に id を振る */
    (DB.vendors||[]).forEach(v=>{ if(!v.id)v.id='V'+Math.random().toString(36).slice(2,10); });
    (DB.clients||[]).forEach(c=>{ if(!c.id)c.id='CL'+Math.random().toString(36).slice(2,10); });
    /* 先に全部の表の差分を出し、自分が消す行・書く行を覚えておく（Realtime の反射を「他の人の変更」と取り違えないため。
       案件を消すと DB 側で工程・明細・発注も一緒に消え、その通知が自分の delete より先に届くことがある） */
    const plan={};
    for(const t of Object.keys(COLS)){
      const arr=allRecs(t), seen=new Set(), ups=[], dels=[], after=[];
      arr.forEach(r=>{ if(!r.id)return; seen.add(r.id); const k=t+':'+r.id, sg=sig(r); if(recLast[k]!==sg){ const row=recToRow(t,r); ups.push(row); after.push([k,sg]); sentRows[k]=row; } });
      Object.keys(recLast).forEach(k=>{ if(k.indexOf(t+':')!==0)return; const id=k.slice(t.length+1); if(!seen.has(id)){ dels.push(id); ownDel[k]=Date.now(); } });
      /* 業者を書けるのは本部の管理者だけ（DB の決まり）。ほかの人の画面からは送らない（1つ断られると、あとの表の保存まで止まるため） */
      if(t==='vendors'&&!(ME&&ME.role==='hq')){ dels.forEach(id=>delete ownDel[t+':'+id]); ups.length=dels.length=after.length=0; }
      /* 「全チーム」は見るだけ。会社で1つの支払（いまある請求書・支払明細書の支払済み・取り消し）だけは、ここからも保存する */
      if(all&&t==='invoices'){ dels.forEach(id=>delete ownDel[t+':'+id]); dels.length=0; for(let i=ups.length-1;i>=0;i--)if(recLast[t+':'+ups[i].id]===undefined){ ups.splice(i,1); after.splice(i,1); } }
      else if(all){ if(ups.length||dels.length)allSkip=true; dels.forEach(id=>delete ownDel[t+':'+id]); ups.length=dels.length=after.length=0; }
      plan[t]={ups,dels,after};
    }
    /* 1行でも断られると、その表も、あとの表も保存されずに止まっていた。断られたら1行ずつ送り直し、断られた行だけを元に戻して、ほかは保存する */
    for(const t of Object.keys(COLS)){
      const {ups,dels,after}=plan[t], aft={}; after.forEach(([k,sg])=>{ aft[k]=sg; });
      if(dels.length){ let {error}=await sb.from(t).delete().in('id',dels);
        if(error){ if(!dbRefused(error))throw error;
          for(const id of dels){ const r=await sb.from(t).delete().in('id',[id]); if(r.error){ if(!dbRefused(r.error))throw r.error; bad.push({t,id,msg:r.error.message}); delete ownDel[t+':'+id]; } else delete recLast[t+':'+id]; } }
        else dels.forEach(id=>delete recLast[t+':'+id]);
        alog('del '+t,dels.length); }
      for(let i=0;i<ups.length;i+=200){ const part=ups.slice(i,i+200), {error}=await sb.from(t).upsert(part,{onConflict:'id'});
        if(error){ if(!dbRefused(error))throw error;
          for(const row of part){ const r=await sb.from(t).upsert([row],{onConflict:'id'}); if(r.error){ if(!dbRefused(r.error))throw r.error; bad.push({t,id:row.id,msg:r.error.message}); delete aft[t+':'+row.id]; delete sentRows[t+':'+row.id]; } } } }
      Object.keys(aft).forEach(k=>{recLast[k]=aft[k];});     /* 成功してから「保存済み」にする（失敗分は次回また書く） */
      if(ups.length)alog('upsert '+t,ups.length);
    }
    if(bad.length)await dbGiveBack(bad);
    /* 入金・支払済・休み・計上基準・見送り：変わったキーだけ書く。消したものは 0（休みは空）で上書きする */
    const cur=kvFlat();
    if(all){ ['recv','off','skip'].forEach(k=>{ if(kvChanged(cur[k],kvSaved[k]).length)allSkip=true; }); if(['basis','pl','co','sts','kinds','reps','ibx','vview','ckd','stel','ctypes','vtypes','afsts','dchk'].some(k=>cur[k]!==kvSaved[k]))allSkip=true;
      const pd=kvChanged(cur.paid,kvSaved.paid).map(k=>{const [who,month]=kvSplit(k); return {org:'hq',who,month,amount:cur.paid[k]||0};});
      if(pd.length){ const {error}=await sb.from('payments').upsert(pd); if(error)throw error; kvSaved.paid=cur.paid; }
      dbState='保存した '+new Date().toTimeString().slice(0,5); saveFailN=0; saveBar();
      if(allSkip){ allSkip=false; await dbLoad(); dbState='読み込んだ '+new Date().toTimeString().slice(0,5); setTimeout(()=>{ render(); toast('「全チーム」は見るだけです。いまの変更は保存せず、画面を元に戻しました。直すときは、左上でチームを選んでください'); },0); }
      return; }
    const recv=kvChanged(cur.recv,kvSaved.recv).map(k=>{const [client,month]=kvSplit(k); return {org:orgNew(),client,month,amount:cur.recv[k]||0};});
    const paid=kvChanged(cur.paid,kvSaved.paid).map(k=>{const [who,month]=kvSplit(k); return {org:'hq',who,month,amount:cur.paid[k]||0};});
    const off=kvChanged(cur.off,kvSaved.off).map(k=>{const [who,month]=kvSplit(k); return {org:'hq',who,month,days:cur.off[k]?cur.off[k].split(',').map(Number):[]};});
    const sets=kvChanged(cur.skip,kvSaved.skip).map(k=>({org:orgNew(),key:SKIP_KEY+k,value:!!cur.skip[k]}));
    /* 設定は全チーム共通：本部の行に書く。前の版がチームの行に保存した分が残っていれば、そこにも同じ値を書く（チームの行が先に読まれるので、古い値が勝たないように） */
    const nset=sets.length, so=ME&&ME.role==='hq'?'hq':orgNew();   /* 管理者でない人は、自分のチームの行だけ書ける */
    if(cur.basis!==kvSaved.basis)sets.push({org:so,key:'basis',value:cur.basis});
    if(cur.pl!==kvSaved.pl&&DB.plItems)sets.push({org:so,key:'pl_items',value:DB.plItems});
    if(cur.co!==kvSaved.co&&DB.co)sets.push({org:so,key:'co',value:DB.co});
    if(cur.sts!==kvSaved.sts&&DB.sts)sets.push({org:so,key:'statuses',value:DB.sts});
    if(cur.kinds!==kvSaved.kinds&&DB.kinds)sets.push({org:so,key:'kinds',value:DB.kinds});
    if(cur.reps!==kvSaved.reps&&DB.reps)sets.push({org:so,key:'reps',value:DB.reps});
    if(cur.ibx!==kvSaved.ibx&&DB.ibx)sets.push({org:so,key:'inbox',value:DB.ibx});
    if(cur.vview!==kvSaved.vview&&DB.vview)sets.push({org:so,key:'vendor_view',value:DB.vview});
    if(cur.ckd!==kvSaved.ckd&&DB.ckd)sets.push({org:so,key:'check_days',value:DB.ckd});
    if(cur.stel!==kvSaved.stel&&DB.stel)sets.push({org:'hq',key:'staff_tel',value:DB.stel});
    if(cur.ctypes!==kvSaved.ctypes&&DB.ctypes)sets.push({org:so,key:'case_types',value:DB.ctypes});
    if(cur.vtypes!==kvSaved.vtypes&&DB.vtypes)sets.push({org:so,key:'vendor_types',value:DB.vtypes});
    if(cur.afsts!==kvSaved.afsts&&DB.afsts)sets.push({org:so,key:'after_sts',value:DB.afsts});
    if(cur.dchk!==kvSaved.dchk&&DB.dchk)sets.push({org:so,key:'done_checks',value:DB.dchk});
    if(so==='hq')sets.slice(nset).forEach(x=>(setOrgs[x.key]||[]).forEach(o=>{ if(o!=='hq')sets.push({org:o,key:x.key,value:x.value}); }));
    if(recv.length){const {error}=await sb.from('receipts').upsert(recv); if(error)throw error; kvSaved.recv=cur.recv;}
    if(paid.length){const {error}=await sb.from('payments').upsert(paid);   /* 業者への支払は会社で1つ（本部の行）。チームの人の画面からは書けないので、断られたら元に戻して、あとの保存は続ける */
      if(error){ if(!dbRefused(error))throw error; DB.paid=Object.assign({},kvSaved.paid); setTimeout(()=>{ render(); toast('支払済みの記録は、本部の人だけが付けられます（元に戻しました）'); },0); } else kvSaved.paid=cur.paid;}
    if(off.length){const {error}=await sb.from('days_off').upsert(off); if(error)throw error; kvSaved.off=cur.off;}
    if(sets.length){const {error}=await sb.from('settings').upsert(sets); if(error)throw error; kvSaved.skip=cur.skip; kvSaved.basis=cur.basis; kvSaved.pl=cur.pl; kvSaved.co=cur.co; kvSaved.sts=cur.sts; kvSaved.kinds=cur.kinds; kvSaved.reps=cur.reps; kvSaved.ibx=cur.ibx; kvSaved.vview=cur.vview; kvSaved.ckd=cur.ckd; kvSaved.stel=cur.stel; kvSaved.ctypes=cur.ctypes; kvSaved.vtypes=cur.vtypes; kvSaved.afsts=cur.afsts; kvSaved.dchk=cur.dchk;}
    dbState='保存した '+new Date().toTimeString().slice(0,5); moneySoon();
    if(saveFailN){ saveFailN=0; savePerm=false; clearTimeout(saveRetryT); toast('保存できました'); }
  }catch(e){
    dbDirty=true; dbState='保存できていない：'+String((e&&e.message)||e); alog('save ERR',(e&&e.message)||e);
    const em=String((e&&e.message)||e);
    savePerm=/JWT|permission denied|not authenticated|401|row-level security/i.test(em); saveFailN++;
    if(saveFailN===1)toast(savePerm?'保存できなかった。ログインが切れている可能性があります。ページを再読み込みしてログインし直してください（'+em+'）'
      :'保存に失敗した（'+em+'）。つながると自動で保存します');
    clearTimeout(saveRetryT); saveRetryT=setTimeout(dbSaveNow,savePerm?60000:Math.min(60000,3000*Math.pow(2,saveFailN-1)));
  }finally{ dbBusy=false; }
  saveBar();
  const el=document.getElementById('dbState'); if(el)el.textContent=dbState;
}
let allSkip=false;
/* データベースが「この行は書けない」と断ったか（行ごとの決まり・歯止めのトリガー）。ログイン切れ・回線の失敗は入れない（それは今までどおり、あとでもう一度送る） */
function dbRefused(e){ const m=String((e&&e.message)||e||''), c=String((e&&e.code)||''); return c==='P0001'||/row-level security/i.test(m); }
const TLAB={cases:'案件',procs:'工程',lines:'明細',orders:'発注',vendors:'協力業者',clients:'顧客',prices:'単価表',reports:'完了報告',invoices:'請求書',bills:'請求書',afters:'アフター対応',mats:'材料'};
/* 断られた行を、データベースの今の中身に戻す（見えない行＝ほかのチームへ移った行などは、画面から外す）。断られたことを知らせる */
async function dbGiveBack(bad){
  const by={}; bad.forEach(b=>{ (by[b.t]=by[b.t]||[]).push(b.id); });
  for(const t of Object.keys(by)){
    let rows=[]; try{ const r=await sb.from(t).select('*').in('id',by[t]); rows=(r&&r.data)||[]; }catch(e){ rows=[]; }
    by[t].forEach(id=>{ const k=t+':'+id, row=rows.find(x=>x.id===id);
      if(row&&orgOk(t,row)){ const rec=rowToRec(t,row), l=recFind(t,id); if(l){ Object.keys(l).forEach(x=>delete l[x]); Object.assign(l,rec); recPlace(t,l); recLast[k]=sig(l); } else { recPlace(t,rec); recLast[k]=sig(rec); } }
      else { recDrop(t,id); delete recLast[k]; }
      delete sentRows[k]; delete ownDel[k]; });
  }
  if(typeof undoStack!=='undefined')undoStack.length=0;
  const kinds=[...new Set(bad.map(b=>TLAB[b.t]||b.t))].join('・'), m=String(bad[0].msg||''), why=/row-level security/i.test(m)?'この行は、あなたの画面からは直せません（本部の行・ほかのチームの行）':m;
  alog('refused',bad.length+' '+kinds+' '+m);
  setTimeout(()=>{ senRefresh(); render(); toast(`${kinds} ${bad.length}件は保存できなかったので、元に戻しました：${why}。ほかの変更は保存しました`); },0);
}
window.addEventListener('beforeunload',e=>{ if(dbDirty){ clearTimeout(dbSaveTimer); dbSaveNow(); }
  if(dbDirty&&saveFailN){ e.preventDefault(); e.returnValue=''; } });   /* 保存できていない間は、閉じる・読み直す前にブラウザが確かめる */

/* ---- 他の人の変更を受け取る ---- */
let rtChan=null;
/* 自分が送った行・消した行（Realtime で戻ってくる反射を、他の人の変更と区別する） */
let sentRows={}, ownDel={};
function isOwnEcho(t,k,rec){
  const sent=sentRows[k]; if(!sent)return false;
  const got=recToRow(t,rec);
  return Object.keys(sent).every(c=>{ if(c==='st_why')return true;   /* 自動の理由は、データベースが手で変えたときに空にする */
    const a=sent[c], b=got[c]; return String(a==null?'':a)===String(b==null?'':b); });
}
/* 他の人（と職人・業者ページ）の変更の記録。「元に戻す」は画面全体を控えに戻すので、
   そのままだと控えを取った後に入った他の人の追加・変更まで消してしまう。戻したあとにこれを掛け直す */
let remoteLog=[], remoteSeq=0;
function logRemote(e){ if(!undoStack.length){ remoteLog.length=0; return; } e.seq=++remoteSeq; remoteLog.push(e); if(remoteLog.length>3000)remoteLog.splice(0,remoteLog.length-3000); }
function remoteCanReplay(seq){ return !remoteLog.length || remoteLog[0].seq<=(seq||0)+1; }
function remoteReplay(seq){
  remoteLog.forEach(e=>{ if(e.seq<=(seq||0))return; if(!DB[e.t])return;
    const id=e.del||e.rec.id;
    if(e.del){ recDrop(e.t,id); return; }
    if(e.ack&&(DB[e.t]||[]).some(r=>r.id===id))return;   /* 取り消しを元に戻したときは、そのあとの「確認しました」で取り消しに戻さない */
    const rec=JSON.parse(JSON.stringify(e.rec)), arr=DB[boxOf(e.t,rec)]||[], i=arr.findIndex(r=>r.id===id);
    if(i>=0)arr[i]=rec; else recPlace(e.t,rec); });
}
function dbSubscribe(){
  if(!sb||rtChan)return;
  rtChan=sb.channel('ledger');
  Object.keys(COLS).forEach(t=>{
    rtChan.on('postgres_changes',{event:'*',schema:'public',table:t},payload=>{
      if(t==='cases'||t==='procs'||t==='mats'||t==='orders')moneySoon();   /* 金額に関わる行が変わったら、DB の計算を読み直す */
      if(payload.eventType==='DELETE'){ const id=payload.old&&payload.old.id; if(!id)return; const dk=t+':'+id;
        const mine=ownDel[dk]&&Date.now()-ownDel[dk]<60000; delete ownDel[dk];
        const had=!!recFind(t,id);
        if(mine&&!had)return;                          /* 自分が消した行の反射 */
        logRemote({t,del:id});
        if(had){recDrop(t,id); delete recLast[dk]; renderIdle();} return; }
      if(!orgOk(t,payload.new))return;   /* ほかのチームの行 */
      const rec=rowToRec(t,payload.new); const k=t+':'+rec.id, sg=sig(rec);
      if(recLast[k]===sg)return;                       /* 自分の書き込みの反射 */
      const l=recFind(t,rec.id);
      if(l&&isOwnEcho(t,k,rec)){                    /* 自分の書き込みの反射（DB が足した項目だけ受け取る。token など） */
        let added=false; Object.keys(rec).forEach(x=>{ if(l[x]===undefined){ l[x]=rec[x]; added=true; } });
        DBONLY.forEach(x=>{ if(rec[x]!==undefined&&l[x]!==rec[x])l[x]=rec[x]; });   /* 番号は DB が名前から埋める。画面は書かないので、いつも DB の値を受け取る */
        ['st_at','st_by','st_why',...DBONLY2].forEach(x=>{ if(rec[x]!==undefined&&!dbSame(l[x],rec[x])){ l[x]=rec[x]; added=true; } });   /* ステータスを最後に変えた人・日時は、データベースが入れる */
        delete sentRows[k]; if(recLast[k]!==undefined)recLast[k]=sig(l); if(added)renderIdle(); return; }
      logRemote({t,rec:JSON.parse(JSON.stringify(rec)),ack:!!(l&&l.st===XST&&rec.st===XST)});   /* ack＝もう取り消してあった発注への動き（業者の「確認しました」など） */
      if(l){ Object.keys(l).forEach(x=>delete l[x]); Object.assign(l,rec); recPlace(t,l); } else recPlace(t,rec);
      recLast[k]=sg;
      if(t==='orders'&&typeof onOrderRemote==='function'){ try{ const x=DB.orders.find(r=>r.id===rec.id); if(x)onOrderRemote(x); }catch(e){ alog('onOrderRemote',e&&e.message); } }
      renderIdle();
    });
  });
  rtChan.subscribe(st=>{ alog('realtime',st);
    if(st==='SUBSCRIBED'){ if(rtDown)dbResync('つなぎ直し'); rtDown=false; }
    else if(st==='CHANNEL_ERROR'||st==='TIMED_OUT'||st==='CLOSED')rtDown=true; });
}
/* ---- 取り直し：Realtime が切れていた間（スリープ・回線切れ）の他の人・業者の変更を受け取る ----
   これが無いと、切れていた間の変更を知らないまま行を直したとき、行ごと古い値で上書きしてしまう（承諾・完了が元に戻る）。
   手元で直してまだ保存していない行は触らない。手元で消してまだ保存していない行は戻さない。 */
let rtDown=false, resyncBusy=false, hiddenAt=0;
async function dbResync(why){
  if(!sb||!ME||resyncBusy)return;
  if(dbBusy||dbDirty){ setTimeout(()=>dbResync(why),1500); return; }
  resyncBusy=true;
  try{
    const ts=Object.keys(COLS), got=await Promise.all(ts.map(t=>fetchAll(t).catch(()=>null)));
    /* 業者が通知を設定した・外した台数も合わせる */
    try{ const pr=await fetchAll('vendor_push','vendor_id'); DB.pushN={}; pr.forEach(r=>{ DB.pushN[r.vendor_id]=(DB.pushN[r.vendor_id]||0)+1; }); }catch(e){}
    const same=(t,a,b)=>JSON.stringify(recToRow(t,a))===JSON.stringify(recToRow(t,b));
    let n=0;
    ts.forEach((t,ix)=>{ const rows=got[ix]; if(!rows)return; if(!DB[t])DB[t]=[]; const seen=new Set();
      rows.forEach(row=>{ const rec=rowToRec(t,row), k=t+':'+rec.id; seen.add(rec.id);
        const l=recFind(t,rec.id);
        if(!l){ if(recLast[k]!==undefined)return;                       /* 手元で消して、まだ保存していない */
          logRemote({t,rec:JSON.parse(JSON.stringify(rec))}); recPlace(t,rec); recLast[k]=sig(rec); n++; return; }
        if(recLast[k]===undefined||sig(l)!==recLast[k])return;           /* 手元で作った・直した行で、まだ保存していない */
        if(same(t,l,rec)){   /* 画面が書かない項目（DB が入れる番号・業者ページを開いた日時・リンク）だけ変わっていることがある */
          let ch=false; DBONLY.concat(DBONLY2).forEach(x=>{ if(rec[x]!==undefined&&!dbSame(l[x],rec[x])){ l[x]=rec[x]; ch=true; } });
          if(ch){ recLast[k]=sig(l); n++; } return; }
        logRemote({t,rec:JSON.parse(JSON.stringify(rec)),ack:l.st===XST&&rec.st===XST});
        Object.keys(l).forEach(x=>delete l[x]); Object.assign(l,rec); recPlace(t,l); recLast[k]=sig(l); n++;
        if(t==='orders'&&l.st!==XST&&typeof onOrderRemote==='function'){ try{ onOrderRemote(l); }catch(e){} } });
      allRecs(t).forEach(r=>{ const k=t+':'+r.id;     /* 向こうで消えた行 */
        if(!r.id||seen.has(r.id)||recLast[k]===undefined||sig(r)!==recLast[k])return;
        logRemote({t,del:r.id}); recDrop(t,r.id); delete recLast[k]; n++; }); });
    /* 休み：業者ページから出た予定・希望を取り込む（手元で直して、まだ保存していない月は触らない） */
    try{ const rows=await fetchAll('days_off'), cur=kvFlat().off, was=JSON.stringify(DB.offx||{}); DB.offx={};
      rows.forEach(r=>{ offxSet(r); const k=r.who+'|'+r.month, rv=(r.days||[]).map(Number).join(',');
        if((cur[k]||'')===(kvSaved.off[k]||'')&&(cur[k]||'')!==rv){ (DB.off[r.who]=DB.off[r.who]||{})[r.month]=(r.days||[]).map(Number); if(rv)kvSaved.off[k]=rv; else delete kvSaved.off[k]; n++; } });
      if(JSON.stringify(DB.offx)!==was)n++; }catch(e){}
    alog('resync',why+' '+n);
    if(await moneyLoad())n++; if(await teamLoad())n++; await payStateLoad();
    if(n){ senRefresh(); renderIdle(); }
  }catch(e){ alog('resync ERR',(e&&e.message)||e); }
  finally{ resyncBusy=false; }
}
document.addEventListener('visibilitychange',()=>{ if(document.hidden){ hiddenAt=Date.now(); return; }
  if(hiddenAt&&Date.now()-hiddenAt>60000)dbResync('画面に戻った'); hiddenAt=0; });
window.addEventListener('online',()=>{ if(dbDirty&&saveFailN){ clearTimeout(saveRetryT); dbSaveNow(); } dbResync('回線が戻った'); });
window.addEventListener('offline',()=>saveBar());
setInterval(()=>{ if(!document.hidden)dbResync('定期'); },600000);
let idleTimer=null;
function renderIdle(){
  clearTimeout(idleTimer);
  const a=document.activeElement, typing=a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&!a.closest('.ask');
  if(typing||document.querySelector('.ask')){ idleTimer=setTimeout(renderIdle,3000); return; }
  render();
}
/* 発注を業者に知らせる（携帯の通知とメール）。保存が DB に届いてから送るので、まだ下書きと言われたら少し待ってやり直す */
async function notifyOrder(oid,tries){
  if(!sb||!sb.functions)return null;
  for(let i=0;i<(tries||5);i++){
    let r=null; try{ const x=await sb.functions.invoke('notify-order',{body:{order_id:oid}}); r=x&&x.data; }catch(e){ r=null; }
    if(r&&r.ok){ try{ DB.nlog=await fetchAll('notify_log'); }catch(e){} return r; }
    if(r&&r.reason&&r.reason!=='draft'&&r.reason!=='no_order')return r;
    await new Promise(z=>setTimeout(z,1500));
  }
  return null;
}
/* 打診を業者に知らせる。保存が DB に届いてから送るので、まだ届いていないと言われたら少し待ってやり直す */
async function notifyAsk(pid,tries){
  if(!sb||!sb.functions)return null;
  for(let i=0;i<(tries||5);i++){
    let r=null; try{ const x=await sb.functions.invoke('notify-order',{body:{proc_id:pid}}); r=x&&x.data; }catch(e){ r=null; }
    if(r&&r.ok)return r; if(r&&r.reason&&r.reason!=='not_ready')return r;
    await new Promise(z=>setTimeout(z,1500));
  }
  return null;
}
/* 振込先を保存する（経理の印のある人だけ。印が無ければ DB が断る） */
async function saveBank(vid,val){
  if(!sb||!vid)return false;
  const {error}=await sb.from('vendor_bank').upsert({vendor_id:vid,org:'hq',bank:String(val||'').trim()},{onConflict:'vendor_id'});
  if(error){ toast('振込先を保存できなかった（'+error.message+'）'); return false; }
  DB.bank=DB.bank||{}; DB.bank[vid]=String(val||'').trim(); return true;
}
/* 発注番号：サーバーの連番 */
/* 請求書番号：月ごとの連番（R-2611-001）。サーバーが数えるので、2人が同時に作っても重ならない */
async function allocBillNo(m){ const {data,error}=await sb.rpc('next_no',{p_org:'hq',p_name:'bill-'+m}); if(error)throw error; return 'R-'+m.slice(2,4)+m.slice(5,7)+'-'+String(+data).padStart(3,'0'); }
/* 届いた依頼（メールだけ）に、人が読み取った発注書の金額と明細を書く。merged_case などほかの列には触らない */
async function inboxFill(r){ const {error}=await sb.from('inbox').upsert({key:r.key,org:orgNew(),net:+r.net||0,tax:+r.tax||0,gross:+r.gross||0,po_lines:r.poLines||null},{onConflict:'key'}); if(error)throw error; }
/* 案件の番号（N○○・案件No AW-○○）：会社全体で1つの並び。サーバーが数えるので、チームや端末が違っても重ならない。
   案件を立てる操作は待たせないように、次の番号を1つ先に取って、この端末に持っておく（使ったら次を取る）。
   取れていないとき（電波が無いなど）だけ、今見えている案件の一番大きい番号の次を使う */
let caseNoPool=(()=>{ try{ return (JSON.parse(localStorage.getItem('aw-cno')||'[]')||[]).map(Number).filter(n=>n>0); }catch(e){ return []; } })(), caseNoBusy=false;
const caseNoKeep=()=>{ try{ localStorage.setItem('aw-cno',JSON.stringify(caseNoPool)); }catch(e){} };
async function caseNoFill(n){ n=Math.max(1,n||1); if(caseNoBusy||caseNoPool.length>=n||!ME||(ME.role!=='hq'&&ME.role!=='staff'))return; caseNoBusy=true;
  try{ const need=n-caseNoPool.length, {data,error}=await sb.rpc('next_case_no',{p_n:need}); if(!error&&+data>0){ for(let i=need-1;i>=0;i--)caseNoPool.push(+data-i); caseNoKeep(); } }catch(e){ alog('caseNo',(e&&e.message)||e); }
  caseNoBusy=false; }
function caseNoTake(){ let n=0;
  while(caseNoPool.length&&!n){ const v=caseNoPool.shift(), re=new RegExp('^[CRN]'+v+'(\\D|$)'); if(!DB.cases.some(c=>re.test(c.id)))n=v; }
  caseNoKeep(); if(!n)n=(DB.seq||0)+1; DB.seq=Math.max(DB.seq||0,n); setTimeout(()=>caseNoFill(1),0); return n; }
async function allocOrderNo(){ const {data,error}=await sb.rpc('next_no',{p_org:'hq',p_name:'order'}); if(error)throw error; return +data; }
function purgeShared(){ /* v4 では不要（行単位の delete で消える） */ }
function known(){ }

/* ---- ログイン ---- */
async function initAuth(){
  sb=window.supabase.createClient(SB_URL,SB_KEY);
  const {data:{session}}=await sb.auth.getSession(); SESSION=session;
  /* この中から supabase を直接呼ばない。auth の内部ロックを持ったまま呼ぶことになり、トークン更新と重なって詰まる。
     必ず setTimeout で外に出してから処理する */
  sb.auth.onAuthStateChange((ev,s)=>{ setTimeout(()=>onAuth(ev,s),0); });
  if(SESSION)await boot(); else render();
}
function onAuth(ev,s){
  const had=!!SESSION; SESSION=s;
  if(!s){ if(denied){ dbState=denied; denied=''; render(); return; }
    if(had||ME){ ME=null; dbState='ログインが切れました。もう一度ログインしてください'; alog('auth',ev+' signed out'); render(); } return; }
  if(ev==='TOKEN_REFRESHED')checkClock(s);
  if(!ME)boot();
}
/* 取り立てのトークンの残り時間が有効期間と大きく違う＝この端末の時計がずれている。
   ずれているとトークンが「もう切れた」と判定され続け、更新が繰り返されてログインが切れる */
let clockWarned=false;
function checkClock(s){
  if(clockWarned||!s||!s.expires_at||!s.expires_in)return;
  const left=s.expires_at-Date.now()/1000;
  if(Math.abs(left-s.expires_in)>180){ clockWarned=true; alog('clock','left='+Math.round(left)+' expires_in='+s.expires_in);
    toast('この端末の時計がずれているようです。ログインが切れやすくなるので、日付と時刻の自動設定を確かめてください'); }
}
/* 読み込みは同時に1本だけ。以前はログイン直後の通知（INITIAL_SESSION・SIGNED_IN・TOKEN_REFRESHED）ごとに
   読み込みが重ねて走り、そのたびにトークン更新が起きて、更新の回数制限に当たってログインが切れていた */
let bootP=null, bootFails=0, denied='';
function boot(){ if(!bootP)bootP=boot1().finally(()=>{ bootP=null; }); return bootP; }
async function boot1(){
  if(!SESSION||ME)return;
  if(bootFails>=3)return;     /* 続けて失敗したら自動では繰り返さない（再読み込みでやり直す） */
  try{
    let {data:me}=await sb.from('profiles').select('*').eq('id',SESSION.user.id).maybeSingle();
    if(!me){   /* 初回ログインの後で登録された人：登録（role_presets）があれば、ここで利用者として作る */
      try{ await sb.rpc('ensure_profile'); const r=await sb.from('profiles').select('*').eq('id',SESSION.user.id).maybeSingle(); me=r.data; }catch(e){ alog('ensure_profile',(e&&e.message)||e); } }
    if(!me||['hq','staff','viewer'].indexOf(me.role)<0){   /* 登録の無いメールアドレス：何も読み込まない */
      denied='このメールアドレスは台帳に登録されていません。管理者に登録を頼んでください（'+((SESSION.user&&SESSION.user.email)||'')+'）';
      alog('auth','not registered'); dbState=denied; toast(denied); try{ await sb.auth.signOut(); }catch(e){} SESSION=null; ME=null; dbState=denied; render(); return; }
    ME=me; try{ ORGS=await fetchAll('orgs'); }catch(e){ ORGS=[]; alog('orgs',(e&&e.message)||e); } ORG=orgPick();
    await dbLoad();
    /* 本部の人が初めての端末で開いたとき：本部に案件が無ければ「全チーム」（見るだけ）で始める。0件の「本部」で始まると、そこで立てた案件がどのチームの数字にも入らない */
    if(!orgPicked&&orgMulti()&&ORG==='hq'&&!DB.cases.length){ ORG=ORG_ALL; await dbLoad(); }
    dbSubscribe(); bootFails=0; render(); caseNoFill(1);
    await reloadInbox();
  }catch(e){ bootFails++; ME=null; dbState='読み込めなかった：'+String((e&&e.message)||e)+'。ページを再読み込みしてください'; alog('boot ERR',(e&&e.message)||e); toast(dbState); render(); }
}
async function sendMagicLink(email){
  const {error}=await sb.auth.signInWithOtp({email,options:{emailRedirectTo:location.origin+location.pathname}});
  if(error){toast('送れなかった：'+error.message);return false;}
  toast('ログイン用のリンクをメールで送った。メールのリンクを開くと入れます'); return true;
}
async function signOut(){ await sb.auth.signOut(); ME=null; SESSION=null; location.reload(); }

/* 要確認の印（あとで／もう一度知らせた）。変えるたびにその場で書く（ほかの保存とは別。失敗したら元に戻す） */
async function ckMarkSave(row){ if(!sb||(ME&&ME.role==='viewer'))return false;
  const r=Object.assign({kind:'later',until:null,sig:'',by:(ME&&ME.name)||'',at:new Date().toISOString()},row);
  const {error}=await sb.from('check_marks').upsert(r,{onConflict:'org,key,kind'}); if(error){ alog('check_marks',error.message||error); return false; }
  DB.ckm=(DB.ckm||[]).filter(x=>!(x.org===r.org&&x.key===r.key&&x.kind===r.kind)).concat([r]); return true; }
async function ckMarkDel(org,key,kind){ return ckMarkSave({org,key,kind,until:'2000-01-01',sig:'-'}); }   /* 消さずに、期限の切れた印にする */
/* 業者の登録の内容の変更の申請：反映（DB が vendors に写す）・差し戻し。管理者だけ（DB が断る） */
async function vchgDone(id,st,note){ if(!sb)return false;
  const {data,error}=await sb.rpc('vendor_change_done',{p_id:id,p_st:st,p_note:note||''}); if(error||data!==true){ alog('vendor_changes',(error&&error.message)||'no'); return false; }
  return true; }
