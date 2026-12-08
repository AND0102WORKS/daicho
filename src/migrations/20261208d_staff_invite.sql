-- 2026-12-08 設定の「利用者」：台帳への招待（案内を送った日を覚えて「招待済み」と出す）。足すだけ
alter table role_presets add column if not exists invited_at timestamptz;
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid(),
        'invited',(select r.invited_at from role_presets r where lower(r.email)=lower(p.email))) x from profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false,'invited',r.invited_at) from role_presets r
        where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
-- 案内を送った（コピー・メール・LINE のどれかを押した）日を入れる。管理者だけ
create or replace function staff_user_invited(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email,'')));
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  update role_presets set invited_at=now() where lower(email)=em;
  if not found then raise exception 'この人はまだ利用者に登録されていない'; end if;
  return 'ok';
end $$;
revoke execute on function staff_user_invited(text) from public, anon;
grant execute on function staff_user_invited(text) to authenticated;
