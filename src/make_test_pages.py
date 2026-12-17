# テスト用の台帳・業者ページ・発注書（docs/test/）を、今の本番のページから作る（2026-11-21 に作り、12/10・12/17 に作り直し）。
#   python3 src/make_test_pages.py
# 今後の本番の直しはテスト用には入れない（このスクリプトは作り直しのときだけ手で流す）。
# 違うところ：データはテスト用の棚（schema test）、写真は reports-test、画面の上に「テスト用」の帯。ログインは本番と共通。
import os
os.makedirs('docs/test', exist_ok=True)
# 開いたらすぐテスト用と分かるように：上の赤い帯・画面のふちの赤い枠・うすい「テスト用」の透かし（2026-12-10）
WM = ("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='260' height='160'>"
      "<text x='20' y='100' transform='rotate(-20 130 80)' font-size='34' font-weight='900' fill='%23B4261A' "
      "font-family='sans-serif'>テスト用</text></svg>")
BAR = ('<div id="testBar" style="position:relative;background:#B4261A;color:#fff;font-weight:900;text-align:center;'
       'padding:8px 8px;font-size:15px;letter-spacing:.05em">テスト用の台帳です（練習用。本番とは別のデータです。自由に入れて・消して大丈夫）</div>'
       '<div aria-hidden="true" style="position:fixed;inset:0;border:5px solid #B4261A;pointer-events:none;z-index:2147483001"></div>'
       '<div aria-hidden="true" style="position:fixed;inset:0;pointer-events:none;z-index:2147482999;opacity:.07;'
       'background-image:url(&quot;' + WM + '&quot;);background-repeat:repeat"></div>')

def conv(name, reps):
    s = open('docs/' + name, encoding='utf-8').read()
    for a, b, n in reps:
        c = s.count(a)
        assert c == n, (name, a[:60], c, n)
        s = s.replace(a, b)
    s = s.replace("storage.from('reports')", "storage.from('reports-test')")
    assert "from('reports')" not in s
    i = s.index('<body'); j = s.index('>', i) + 1
    s = s[:j] + BAR + s[j:]
    open('docs/test/' + name, 'w', encoding='utf-8').write(s)
    print('docs/test/' + name, len(s))

conv('index.html', [
    ("sb=window.supabase.createClient(SB_URL,SB_KEY);", "sb=window.supabase.createClient(SB_URL,SB_KEY,{db:{schema:'test'}});", 1),
    ("schema:'public'", "schema:'test'", 1),
    ("<title>ワークス台帳</title>", "<title>【テスト用】ワークス台帳</title>", 1),
    # 業者に知らせる：テスト用の棚の発注・業者・端末で知らせる（リンクはテスト用のページ、見出しに【テスト】。2026-12-10 北村さんの指示）
    ("{body:{order_id:oid}}", "{body:{order_id:oid,schema:'test'}}", 1),
    ("{body:{proc_id:pid}}", "{body:{proc_id:pid,schema:'test'}}", 1),
    # 書類の読み取りの部品（PDF・Excel・文字認識）は本番の docs/vendor/ を使う。テスト用の中には置いていないので1つ上を見る（2026-12-17）
    ("siteBaseRoot()+'vendor/", "siteBaseRoot()+'../vendor/", 3),
])
OPT = "{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}"
OPT2 = "{db:{schema:'test'},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}"
conv('me.html', [(OPT, OPT2, 1),
    ("{body:{token,proc:pid}}", "{body:{token,proc:pid,schema:'test'}}", 1),
    ("&f=${encodeURIComponent(f.id)}`", "&f=${encodeURIComponent(f.id)}&s=test`", 1),
    ("&i=${encodeURIComponent(x.id)}`", "&i=${encodeURIComponent(x.id)}&s=test`", 2),   # 写真は会社の窓口から（2026-12-16 守りの見直しで2か所）
    ("{body:{token,proc:PS.pid,del:dp.dataset.delph}}", "{body:{token,proc:PS.pid,del:dp.dataset.delph,schema:'test'}}", 1),
    ("<title>発注と工程｜アンドワークス</title>", "<title>【テスト用】発注と工程</title>", 1)])
conv('order.html', [(OPT, OPT2, 1), ("<title>発注書</title>", "<title>【テスト用】発注書</title>", 1)])

# 業者ページの携帯の通知の部品（テスト用のページの場所で動くように、同じものを置く。名前だけ【テスト】）
import shutil, json
for f in ['sw.js','icon-192.png','icon-512.png','apple-touch-icon.png']:
    shutil.copyfile('docs/' + f, 'docs/test/' + f)
m = json.load(open('docs/manifest.webmanifest', encoding='utf-8'))
m['name'] = '【テスト】' + m['name']; m['short_name'] = 'テスト業者ページ'; m['theme_color'] = '#B4261A'
open('docs/test/manifest.webmanifest', 'w', encoding='utf-8').write(json.dumps(m, ensure_ascii=False, indent=2) + '\n')
print('docs/test/ の通知の部品', 'ok')
