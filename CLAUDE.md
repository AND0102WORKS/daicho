# ワークス台帳 v4（アンドワークス株式会社）　※旧称：Aチーム統合台帳

原状回復工事チームの 受注→工程→発注→完工→請求 を1画面で回す台帳。データは Supabase（PostgreSQL）、画面は静的HTML（GitHub Pages）。

## 置き場
- `docs/index.html` … 台帳本体（スタッフ用。メールのリンクでログイン）。**build4.py が生成する。直接編集しない**
- `docs/me.html` … 業者・職人用スマホページ（`?t=<vendors.token>`）。発注の一覧・工程・完了報告・請求
- `docs/order.html` … 業者用の発注書・承諾ページ（`?t=<orders.token>`）
- `src/app3.src.html` … 画面コード（CSS+JS 一体。ここを直す）
- `src/store4.js` … 保存層（Supabase の読み書き・Realtime・ログイン）
- `src/build4.py` … `app3.src.html` + `store4.js` + `config.json` → `docs/index.html`
- `src/schema.sql` … DB の表・権限（RLS）・関数。変更は Supabase の migration として適用する
- `src/functions/case-photos/` … 業者ページに案件の写真と、「業者に見せる」を付けたファイル（図面・現場資料）を渡す Edge Function（Supabase に deploy。service_role は Supabase 側の環境変数だけ。verify_jwt は切り、vendors.token で確かめる）
- `src/functions/notify-order/` … 発注を業者に知らせる Edge Function（携帯の通知＝Web Push、メール＝Resend）。鍵（VAPID_PRIVATE_KEY・RESEND_API_KEY など）は Supabase 側だけ（環境変数、または service_role だけが読める表 `app_secrets`）。verify_jwt は切り、呼んだ人の役割（管理者・スタッフ）を関数の中で確かめる
- `src/functions/plan-remind/` … 来月の休みの予定を出していない職人に、携帯の通知で知らせる Edge Function。毎月10日と14日の朝9時に、Supabase の中の定期の仕組み（pg_cron → pg_net。`src/migrations/20261202i_plan_remind_cron.sql`）が呼ぶ。verify_jwt は切り、合言葉（`app_secrets` の CRON_KEY）で確かめる。`{dry:true}` で、送らずに人数だけ返す
- `docs/sw.js`・`docs/manifest.webmanifest`・`docs/icon-*.png` … 業者ページの通知（ホーム画面に追加・通知を受ける）の部品
- `docs/vendor/` … 発注書・見積書をブラウザの中だけで読む部品（外に送らない）。`pdfjs/`＝PDF の文字（pdf.js 3.11.174・日本語用 cmaps つき）、`xlsx/`＝Excel・CSV（SheetJS 0.18.5）、`tesseract/`＝写真・スキャンの OCR（tesseract.js 5.1.1＋日本語データ）。いずれも Apache-2.0
- `docs/help/` … 設定の「操作方法」の図（画面の絵）。作り物の見本データ（`test/help-mihon.sql`。実在の会社・人・物件は使わない）で実際の画面を撮ったもの。画面が変わったら `cd test && ./reset.sh` のあと `node help-shots.js` で全部撮り直す。章の文は `src/app3.src.html` の `HELP`
- `src/config.json` … Supabase の URL と公開キー（anon/publishable）。秘密鍵は置かない
- `test/` … 手元の PostgreSQL ＋ supabase-js もどきで動かすテスト（Playwright）
- `docs/test/` … **テスト用の台帳・業者ページ・発注書**（https://and0102works.github.io/daicho/test/）。同じ Supabase の中の別の棚（schema `test`）を見る。写真は `reports-test`。ログインの人と役割は本番と共通（`test.profiles` は `public.profiles` の view）
  - 2026-12-10 に本番と同じ中身で作り直した（北村さんの指示）。**ふだんの本番の直しはテスト用には入れない**。作り直すのは北村さんが言ったときだけ。`build4.py` は `docs/test/` に触らない
  - 開くとテスト用と分かる（赤い帯・赤い枠・透かし）。業者への知らせは notify-order に `schema:'test'` を渡して届く（リンクは /daicho/test/・見出し【テスト】）
  - 作り直すときだけ：`python3 src/make_test_schema.py`（→ `src/test_schema.sql`）、`python3 src/make_test_pages.py`（→ `docs/test/`）
  - 手元でテスト用を試す：`FAKESB_SCHEMA=test node run.js` など（DB の search_path を test にしておく）

