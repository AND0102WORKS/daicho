-- 2026-12-22 使い始めの日を、精算にも効かせる（関数の差し替えだけ。データは変えない）
--  ① 使い始めの日（設定 vendor_from）は、チームに設定が無ければ本部の設定を使う。
--     案件をチームへ移したあと、チームの行では「設定なし＝全部出す」になっていた
--  ② 精算書（team_settle）は、使い始めの日より前に作った案件を数えない（台帳の画面で隠しているのと同じ）。締めた月の控えはそのまま
create or replace function vendor_from(p_org text) returns date
language sql stable set search_path=public as $$
  select coalesce((select nullif(value#>>'{}','')::date from settings where org=p_org and key='vendor_from'),
                  (select nullif(value#>>'{}','')::date from settings where org='hq' and key='vendor_from'), '-infinity'::date) $$;
create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint;
  vf date := vendor_from(p_org);   -- 使い始めの日：これより前に作った案件は数えない（台帳の画面で隠しているのと同じ）
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  -- ① 自分の顧客の売上
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'client',x.client,'prop',x.prop,'done',x.done,'amt',x.amt) order by x.done,x.id),'[]'), coalesce(sum(x.amt),0)
    into a, s1 from (select cs.id,cs.client,cs.prop,cs.done,(coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint amt from cases cs
      where cs.org=p_org and coalesce(cs.from_order,'')='' and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ②③ 頼まれた仕事（金額は頼んだ側の発注金額）
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org='hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org='hq'),0),
         coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org<>'hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org<>'hq'),0)
    into b, s2, c, s3 from (select cs.id,cs.from_org,cs.prop,cs.done,od.no,coalesce(od.kind,'') naiyo,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from cases cs join orders od on od.id=cs.from_order
      where cs.org=p_org and coalesce(cs.from_order,'')<>'' and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）
  select coalesce(jsonb_agg(jsonb_build_object('to',x.to_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.no),'[]'), coalesce(sum(x.amt),0)
    into d, s4 from (select od.to_org,od.no,mine.prop,coalesce(od.kind,'') naiyo,rc.done,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
      where od.org=p_org and coalesce(od.to_org,'')<>'' and to_char(rc.done,'YYYY-MM')=p_month and (mine.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ⑤ 本部が代わりに払った業者代／参考：チームが払う業者への発注
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by=''),'[]'),
         coalesce(sum(x.amt) filter (where x.pay_by=''),0),
         coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by<>''),'[]')
    into e, s5, r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt,coalesce(v.pay_by,'') pay_by
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        left join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',s1+s2+s3-s4-s5-s6);
end $$;
