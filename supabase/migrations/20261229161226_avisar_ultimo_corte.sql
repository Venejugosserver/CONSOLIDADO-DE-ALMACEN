alter table public.almacen_cortes add column publicado_en timestamptz;

create index almacen_cortes_ultimo_publicado on public.almacen_cortes (publicado_en desc)
where publicado_en is not null;

create function almacen_privado.avisar_corte_publicado() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.publicado_en := clock_timestamp();
  insert into public.almacen_avisos (clave) values ('ultimo-corte')
  on conflict (clave) do update set revision = almacen_avisos.revision + 1;
  return new;
end;
$$;

revoke all on function almacen_privado.avisar_corte_publicado() from public, anon, authenticated;

create trigger avisar_corte_publicado before insert or update of id on public.almacen_cortes
for each row when (new.publicado_en is not null)
execute function almacen_privado.avisar_corte_publicado();