## 直し方
1. `src/app3.src.html` または `src/store4.js` を直す
2. `python3 src/build4.py` で `docs/index.html` を作り直す（そのあと `python3 src/auditbuild.py` で、build4.py の中の差し替えが「当たらない 0」であることを確かめる）
3. `cd test && ./reset.sh && node run.js`（台帳）／`node pages.js`（業者ページ・発注書）／`node report.js`（完了報告〜請求）／`node ask.js`（日程の打診）／`node fix5.js`（新しい案件・発注書の確認・業者ページの発注書リンク・再読み込み）／`node hide.js`（今までの案件を隠す）／`node est.js`（見積の段）／`node modes.js`（明細の表の切り替え・原価の数量と単位）／`node drag.js`（明細の行の並べ替え）／`node kfocus.js`（区分のボタンで工程を足す）／`node site.js`（住所・鍵情報）／`node info.js`（業者ページの案件の詳細・写真）／`node cpage.js`（案件ページのタブ）／`node e2e.js`（新しい案件から請求書までの通し）／`node pdf.js`（発注書の読み取り：PDF・Excel・写真）／`node fix6.js`（洗い出しの直し：取り直し・発注済みの工程・追加金額・受注額・元に戻す・登録の無いメール）／`node pl.js`（月次：損益の表・月の案件・粗利率の低い案件・科目の編集）／`node ids.js`（業者・顧客を番号でつなぐ土台）／`node vendor.js`（協力業者のメニュー：一覧・業者のページ・招待・利用中・使用停止）／`node bill.js`（請求：月・日付の範囲・顧客ごと／物件ごと・請求書を作る・入金）／`node pay.js`（支払：月・日付の範囲・業者ごと／物件ごと・支払明細書・振込の一覧・業者ごとの支払日）／`node settei.js`（設定：事業者情報・利用者）／`node kokyaku.js`（顧客のメニュー：一覧・顧客のページ・入金日・発注書の備考テンプレート）／`node notify.js`（発注を業者に知らせる：端末の登録・発注したときの知らせと記録。業者ページの通知の案内は「使い方」の一番上だけ・開いているタブの印・右上の名前からプロフィール。実際の携帯・メールへの配信は確かめられない）／`node gyousha.js`（業者ページ：ホーム・案件の状態ごとの切り替え・下のメニュー）／`node dashin.js`（工程を組む：予定表のマスを2回押して選ぶ → 確かめの窓 → 打診する・承諾済み・やめる）／`node pin.js`（明細の表：列の固定（ピン）・備考の幅）／`node nyuko.js`（案件の入口：届いた依頼元の発注書を、確かめてから「いまある案件」にくっつける）／`node newver.js`（新しい版のお知らせ：台帳・業者ページ）／`node tsuika.js`（追加の発注書：同じ案件に2枚目が届いたら、追加受注としてくっつける）／`node status.js`（案件のステータス：一覧でその場で変える・設定で足す／名前を変える／並べ替える）／`node yotei.js`（職人が業者ページから来月の休みの予定を出す・今月の休みの希望 → 手配ボードで見る・認める）／`node shokushu.js`（職種＝工程の区分：設定で足す・名前を変える・色・並べ替える。名前を変えても検査・清掃などの特別な動きはそのまま）／`node iriguchi.js`（案件を立てる側：依頼元の物件コード・解約日・退去日・立会日の欄。発注書は物件コードが同じ案件を一番の候補にする）／`node matomete.js`（まとめて案件を立てる：依頼元の一覧表を横に映して、何件かを1つの表で入れる）／`node kensa.js`（検査の発注書：金額は載せず、その現場の全体の工事が分かる。発注の窓は区分の合わない工程を選ばない）／`node pre.js`（鍵情報は日付で絞らない・下書きの発注書・承諾の取り消し・発注の取り消しの歯止め）／`node tasu.js`（見積・発注：1行足すは区分を決めない・場所と名称の候補）／`node tanka.js`（設定の単価表：販売価格と原価を分ける・貼り付けて取り込む・見積と発注で使う）／`node yosan.js`（見積・発注：見積のタブ＝販売価格と原価、発注のタブ＝実行予算と実際原価）／`node file.js`（案件ページのファイルのタブ：フォルダ分け。業者・職人に見えるかどうかはフォルダで決まる）／`node folder.js`（設定のファイル・写真：フォルダと写真の区分を足す・消す・名前を変える）／`node anfolder.js`（ファイルのタブで、その案件だけのフォルダを作る・名前と見え方を変える・空なら消す）／`node tanto.js`（担当：案件ごとの営業担当・施工管理、営業担当が空だと先に進めない、月次の担当ごと）／`node after.js`（アフター対応：手直し・入居中修繕の一覧、最初の連絡、案件とは別のステータス、案件ページの欄）／`node type.js`（案件タイプと、協力業者の取引の種類：設定で足す・名前を変える。昔の名前の案件の付け替え）／`node after2.js`（アフター対応の第2段：ステータスを設定で変える・「待ち」が長いと黄・発注書の見出し「アフター対応依頼」・対応の日数／写真の区分の「社内だけ」）／`node sugu.js`（承諾された工程から、チェック付きで発注の窓をすぐ開く・発注のタブで単価表から実際原価をまとめて入れる・行の高さ）／`node zairyo.js`（材料・経費の子明細：項目の「＋材」・見積のタブ＝予定／発注のタブ＝実際に注文した額・注文済みの分が案件の原価と月次に入る・案件No・Amazon ビジネス／モノタロウの注文履歴の取り込み・材料の単価の呼び出し）／`node yobidashi.js`（発注の原価の呼び出し：単価の欄の候補＝単価表 → 前に発注した単価 → 実行予算／職種の見出しの「単価を入れる」／候補から単価表に登録／実行予算の残り＝下の帯と職種の見出し・打っている途中で変わる）／`node otosu.js`（業者ページの写真：パソコンから写真をつかんで落としても入る）／`node seikyu.js`（業者ページの請求：完了した物件から選んで請求書を出す・1件ずつ・期間はカレンダー（1回目＝開始日、2回目＝締日）・履歴・月まとめだけの業者・免税）／`node machi.js`（依頼元から発注メールだけ届いている依頼：先方の画面へのボタン・発注書を落として読み取る・案件にくっつける）／`node shodaku.js`（承諾済みの工程の日程を変えるとき：確認の窓・打診し直す・話が付いている）／`node tenki.js`（手で先に立てた案件と、あとから届いた発注書：記号・号室・略した名前・最近完工にした案件も候補に出す。見つからなくても「新しい案件」を最初から選ばない）／`node hajime.js`（使い始めの日：設定 vendor_from より前の工程・発注・完了報告・請求書・打診を業者ページに出さない。台帳の画面からも、その日より前に作った案件を全員共通で隠す。データは消さない）／`node rireki.js`（案件のステータスの印：準備・工事・終わりの点と何段目か／だれが・いつ変えたかの履歴：案件ページの上と概要・手か自動か）／`node help.js`（設定の操作方法：目次・章の切り替え・図が全部ある）／`node shotai.js`（設定の利用者：社内の人を台帳に招待する。足したらすぐ招待の窓・案内の文面・招待済み・ログインの欄に本人のアドレスが最初から入る）／`node hmachi.js`（業者ページ：打診を受けたあと発注書が届くまでの「発注待ち」のタブ・予定のタブの月のカレンダー（日を押すとその日の現場）・発注書の無い外注の現場に完了報告のボタンを出さない）／`node caseread.js`（案件ページの案件情報の「書類から読み取る」：空いている欄は書類の値、値が入っている欄は今のまま を最初に選び、人が選んだときだけ書き換える）／`node shashin.js`（案件ページの写真のタブ：何十枚も入れる。縮めて4枚ずつ並行で送る・送っている間の案内）／`node fc.js`（フランチャイズの仕切り：本部の人は左上で見るチームを切り替える（全チーム＝見るだけ）・チームの人は自分のチームだけ・業者と単価表は全チーム共通・設定のチーム・利用者のチーム・DB の行ごとの決まり）／`node copy.js`（読み取りの窓の左の書類：文字をなぞって選び、コピーして右の欄に貼れる。文字の無い書類は読み取った文字を重ねる）／`node member.js`（案件のメンバー：発注していない業者を案件ページの概要で足すと、業者ページの「見るだけ」で案件の詳細・写真・業者に見せるファイルが見られる。鍵情報と金額は出ない）／`node kane.js`（金額の計算をデータベース側の1か所に：案件の売上・原価・粗利・月次は DB の `case_money` が計算し、画面はその数字を出す（保存されると変わる）・発注金額のずれの点検 `order_money_check`）／`node genka.js`（原価に数える時点：下書きの発注書は「予定」で原価に入れない → 業者に出したら原価・知らせ（下書きのまま着工日を過ぎた／発注書が無い）・業者から完了報告が来ない発注を社内で確かめて完了にする）／`node kanko.js`（完工にする窓：業者の完了報告・設定で変えられるチェック・完了日・請求月・追加受注・申し送り。完工の取り消し／`node shinsei.js`（業者の追加の申請：協力業者の登録は管理者が持つ。チームの人は「業者の追加を申請」→ 管理者が確かめて「承認して登録」か「差し戻す」。支払＝本部が払う／チームが払う。DB の行ごとの決まり））／`node obi.js`（届いた依頼の帯・印を出さない設定：管理者が案件台帳の「その他」で切り替える・全員共通・データは消さない・「その他」から開ける）／`node kanryo.js`（業者ページの完了報告：承諾済みなら作業日の前のカードにも・案件の詳細の中にも「完了報告をする」。承諾前・仮の予定には出さない）／`node shinki.js`（新しい案件の窓：上に必ず見る所・下にタブ（日付＝1列／現場／そのほか）・タブに入っている欄の数・施工の開始日（cases.work_start。書類の「着工予定日」も候補に）・案件ページでも直せる）／`node hacchumoto.js`（発注元：発注書は設定の事業者情報の会社名・住所・電話と担当チーム、業者ページのカード・発注書の一覧・詳細に「発注：○チーム」。チームが2つ以上ある会社だけ。口座・登録番号は返さない）／`node kfile.js`（顧客の共通ファイル：顧客のページのファイルのタブで入れる・フォルダで業者に見せるか決まる・案件ページのファイルのタブと業者ページの案件の詳細に出る）／`node nipage.js`（読み取りの2ページ目以降：2段の見出しの片方を読み落としても数量・単位の列が分かる・1ページ目の小計のあと見出しの無い次のページも読む・ページで列の幅が違っても単位と備考がずれない）が通ること。テストごとに `./reset.sh` からやり直す。まとめて流すなら `./all.sh`
4. commit → push。GitHub Pages（`docs/`）が数十秒で更新される
5. DB の表を変えるときは `src/schema.sql` を直し、同じ SQL を Supabase の migration として適用（Claude の Supabase コネクタ `apply_migration`、または SQL Editor）

