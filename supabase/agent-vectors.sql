-- Run as a Supabase database administrator. Keep xiaohe_private out of
-- the Data API's exposed schemas. The public functions all run as the
-- signed-in caller, so RLS also applies inside each RPC.
begin;
create schema if not exists extensions;
create extension if not exists vector with schema extensions;
-- Existing Supabase projects may already have installed vector in public.
set local search_path = pg_catalog, extensions, public;
create schema if not exists xiaohe_private;
revoke all on schema xiaohe_private from public, anon, authenticated;
grant usage on schema xiaohe_private to authenticated;
grant usage on schema extensions to authenticated;

-- An epoch prevents a delayed upload from repopulating a cleared index.
create table if not exists xiaohe_private.vector_epochs (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  epoch bigint not null default 0 check (epoch >= 0)
);
-- NULL keeps legacy accounts opt-in. A pause or clear on one device
-- invalidates pending writes and prevents automatic rebuilds on the others.
alter table xiaohe_private.vector_epochs add column if not exists automatic boolean;
create table if not exists xiaohe_private.bge_m3_v1 (
  owner_id uuid not null references auth.users(id) on delete cascade,
  doc_hash text not null check (doc_hash ~ '^[0-9a-f]{64}$'),
  embedding vector(1024) not null check (vector_norm(embedding) between 0.999 and 1.001),
  created_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, doc_hash)
);
alter table xiaohe_private.vector_epochs enable row level security;
alter table xiaohe_private.bge_m3_v1 enable row level security;
-- Supabase anonymous sign-ins also use the authenticated role. Keep
-- transient guest sessions out of both RPCs and the underlying tables.
create or replace function xiaohe_private.index_owner()
returns uuid language sql stable security invoker set search_path = ''
as $$
  select case when coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    then auth.uid() end;
$$;
drop policy if exists own_epoch on xiaohe_private.vector_epochs;
create policy own_epoch on xiaohe_private.vector_epochs
  for all to authenticated using (owner_id = (select xiaohe_private.index_owner()))
  with check (owner_id = (select xiaohe_private.index_owner()));
drop policy if exists own_vector on xiaohe_private.bge_m3_v1;
create policy own_vector on xiaohe_private.bge_m3_v1
  for all to authenticated using (owner_id = (select xiaohe_private.index_owner()))
  with check (owner_id = (select xiaohe_private.index_owner()));
revoke all on xiaohe_private.vector_epochs, xiaohe_private.bge_m3_v1 from public, anon, authenticated;
grant select, insert (owner_id), update (epoch, automatic) on xiaohe_private.vector_epochs to authenticated;
grant select, insert (owner_id, doc_hash, embedding), delete on xiaohe_private.bge_m3_v1 to authenticated;

create or replace function xiaohe_private.require_owner(p_owner uuid)
returns void language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_owner is null or xiaohe_private.index_owner() is distinct from p_owner then
    raise exception 'VECTOR_OWNER_CHANGED' using errcode = '42501';
  end if;
end;
$$;

