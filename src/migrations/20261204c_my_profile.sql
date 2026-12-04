-- 業者ページのプロフィール（右上の名前を押す）：このページが自分のものか確かめられるよう、自分の登録の内容を返す。見るだけ
-- 口座（bank）は返さない
create or replace function my_profile(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('name',v.name,'full',v.full_name,'type',v.type,'contact',v.contact,'phone',v.phone,'email',v.email,'addr',v.addr,
    'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,'whole',coalesce(v.bill_whole,false))
  from vendors v where v.token=p_token and v.active $$;
revoke execute on function my_profile(text) from public;
grant execute on function my_profile(text) to anon, authenticated;
