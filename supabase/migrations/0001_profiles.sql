begin;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique,
  bio text default '',
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
-- Políticas permissivas são somadas. Não instalar sobre regras desconhecidas.
do $$
begin
  if exists (select from pg_policies where schemaname='public' and tablename='profiles'
             and policyname not in ('orbit_read_self','orbit_update_self')) then
    raise exception 'Revise as políticas existentes de profiles antes de prosseguir';
  end if;
end $$;

revoke all on public.profiles from public, anon, authenticated;
grant select, update (username, bio) on public.profiles to authenticated;

drop policy if exists orbit_read_self on public.profiles;
create policy orbit_read_self on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
drop policy if exists orbit_update_self on public.profiles;
create policy orbit_update_self on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- O cliente usa PATCH. A linha deve existir antes da primeira edição.
create or replace function public.orbit_create_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, nullif(btrim(new.raw_user_meta_data ->> 'username'), ''))
  on conflict do nothing;
  -- Um nome repetido não deve impedir o cadastro nem mudar o dono do nome.
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;
revoke all on function public.orbit_create_profile() from public, anon, authenticated;

drop trigger if exists orbit_create_profile on auth.users;
create trigger orbit_create_profile after insert on auth.users
  for each row execute function public.orbit_create_profile();

insert into public.profiles (id, username)
select id, nullif(btrim(raw_user_meta_data ->> 'username'), '') from auth.users
order by created_at, id on conflict do nothing;
insert into public.profiles (id)
select id from auth.users where true on conflict (id) do nothing;

create or replace function public.orbit_touch_profile()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.orbit_touch_profile() from public, anon, authenticated;
drop trigger if exists orbit_touch_profile on public.profiles;
create trigger orbit_touch_profile before update on public.profiles
  for each row execute function public.orbit_touch_profile();

commit;
