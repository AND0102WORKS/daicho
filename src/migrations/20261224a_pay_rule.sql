-- 2026-12-24 支払予定日が土日のときの決まり（設定の事業者情報 co.payHol：空＝そのまま／prev＝前の平日／next＝次の平日）を、業者ページにも渡す（足すだけ）
create or replace function my_pay_rule(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hol',coalesce((select s.value->>'payHol' from settings s where s.org='hq' and s.key='co'),''))
  from vendors v where v.token=p_token and v.active $$;
revoke execute on function my_pay_rule(text) from public;
grant execute on function my_pay_rule(text) to anon, authenticated;
