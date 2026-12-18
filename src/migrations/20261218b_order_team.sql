-- 業者ページ・発注書：発注元（会社の名前・住所・電話）と、どのチームからの発注か（2026-12-18）。足すだけ（関数を2つ足す）
-- 会社の情報は設定の事業者情報（settings の co、本部の行）から。口座・登録番号などは返さない。
-- チームの名前は、使っているチーム（本部以外）が2つ以上あるときだけ返す（チームの無い会社では何も出さない）。

-- 発注書のページ（order.html）：その発注書の発注元
create or replace function order_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'addr', coalesce((select s.value->>'addr' from settings s where s.org='hq' and s.key='co'),''),
    'tel',  coalesce((select s.value->>'tel'  from settings s where s.org='hq' and s.key='co'),''),
    'team', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then g.name end,
    'rep',  case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then nullif(g.rep,'') end)
  from orders o join orgs g on g.id=o.org
  where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active)
$$;
revoke execute on function order_issuer(text) from public;
grant execute on function order_issuer(text) to anon, authenticated;

-- 業者ページ（me.html）：会社の名前と、発注書ごとのチームの名前 {name, teams:{発注書のトークン: チーム名}}
create or replace function my_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when v.id is null then null else jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'teams', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 then
      coalesce((select jsonb_object_agg(o.token, g.name) from orders o join orgs g on g.id=o.org
        where o.vendor_id=v.id and coalesce(g.kind,'')<>'本部' and o.st in ('送付済','承諾','完了','請求済')),'{}'::jsonb)
      else '{}'::jsonb end) end
  from (select id from vendors where token=p_token and active) v
$$;
revoke execute on function my_issuer(text) from public;
grant execute on function my_issuer(text) to anon, authenticated;
