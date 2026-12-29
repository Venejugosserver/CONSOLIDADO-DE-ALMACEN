create table almacen_privado.roles_por_correo (
  correo text primary key check (correo = lower(correo)),
  rol text not null check (rol in ('consulta', 'edicion'))
);

alter table almacen_privado.roles_por_correo enable row level security;
revoke all on almacen_privado.roles_por_correo from public, anon, authenticated;

create or replace function almacen_privado.mi_rol() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(miembro.rol, autorizado.rol)
  from auth.users as usuario
  left join almacen_privado.miembros as miembro on miembro.usuario = usuario.id
  left join almacen_privado.roles_por_correo as autorizado on autorizado.correo = lower(usuario.email)
  where usuario.id = (select auth.uid()) and usuario.email_confirmed_at is not null;
$$;

alter table public.almacen_cortes add column ajustes_importados jsonb not null default '{}'
  check (jsonb_typeof(ajustes_importados) = 'object');

create table public.almacen_referencias (
  fecha date primary key,
  mediodia_id uuid not null,
  datos jsonb not null check (jsonb_typeof(datos) = 'object')
);

alter table public.almacen_referencias enable row level security;
revoke all on public.almacen_referencias from public, anon, authenticated;
grant select, insert on public.almacen_referencias to authenticated;

create policy leer on public.almacen_referencias for select to authenticated
using ((select public.almacen_mi_rol()) is not null);

create policy agregar on public.almacen_referencias for insert to authenticated
with check ((select public.almacen_mi_rol()) = 'edicion');

create trigger avisar_referencias after insert on public.almacen_referencias
for each row execute function almacen_privado.avisar_cambio();

create function public.almacen_guardar_encargados(asignaciones jsonb, cortes uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
declare actualizados integer;
begin
  if (select public.almacen_mi_rol()) is distinct from 'edicion' then
    raise exception 'Esta cuenta solo tiene permiso de consulta.' using errcode = '42501';
  end if;

  update public.almacen_cortes
  set datos = jsonb_set(datos, '{encargados}', asignaciones)
  where id = any(cortes);
  get diagnostics actualizados = row_count;
  if actualizados <> cardinality(cortes) then
    raise exception 'El corte cambió en otro dispositivo. Revisa las asignaciones nuevamente.';
  end if;

  insert into public.almacen_encargados (linea, nombre)
  select par ->> 0, par ->> 1 from jsonb_array_elements(asignaciones) as par
  on conflict (linea) do update set nombre = excluded.nombre
  where almacen_encargados.nombre is distinct from excluded.nombre;
end;
$$;

revoke all on function public.almacen_guardar_encargados(jsonb, uuid[]) from public, anon;
grant execute on function public.almacen_guardar_encargados(jsonb, uuid[]) to authenticated;
