create schema almacen_privado;
revoke all on schema almacen_privado from public, anon, authenticated;

create table almacen_privado.miembros (
  usuario uuid primary key references auth.users (id) on delete cascade,
  rol text not null check (rol in ('consulta', 'edicion'))
);

alter table almacen_privado.miembros enable row level security;
revoke all on almacen_privado.miembros from public, anon, authenticated;

create function almacen_privado.mi_rol() returns text
language sql stable security definer set search_path = '' as $$
  select rol from almacen_privado.miembros where usuario = (select auth.uid());
$$;

grant usage on schema almacen_privado to authenticated;
revoke all on function almacen_privado.mi_rol() from public, anon, authenticated;
grant execute on function almacen_privado.mi_rol() to authenticated;

create function public.almacen_mi_rol() returns text
language sql stable security invoker set search_path = '' as $$
  select almacen_privado.mi_rol();
$$;

revoke all on function public.almacen_mi_rol() from public, anon;
grant execute on function public.almacen_mi_rol() to authenticated;

create table public.almacen_archivos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(nombre) between 1 and 255),
  tipo_mime text not null default 'application/octet-stream',
  bytes bigint not null check (bytes > 0),
  cargado_en timestamptz not null default now(),
  cargado_por uuid default auth.uid() references auth.users (id) on delete set null
);

create index almacen_archivos_cargado_por on public.almacen_archivos (cargado_por);

create table public.almacen_cargas (
  fecha date not null,
  turno text not null check (turno in ('mediodia', 'cierre')),
  origen smallint not null check (origen between 0 and 3),
  archivo_id uuid references public.almacen_archivos (id),
  configuracion jsonb not null default '{}' check (jsonb_typeof(configuracion) = 'object'),
  revision uuid not null default gen_random_uuid(),
  primary key (fecha, turno, origen)
);

create index almacen_cargas_archivo_id on public.almacen_cargas (archivo_id);

create table public.almacen_cortes (
  fecha date not null,
  turno text not null check (turno in ('mediodia', 'cierre')),
  id uuid not null unique,
  decimal text not null check (decimal in (',', '.')),
  archivos jsonb not null check (jsonb_typeof(archivos) = 'array'),
  datos jsonb not null check (jsonb_typeof(datos) = 'object'),
  ajustes_hasta bigint not null default 0 check (ajustes_hasta >= 0),
  referencia jsonb check (jsonb_typeof(referencia) = 'object'),
  mediodia_id uuid,
  procesado_en timestamptz not null default now(),
  primary key (fecha, turno),
  check (
    (turno = 'mediodia' and referencia is not null and mediodia_id is null)
    or (turno = 'cierre' and referencia is null and mediodia_id is not null)
  )
);

create table public.almacen_ajustes (
  orden bigint generated always as identity primary key,
  id uuid not null unique,
  fecha date not null,
  turno text not null check (turno in ('mediodia', 'cierre', 'ambos')),
  datos jsonb not null check (
    coalesce(datos ->> 'accion', '') in ('excluir-facturas', 'excluir-filas', 'restaurar-filas')
  ),
  creado_en timestamptz not null default now(),
  creado_por uuid default auth.uid() references auth.users (id) on delete set null
);

create index almacen_ajustes_fecha_turno_orden on public.almacen_ajustes (fecha, turno, orden);
create index almacen_ajustes_creado_por on public.almacen_ajustes (creado_por);

create table public.almacen_encargados (
  linea text primary key check (length(btrim(linea)) > 0),
  nombre text not null check (length(btrim(nombre)) > 0)
);

create table public.almacen_maestro (
  id boolean primary key default true check (id),
  archivo_id uuid not null references public.almacen_archivos (id),
  hojas text[] not null check (cardinality(hojas) = 2)
);

create index almacen_maestro_archivo_id on public.almacen_maestro (archivo_id);

create table public.almacen_avisos (
  clave text primary key,
  revision bigint not null default 1
);

do $$
declare tabla text;
begin
  foreach tabla in array array[
    'almacen_archivos', 'almacen_cargas', 'almacen_cortes', 'almacen_ajustes',
    'almacen_encargados', 'almacen_maestro', 'almacen_avisos'
  ] loop
    execute format('alter table public.%I enable row level security', tabla);
    execute format('revoke all on public.%I from public, anon, authenticated', tabla);
    execute format('grant select on public.%I to authenticated', tabla);
    execute format(
      'create policy leer on public.%I for select to authenticated using ((select public.almacen_mi_rol()) is not null)',
      tabla
    );
  end loop;

  foreach tabla in array array['almacen_cargas', 'almacen_cortes', 'almacen_encargados', 'almacen_maestro'] loop
    execute format('grant insert, update on public.%I to authenticated', tabla);
    execute format(
      'create policy agregar on public.%I for insert to authenticated with check ((select public.almacen_mi_rol()) = ''edicion'')',
      tabla
    );
    execute format(
      'create policy actualizar on public.%I for update to authenticated using ((select public.almacen_mi_rol()) = ''edicion'') with check ((select public.almacen_mi_rol()) = ''edicion'')',
      tabla
    );
  end loop;
end;
$$;

grant insert on public.almacen_archivos, public.almacen_ajustes to authenticated;
revoke all on sequence public.almacen_ajustes_orden_seq from public, anon, authenticated;
grant usage on sequence public.almacen_ajustes_orden_seq to authenticated;

create policy agregar_archivo on public.almacen_archivos for insert to authenticated
with check ((select public.almacen_mi_rol()) = 'edicion' and cargado_por = (select auth.uid()));

create policy agregar_ajuste on public.almacen_ajustes for insert to authenticated
with check ((select public.almacen_mi_rol()) = 'edicion' and creado_por = (select auth.uid()));

insert into storage.buckets (id, name, public) values ('almacen-reportes', 'almacen-reportes', false);

create policy almacen_leer_reportes on storage.objects for select to authenticated
using (bucket_id = 'almacen-reportes' and (select public.almacen_mi_rol()) is not null);

create policy almacen_cargar_reportes on storage.objects for insert to authenticated
with check (
  bucket_id = 'almacen-reportes' and (select public.almacen_mi_rol()) = 'edicion'
  and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);

create function almacen_privado.avisar_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
declare clave_aviso text;
begin
  clave_aviso := case when tg_nargs = 1 then tg_argv[0] else 'jornada:' || (to_jsonb(new) ->> 'fecha') end;
  insert into public.almacen_avisos (clave) values (clave_aviso)
  on conflict (clave) do update set revision = almacen_avisos.revision + 1;
  return new;
end;
$$;

revoke all on function almacen_privado.avisar_cambio() from public, anon, authenticated;

create trigger avisar_cargas after insert or update on public.almacen_cargas
for each row execute function almacen_privado.avisar_cambio();

create trigger avisar_cortes after insert or update on public.almacen_cortes
for each row execute function almacen_privado.avisar_cambio();

create trigger avisar_ajustes after insert on public.almacen_ajustes
for each row execute function almacen_privado.avisar_cambio();

create trigger avisar_encargados after insert or update on public.almacen_encargados
for each row execute function almacen_privado.avisar_cambio('encargados');

create trigger avisar_maestro after insert or update on public.almacen_maestro
for each row execute function almacen_privado.avisar_cambio('maestro');

alter publication supabase_realtime add table public.almacen_avisos;