## 設計の約束
- すべての表に `org`（所属：hq＝本部、fc_a..fc_d）。本部版では全行 `hq`。後でフランチャイズを統合する前提
- 権限は RLS：`profiles.role` が `hq` なら全部、`staff` は自分の org の読み書き、`viewer` は閲覧
- JS の項目名と列名の対応は `store4.js` の `TABLES`（case→case_id、order→order_id、date→start_date、end→end_date など）
- 案件の売上・原価・粗利は DB の view `case_money` が計算する（1か所）。画面は `MONEY` に読んだ数字を出すだけ。決まりを変えるときは `case_money` を直す（画面の式は、まだ保存していない新しい案件のための控え）。原価に数えるのは、業者に出した発注書（送付済から先）の工程と、発注書の無い工程の金額。下書きの発注書の分は「予定」（`cost_plan`）
- 保存は「変わった行だけ upsert、消えた行は delete」。合流・墓標・箱分けは無い（v3 の不具合の元だった）
- 職人・業者は ログイン無し、トークン付きURL＋ `security definer` の RPC だけで読む
- id は既存の文字列 id（C1302 / P00012 / L284-c8d …）を維持。発注番号 AW-H は `next_no()` で採番

## やってはいけないこと
- `docs/index.html` を直接編集（build で消える）
- Supabase の service_role キーをリポジトリや画面に置く
- 年次案件管理 v2（Googleスプレッドシート）への書き込み
- 個人名・口座情報をコードに埋め込む（マスタはDBから読む）

## 関連
- **引き継ぎメモ：`HIKITSUGI.md`**（進め方の約束・残っている作業・決めたこと・つまずいた所。新しいトークは最初に読む。本番に入れるたびに「いまの状態」を直す）
- Artifact 版（v3、読み取り専用で残す）：claude.ai/artifact/EA7nuvuABJHoFUWbEk8Tyf
- 構成図：claude.ai/artifact/LTP17PKP78dGJMi4P6buRz
- 仕様・修正ログ：claude.ai プロジェクト「アンドワークス(ナレッジ)」の claude/38
