// 業者ページ：案件の写真を見る（現地調査など、ほかの人が入れた写真も）。
// 呼び出しは業者ページのリンク（vendors.token）と工程 id。その業者の工程（打診中も含む）の案件の写真だけ返す。
//   POST {token, proc}            → 写真の一覧 {photos:[{id,cat,phase,mine}]}
//   proc の代わりに "M:<案件 id>" ＝ 案件のメンバー（発注していないが、会社が見せることにした業者）として見る
//   GET  ?t=<token>&p=<proc>&i=<写真 id> → 写真そのもの（画像）
//   GET  ?t=<token>&p=<proc>&f=<ファイル id> → 案件のファイル（図面・資料）。「業者に見せる」が付いたものだけ。一覧は RPC my_case_files
//        f が KF で始まるとき ＝ 顧客（管理会社）の共通ファイル。その案件の顧客の、業者に見せるフォルダのものだけ。一覧は RPC my_client_files
//   POST {token, proc, del:<写真 id>} → 自分が入れた写真を外す {ok}（完了報告が承認される前だけ。登録と本体をまとめて消す）
//   業者ページは保存領域を直接は見ない・消さない（見る・外すはここを通す）
// 写真の場所（path）や期限つきリンクは返さない：場所にはほかの業者のフォルダ名（＝その業者のリンク）が入っているため、画像はここを通して渡す。
import { createClient } from "jsr:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
function client(schema: string | null) {
  const sc = schema === "test" ? "test" : "public";
  return { bucket: sc === "test" ? "reports-test" : "reports",
    db: createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: sc }, auth: { persistSession: false } }) };
}
// その業者の、その工程の案件 id（無ければ null）
async function caseOf(db: ReturnType<typeof client>["db"], token: string, proc: string) {
  const { data: v } = await db.from("vendors").select("id,name,org").eq("token", token).eq("active", true).maybeSingle();
  if (!v) return null;
  if (proc.startsWith("M:")) {   // 案件のメンバー（見るだけ）："M:<案件 id>"。会社がその案件のメンバーに足した業者だけ
    const { data: m } = await db.from("case_members").select("case_id").eq("case_id", proc.slice(2)).eq("vendor_id", v.id).maybeSingle();
    return m ? { case_id: m.case_id as string, vid: v.id as string, org: v.org as string } : null;
  }
  const { data: p } = await db.from("procs").select("case_id").eq("id", proc).eq("vendor_id", v.id).maybeSingle();   // 業者は名前でなく番号で確かめる
  return p ? { case_id: p.case_id as string, vid: v.id as string, org: v.org as string } : null;
}
// 「社内だけ」にした写真の区分（設定 → ファイル・写真）。その区分の写真は業者に渡さない（本人が入れた写真は別）
async function hiddenCats(db: ReturnType<typeof client>["db"], org: string) {
  const { data } = await db.from("settings").select("value").eq("org", org).eq("key", "photo_cats").maybeSingle();
  const v = data && Array.isArray(data.value) ? data.value : [];
  return new Set<string>(v.filter((x: { hide?: boolean }) => x && x.hide).map((x: { n?: string }) => String(x.n)));
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") {
      const u = new URL(req.url), t = u.searchParams.get("t") || "", p = u.searchParams.get("p") || "", i = u.searchParams.get("i") || "", fid = u.searchParams.get("f") || "";
      const { db, bucket } = client(u.searchParams.get("s"));
      const c = t && p && (i || fid) ? await caseOf(db, t, p) : null;
      if (!c) return new Response("not found", { status: 404, headers: cors });
      if (fid) {   // 案件のファイル（図面・資料）。「業者に見せる」が付いたものだけ。KF… は顧客の共通ファイル（その案件の顧客のもの）
        let cf: { path: string; name: string; mime: string } | null = null;
        if (fid.startsWith("KF")) {
          const { data: cs } = await db.from("cases").select("client_id").eq("id", c.case_id).maybeSingle();
          if (cs && cs.client_id) ({ data: cf } = await db.from("client_files").select("path,name,mime").eq("id", fid).eq("client_id", cs.client_id).eq("share", true).maybeSingle());
        } else ({ data: cf } = await db.from("case_files").select("path,name,mime").eq("id", fid).eq("case_id", c.case_id).eq("share", true).maybeSingle());
        if (!cf) return new Response("not found", { status: 404, headers: cors });
        const { data: fb } = await db.storage.from(bucket).download(cf.path);
        if (!fb) return new Response("not found", { status: 404, headers: cors });
        return new Response(fb, { headers: { ...cors, "Content-Type": cf.mime || fb.type || "application/octet-stream",
          "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(cf.name || "file"), "Cache-Control": "private, max-age=600" } });
      }
      const { data: f } = await db.from("photos").select("path,cat,vendor_id").eq("id", i).eq("case_id", c.case_id).maybeSingle();
      if (!f || (f.vendor_id !== c.vid && (await hiddenCats(db, c.org)).has(f.cat))) return new Response("not found", { status: 404, headers: cors });
      const { data: blob } = await db.storage.from(bucket).download(f.path);
      if (!blob) return new Response("not found", { status: 404, headers: cors });
      return new Response(blob, { headers: { ...cors, "Content-Type": blob.type || "image/jpeg", "Cache-Control": "private, max-age=3600" } });
    }
    const { token, proc, schema, del } = await req.json();
    const { db, bucket } = client(schema);
    const c = token && proc ? await caseOf(db, token, proc) : null;
    if (del) {   // 自分が入れた写真を外す。決まり（承認前だけ）は DB の del_my_photo
      if (!c) return json({ ok: false });
      const { data: f } = await db.from("photos").select("path").eq("id", String(del)).eq("case_id", c.case_id).eq("vendor_id", c.vid).maybeSingle();
      if (!f) return json({ ok: false });
      const { data: done } = await db.rpc("del_my_photo", { p_token: token, p_id: String(del) });
      if (done !== true) return json({ ok: false });
      await db.storage.from(bucket).remove([f.path]);
      return json({ ok: true });
    }
    if (!c) return json({ photos: [] });
    const { data: ph } = await db.from("photos").select("id,cat,phase,vendor_id,created_at").eq("case_id", c.case_id).order("created_at").limit(600);
    const hid = await hiddenCats(db, c.org);
    return json({ photos: (ph || []).filter((r) => r.vendor_id === c.vid || !hid.has(r.cat)).map((r) => ({ id: r.id, cat: r.cat, phase: r.phase, mine: r.vendor_id === c.vid })) });
  } catch (_e) {
    return json({ photos: [], error: "failed" });
  }
});
