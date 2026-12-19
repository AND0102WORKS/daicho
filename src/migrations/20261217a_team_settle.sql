-- 2026-12-17 月末の精算書（足すだけ）。チームごと・月ごとに、本部とチームのあいだでやり取りする額を、データベースの1か所で計算する。
--  数える月＝案件を完工にした月（cases.done）。金額は税抜。
--  ① 自分の顧客の売上（チームから頼まれた案件は入れない）  ② 本部から頼まれた仕事  ③ ほかのチームから頼まれた仕事
--  ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）  ⑤ 本部が代わりに払った業者代（下書きの発注・チームに頼んだ分・チームが払う業者は入れない）
--  ⑥ 本部の取り分＝①×チームの率（orgs.rate）。 差し引き＝①＋②＋③−④−⑤−⑥
--  頼んだ／頼まれた仕事の金額は、どちらの側でも「頼んだ側の発注金額」を使う（片方だけ直しても食い違わない）
create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  -- ① 自分の顧客の売上
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'client',x.client,'prop',x.prop,'done',x.done,'amt',x.amt) order by x.done,x.id),'[]'), coalesce(sum(x.amt),0)
    into a, s1 from (select cs.id,cs.client,cs.prop,cs.done,(coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint amt from cases cs
      where cs.org=p_org and coalesce(cs.from_order,'')='' and to_char(cs.done,'YYYY-MM')=p_month) x;
  -- ②③ 頼まれた仕事（金額は頼んだ側の発注金額）
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org='hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org='hq'),0),
         coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org<>'hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org<>'hq'),0)
    into b, s2, c, s3 from (select cs.id,cs.from_org,cs.prop,cs.done,od.no,coalesce(od.kind,'') naiyo,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from cases cs join orders od on od.id=cs.from_order
      where cs.org=p_org and coalesce(cs.from_order,'')<>'' and to_char(cs.done,'YYYY-MM')=p_month) x;
  -- ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）
  select coalesce(jsonb_agg(jsonb_build_object('to',x.to_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.no),'[]'), coalesce(sum(x.amt),0)
    into d, s4 from (select od.to_org,od.no,mine.prop,coalesce(od.kind,'') naiyo,rc.done,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
      where od.org=p_org and coalesce(od.to_org,'')<>'' and to_char(rc.done,'YYYY-MM')=p_month) x;
  -- ⑤ 本部が代わりに払った業者代／参考：チームが払う業者への発注
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by=''),'[]'),
         coalesce(sum(x.amt) filter (where x.pay_by=''),0),
         coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by<>''),'[]')
    into e, s5, r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt,coalesce(v.pay_by,'') pay_by
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        left join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',s1+s2+s3-s4-s5-s6);
end $$;
revoke execute on function team_settle(text,text) from public, anon;
grant execute on function team_settle(text,text) to authenticated;

-- 月の締め：本部の管理者が「この月を締める」を押したときの控え。締めたあとは、案件を直しても精算書の数字は変わらない
create table if not exists team_settles (
  org text not null references orgs(id),
  month text not null,
  data jsonb not null,
  closed_by text default '',
  closed_at timestamptz default now(),
  primary key (org, month)
);
alter table team_settles enable row level security;
drop policy if exists sel_team_settles on team_settles; create policy sel_team_settles on team_settles for select using (my_role()='hq' or (my_role() in ('staff','viewer') and org=my_org()));
revoke all on team_settles from anon, public;
grant select on team_settles to authenticated;
create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;
revoke execute on function team_settle_close(text,text,boolean) from public, anon;
grant execute on function team_settle_close(text,text,boolean) to authenticated;

-- 画面が読む口：締めてあれば控え、まだなら今の計算
create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;
revoke execute on function team_settle_view(text,text) from public, anon;
grant execute on function team_settle_view(text,text) to authenticated;
