// 来月の休みの予定を、まだ出していない職人に、携帯の通知で知らせる（毎月10日と14日の朝9時。締切は15日）。
// 呼ぶのは Supabase の中の定期の仕組み（pg_cron → pg_net）だけ。人や画面からは呼ばない。
//   ・verify_jwt は切る。代わりに、ヘッダー x-cron-key が、表 app_secrets の CRON_KEY と同じかを確かめる
//   ・相手：vendors.sched（予定を管理する）が付いていて、使用中で、来月分の days_off.submitted_at が空の人
//   ・{dry:true} を送ると、送らずに「だれに送るか」の人数だけ返す（確かめ用）
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const SITE = (Deno.env.get("SITE_URL") || "https://and0102works.github.io/daicho/").replace(/\/?$/, "/");

Deno.serve(async (req) => {
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const sec = async (name: string) => Deno.env.get(name) || ((await db.from("app_secrets").select("value").eq("name", name).maybeSingle()).data?.value as string) || "";
    const key = await sec("CRON_KEY");
    if (!key || req.headers.get("x-cron-key") !== key) return json({ ok: false, reason: "forbidden" }, 403);
    let dry = false;
    try { dry = !!(await req.json())?.dry; } catch (_e) { /* 本文なし */ }

    // 来月（日本の時刻で）
    const jst = new Date(Date.now() + 9 * 3600 * 1000);
    const y = jst.getUTCFullYear(), m = jst.getUTCMonth() + 1, ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const month = `${ny}-${String(nm).padStart(2, "0")}`;

    const { data: vs } = await db.from("vendors").select("id,org,name,token").eq("sched", true).eq("active", true);
    const { data: done } = await db.from("days_off").select("org,who").eq("month", month).not("submitted_at", "is", null);
    const got = new Set((done || []).map((d) => d.org + "|" + d.who));
    const todo = (vs || []).filter((v) => v.token && !got.has(v.org + "|" + v.name));
    if (dry) return json({ ok: true, dry: true, month, sched: (vs || []).length, submitted: got.size, todo: todo.length });

    const pub = await sec("VAPID_PUBLIC_KEY"), priv = await sec("VAPID_PRIVATE_KEY");
    if (!pub || !priv) return json({ ok: false, reason: "no_push_key", month, todo: todo.length });
    webpush.setVapidDetails((await sec("VAPID_SUBJECT")) || "mailto:noreply@example.com", pub, priv);
    let people = 0, sent = 0;
    const log: { org: string; order_id: string; vendor_id: string; kind: string; ok: boolean; detail: string }[] = [];
    for (const v of todo) {
      const { data: co } = await db.from("settings").select("value").eq("org", v.org).eq("key", "co").maybeSingle();
      const company = (co?.value as { name?: string } | null)?.name || "アンドワークス株式会社";
      const { data: subs } = await db.from("vendor_push").select("id,endpoint,p256dh,auth").eq("vendor_id", v.id);
      if (!(subs || []).length) continue;   // 通知を受ける設定をしていない人
      const payload = JSON.stringify({ title: `${company}：${nm}月の休みの予定を出してください`, body: `締切は15日です。「予定」から、${nm}月の休みの日を選んで出してください`, url: `${SITE}me.html?t=${v.token}` });
      let n = 0;
      for (const s of subs || []) {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24 * 2 }); n++; }
        catch (e) { const code = (e as { statusCode?: number }).statusCode || 0; if (code === 404 || code === 410) await db.from("vendor_push").delete().eq("id", s.id); }
      }
      if (n) { people++; sent += n; }
      log.push({ org: v.org, order_id: "", vendor_id: v.id, kind: "push", ok: n > 0, detail: `予定のお知らせ（${month}） ${n}/${(subs || []).length}台` });
    }
    if (log.length) await db.from("notify_log").insert(log);
    return json({ ok: true, month, todo: todo.length, people, sent });
  } catch (e) {
    return json({ ok: false, reason: "failed", detail: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