create or replace function xiaohe_private.require_hashes(p_hashes text[])
returns void language plpgsql immutable security invoker set search_path = ''
as $$
begin
  if p_hashes is null or cardinality(p_hashes) > 4096 or array_ndims(p_hashes) > 1
    or exists (select 1 from unnest(p_hashes) h where h is null or h !~ '^[0-9a-f]{64}$') then
    raise exception 'INVALID_VECTOR_HASHES' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.xiaohe_vector_auto(p_owner uuid, p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  perform xiaohe_private.require_owner(p_owner);
  if p_enabled is null then
    raise exception 'INVALID_VECTOR_PREFERENCE' using errcode = '22023';
  end if;
  insert into xiaohe_private.vector_epochs(owner_id) values (p_owner)
    on conflict (owner_id) do nothing;
  update xiaohe_private.vector_epochs
    set automatic = p_enabled, epoch = epoch + case when p_enabled then 0 else 1 end
    where owner_id = p_owner and automatic is distinct from p_enabled;
  return p_enabled;
end;
$$;

create or replace function public.xiaohe_vector_known(p_owner uuid, p_hashes text[])
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
begin
  perform xiaohe_private.require_owner(p_owner);
  perform xiaohe_private.require_hashes(p_hashes);
  return jsonb_build_object(
    'automatic', (select automatic from xiaohe_private.vector_epochs where owner_id = p_owner),
    'epoch', coalesce((select epoch from xiaohe_private.vector_epochs where owner_id = p_owner), 0),
    'hashes', array(select doc_hash from xiaohe_private.bge_m3_v1
      where owner_id = p_owner and doc_hash = any(p_hashes))
  );
end;
$$;

create or replace function public.xiaohe_vector_upsert(p_owner uuid, p_epoch bigint, p_items jsonb)
returns integer language plpgsql security invoker set search_path = pg_catalog, extensions, public
as $$
declare
  current_epoch bigint;
  saved integer;
begin
  perform xiaohe_private.require_owner(p_owner);
  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) not between 1 and 64
    or pg_column_size(p_items) > 2097152 then
    raise exception 'INVALID_VECTOR_BATCH' using errcode = '22023';
  end if;
  insert into xiaohe_private.vector_epochs(owner_id) values (p_owner)
    on conflict (owner_id) do nothing;
  select epoch into current_epoch from xiaohe_private.vector_epochs
    where owner_id = p_owner and automatic is not false for update;
  if current_epoch is null or p_epoch is distinct from current_epoch then
    raise exception 'VECTOR_INDEX_CLEARED' using errcode = '22023';
  end if;
  -- pgvector rejects NaN, infinity and the wrong dimension. The table
  -- additionally requires unit vectors, including when a batch is retried.
  insert into xiaohe_private.bge_m3_v1 (owner_id, doc_hash, embedding)
    select p_owner, item.doc_hash, item.embedding::text::vector(1024)
    from jsonb_to_recordset(p_items) as item(doc_hash text, embedding jsonb)
    on conflict (owner_id, doc_hash) do nothing;
  get diagnostics saved = row_count;
  -- Serialize quota enforcement with the per-account epoch lock above.
  if saved > 0 then
    delete from xiaohe_private.bge_m3_v1
      where owner_id = p_owner and doc_hash in (
        select old.doc_hash from xiaohe_private.bge_m3_v1 old
        where old.owner_id = p_owner
        order by old.created_at desc, old.doc_hash offset 4096
      );
  end if;
  return saved;
end;
$$;

-- Exact cosine search within this request's current, permitted hash set.
-- No cross-account approximate index and no return of raw vector values.
create or replace function public.xiaohe_vector_match(
  p_owner uuid, p_query real[], p_hashes text[], p_limit integer
)
returns table (doc_hash text, score double precision)
language plpgsql stable security invoker set search_path = pg_catalog, extensions, public
as $$
declare
  query_vector vector(1024);
begin
  perform xiaohe_private.require_owner(p_owner);
  perform xiaohe_private.require_hashes(p_hashes);
  if p_limit is null or p_limit not between 1 and 128 or p_query is null
    or cardinality(p_query) <> 1024 or array_ndims(p_query) <> 1 then
    raise exception 'INVALID_VECTOR_QUERY' using errcode = '22023';
  end if;
  query_vector := p_query::vector(1024);
  if vector_norm(query_vector) not between 0.999 and 1.001 then
    raise exception 'INVALID_VECTOR_QUERY' using errcode = '22023';
  end if;
  return query
    select v.doc_hash, 1.0 - (v.embedding <=> query_vector) as score
      from xiaohe_private.bge_m3_v1 v
      where v.owner_id = p_owner and v.doc_hash = any(p_hashes)
      order by score desc, v.doc_hash limit p_limit;
end;
$$;

create or replace function public.xiaohe_vector_clear(p_owner uuid)
returns bigint language plpgsql security invoker set search_path = ''
as $$
declare
  new_epoch bigint;
begin
  perform xiaohe_private.require_owner(p_owner);
  insert into xiaohe_private.vector_epochs(owner_id) values (p_owner)
    on conflict (owner_id) do nothing;
  update xiaohe_private.vector_epochs set epoch = epoch + 1, automatic = false where owner_id = p_owner
    returning epoch into new_epoch;
  delete from xiaohe_private.bge_m3_v1 where owner_id = p_owner;
  return new_epoch;
end;
$$;

revoke execute on function
  public.xiaohe_vector_auto(uuid,boolean),
  xiaohe_private.index_owner(),
  xiaohe_private.require_owner(uuid), xiaohe_private.require_hashes(text[]),
  public.xiaohe_vector_known(uuid,text[]), public.xiaohe_vector_upsert(uuid,bigint,jsonb),
  public.xiaohe_vector_match(uuid,real[],text[],integer), public.xiaohe_vector_clear(uuid)
  from public, anon, authenticated;
grant execute on function
  public.xiaohe_vector_auto(uuid,boolean),
  xiaohe_private.index_owner(),
  xiaohe_private.require_owner(uuid), xiaohe_private.require_hashes(text[]),
  public.xiaohe_vector_known(uuid,text[]), public.xiaohe_vector_upsert(uuid,bigint,jsonb),
  public.xiaohe_vector_match(uuid,real[],text[],integer), public.xiaohe_vector_clear(uuid)
  to authenticated;
notify pgrst, 'reload schema';
commit;
