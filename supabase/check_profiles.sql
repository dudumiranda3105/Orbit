-- Verificação local após a migração. Falha se as permissões forem ampliadas.
do $$
begin
  if not exists (select from pg_class where oid='public.profiles'::regclass and relrowsecurity)
     or has_table_privilege('anon','public.profiles','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated','public.profiles','INSERT,DELETE')
     or has_column_privilege('authenticated','public.profiles','id','UPDATE')
     or not has_column_privilege('authenticated','public.profiles','bio','UPDATE')
     or not has_column_privilege('authenticated','public.profiles','username','UPDATE')
     or not has_table_privilege('authenticated','public.profiles','SELECT')
     or (select count(*) from pg_policies where schemaname='public' and tablename='profiles') <> 2
  then raise exception 'Confira RLS e permissões de profiles';
  end if;
end $$;
