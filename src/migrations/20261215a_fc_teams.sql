-- 2026-12-15 フランチャイズの仕切りの土台：本部＋チーム（A〜D）。足すだけ（表・列・行を消さない、型を変えない）
--  ・orgs（所属）にチームの情報を足す：種類（本部／直営／別会社）・本部の取り分の率・代表・並び順・色・使うか
--  ・チームの人（role=staff、org=チーム）は自分のチームの案件・顧客だけ。業者と単価表は全チーム共通で読める。業者を足す・直すのは本部だけ
--  ・設定（statuses・kinds など）はチームに無ければ本部のものを使う（org_of）
alter table orgs add column if not exists kind text default '直営';     -- 本部／直営／別会社
alter table orgs add column if not exists rate numeric default 0;       -- 本部の取り分（%）
alter table orgs add column if not exists rep text default '';          -- 代表
alter table orgs add column if not exists sort int default 0;           -- 並び順
alter table orgs add column if not exists color text default '';        -- 切り替えの印の色
alter table orgs add column if not exists active boolean default true;  -- 使うか（止めたチームは切り替えに出ない）
update orgs set kind='本部' where id='hq' and kind='直営';
insert into orgs(id,name,kind,rate,sort,color) values
  ('fc_a','Aチーム','直営',0,1,'#3B6EA8'),('fc_b','Bチーム','別会社',10,2,'#5B8C5A'),
  ('fc_c','Cチーム','別会社',10,3,'#A0763A'),('fc_d','Dチーム','別会社',10,4,'#7A5C99')
on conflict (id) do nothing;
drop policy if exists ins_orgs on orgs; create policy ins_orgs on orgs for insert with check (my_role()='hq');
drop policy if exists upd_orgs on orgs; create policy upd_orgs on orgs for update using (my_role()='hq');
grant select, insert, update on orgs to authenticated;

-- 業者・単価表：全チームで共通に読む。業者を足す・直す・消すのは本部だけ。単価表はチームが自分の分を足せる
drop policy if exists sel_vendors on vendors; create policy sel_vendors on vendors for select using (my_role() in ('hq','staff','viewer'));
drop policy if exists ins_vendors on vendors; create policy ins_vendors on vendors for insert with check (my_role()='hq');
drop policy if exists upd_vendors on vendors; create policy upd_vendors on vendors for update using (my_role()='hq');
drop policy if exists del_vendors on vendors; create policy del_vendors on vendors for delete using (my_role()='hq');
drop policy if exists sel_prices on prices; create policy sel_prices on prices for select using (my_role() in ('hq','staff','viewer'));
-- 設定：チームの人は本部の設定も読める（チームに無い設定は本部のものを使う）
drop policy if exists sel_settings on settings; create policy sel_settings on settings for select using (my_role()='hq' or org=my_org() or (org='hq' and my_role() in ('staff','viewer')));

-- その設定を持っている所属：チームに無ければ本部
create or replace function org_of(p_org text, p_key text) returns text
language sql stable security definer set search_path = public as $$
  select case when exists(select 1 from settings where org=p_org and key=p_key) then p_org else 'hq' end $$;
revoke execute on function org_of(text,text) from public;
grant execute on function org_of(text,text) to anon, authenticated;

-- チームの設定が無いときは本部の設定を見る（職種の役目・検査の点数・ファイルのフォルダ・アフター対応のステータス）
create or replace function kind_role(p_org text, p_kind text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(x->>'k','') from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'n'=p_kind limit 1),
    case p_kind when 'AW検査' then 'insp' when '検査' then 'insp' when '自社施工' then 'own' when '現地調査' then 'survey' when '清掃' then 'clean' when '鍵交換' then 'key' else '' end) $$;
create or replace function kind_name(p_org text, p_role text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x->>'n' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'k'=p_role limit 1),
    case p_role when 'insp' then 'AW検査' when 'own' then '自社施工' when 'survey' then '現地調査' when 'clean' then '清掃' when 'key' then '鍵交換' else '' end) $$;
create or replace function my_inspections(p_token text, p_from date, p_to date)
returns table(proc_id text, madori text, madori_guess boolean, self_lines int, works jsonb, photos int, cfg jsonb)
language sql security definer stable set search_path = public as $$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from public.lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from public.lines l where l.case_id=c.id and l.kind=public.kind_name(c.org,'own') and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from public.reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from public.procs q where q.case_id=c.id and q.id<>p.id and public.kind_role(q.org,q.kind) not in ('insp','survey')),
    (select count(*)::int from public.photos f where f.case_id=c.id),
    (select value from public.settings s where s.org=public.org_of(c.org,'cfg') and s.key='cfg')
  from public.vendors v join public.procs p on p.who=v.name join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and public.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $$;
create or replace function file_folder_share(p_org text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select case when exists(select 1 from settings s where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and jsonb_typeof(s.value)='array')
    then coalesce((select bool_or(coalesce((x->>'share')::boolean,false)) from settings s, jsonb_array_elements(s.value) x where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and x->>'n'=p_kind),false)
    else p_kind in ('図面','現場資料') end $$;
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,''),
    'after',exists(select 1 from afters a where a.case_id=o.case_id
       and coalesce((select x->>'k' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x where s.org=org_of(o.org,'after_sts') and s.key='after_sts' and x->>'n'=a.st limit 1), case when a.st='見送り' then 'drop' else '' end)<>'drop'
       and (a.kind='入居中修繕' or a.recv_date is null or a.recv_date <= (o.created_at at time zone 'Asia/Tokyo')::date)))
  from orders o join cases c on c.id=o.case_id where o.token=p_token $$;

-- 利用者：所属（チーム）も返す・所属を決めて保存する（本部の管理者だけ）。管理者（hq）は本部の所属にする
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid(),'org',p.org,
        'invited',(select r.invited_at from role_presets r where lower(r.email)=lower(p.email))) x from profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false,'org',r.org,'invited',r.invited_at) from role_presets r
        where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
create or replace function staff_user_save_org(p_email text, p_name text, p_role text, p_fin boolean, p_org text) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email,''))); v_org text := case when p_role='hq' then 'hq' else coalesce(nullif(p_org,''),'hq') end;
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  if not exists (select 1 from orgs where id=v_org) then raise exception 'そのチームは無い'; end if;
  perform staff_user_save(p_email,p_name,p_role,p_fin);
  update profiles set org=v_org where lower(email)=em;
  update role_presets set org=v_org where lower(email)=em;
  return 'ok';
end $$;
revoke execute on function staff_users() from public, anon;
revoke execute on function staff_user_save_org(text,text,text,boolean,text) from public, anon;
grant execute on function staff_users() to authenticated;
grant execute on function staff_user_save_org(text,text,text,boolean,text) to authenticated;

-- 業者は全チーム共通（名前は会社で1つ）：チームの工程・発注にも業者の番号を付ける（所属で絞らない）
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.who,'')='' then new.vendor_id := null;
  else new.vendor_id := (select v.id from vendors v where v.name=new.who limit 1); end if;
  return new;
end $$;
create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if tg_op='UPDATE' and new.name is distinct from old.name then
    foreach t in array array['procs','lines','orders','reports','invoices','photos','prices'] loop
      execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
    end loop;
    foreach t in array array['payments','days_off'] loop   -- 名前が主キーに入っている表：同じ月の行が既にあれば、そのままにする
      begin execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
      exception when unique_violation then null; end;
    end loop;
  end if;
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('update %I set vendor_id=$2 where who=$1 and vendor_id is distinct from $2', t) using new.name, new.id;
  end loop;
  return null;
end $$;
