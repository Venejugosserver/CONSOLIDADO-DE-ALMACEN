create table almacen_privado.enlace_consulta (
  id boolean primary key default true check (id),
  clave text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    check (clave ~ '^[0-9a-f]{64}$')
);

alter table almacen_privado.enlace_consulta enable row level security;
revoke all on almacen_privado.enlace_consulta from public, anon, authenticated;
insert into almacen_privado.enlace_consulta default values;

insert into public.almacen_avisos (clave) values ('consulta-en-vivo');
grant select on public.almacen_avisos to anon;
create policy almacen_avisar_consulta on public.almacen_avisos
  for select to anon using (clave = 'consulta-en-vivo');

create trigger avisar_consulta_cortes after insert or update or delete on public.almacen_cortes
for each row execute function almacen_privado.avisar_cambio('consulta-en-vivo');

create trigger avisar_consulta_ajustes after insert on public.almacen_ajustes
for each row execute function almacen_privado.avisar_cambio('consulta-en-vivo');

create trigger avisar_enlace_consulta after insert or update or delete on almacen_privado.enlace_consulta
for each row execute function almacen_privado.avisar_cambio('consulta-en-vivo');

create function almacen_privado.gestionar_enlace_consulta(accion text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or (select public.almacen_mi_rol()) is distinct from 'edicion' then
    raise exception 'Se requiere permiso de edición.' using errcode = '42501';
  end if;
  case accion
    when 'leer' then null;
    when 'renovar' then
      insert into almacen_privado.enlace_consulta default values
      on conflict (id) do update set clave = excluded.clave;
    when 'desactivar' then delete from almacen_privado.enlace_consulta;
    else raise exception 'Acción desconocida.' using errcode = '22023';
  end case;
  return (select clave from almacen_privado.enlace_consulta where id);
end;
$$;

create function almacen_privado.campos_de_consulta(registros jsonb, campos text[]) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(
    coalesce((select jsonb_object_agg(campo, valor)
      from jsonb_each(registro) as r(campo, valor) where campo = any(campos)), '{}'::jsonb)
    order by posicion
  ), '[]'::jsonb)
  from jsonb_array_elements(registros) with ordinality as lista(registro, posicion)
$$;

create function almacen_privado.leer_cortes_por_enlace(enlace text, revision_conocida bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  revision_actual bigint;
  ultimo public.almacen_cortes%rowtype;
  datos_cortes jsonb;
  ajustes jsonb;
  campos_factura text[] := array['fecha','origen','documento'];
  campos_producto text[] := array['codigo','alterno','descripcion','cantidad','unidad','empaque','negocio','linea','sublinea','fila'];
  campos_combo text[] := array['combo','unidades'];
  campos_exclusion text[] := array['motivo','excluido','reintegrable','tipo','tipoRegistro'];
begin
  if enlace is null or length(enlace) <> 64 or not exists (
    select 1 from almacen_privado.enlace_consulta where id and clave = enlace
  ) then
    return null;
  end if;

  select revision into revision_actual from public.almacen_avisos where clave = 'consulta-en-vivo';
  if revision_actual = revision_conocida then
    return jsonb_build_object('revision', revision_actual);
  end if;

  select * into ultimo from public.almacen_cortes
  where publicado_en is not null order by publicado_en desc, id desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'turno', c.turno, 'mediodia_id', c.mediodia_id, 'ajustes_hasta', c.ajustes_hasta,
    'datos', jsonb_build_object(
      'fecha', c.fecha, 'tipo', c.turno, 'encargados', c.datos->'encargados',
      'ventasExcluidas', c.datos->'ventasExcluidas', 'combosExcluidos', c.datos->'combosExcluidos',
      'ventasPorLista', c.datos->'ventasPorLista', 'combosPorLista', c.datos->'combosPorLista',
      'validas', almacen_privado.campos_de_consulta(c.datos->'validas',
        campos_factura || campos_producto || array['rif','cliente']),
      'revisadas', almacen_privado.campos_de_consulta(c.datos->'revisadas', campos_factura),
      'combos', almacen_privado.campos_de_consulta(c.datos->'combos', campos_factura || campos_producto || campos_combo),
      'incidencias', almacen_privado.campos_de_consulta(c.datos->'incidencias',
        campos_factura || campos_producto || campos_combo || campos_exclusion)
    )
  ) order by c.turno), '[]'::jsonb) into datos_cortes
  from public.almacen_cortes as c where c.fecha = ultimo.fecha and c.publicado_en is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'orden', a.orden, 'turno', a.turno, 'datos', a.datos
  ) order by a.orden), '[]'::jsonb) into ajustes
  from public.almacen_ajustes as a where a.fecha = ultimo.fecha and (
    a.turno = 'ambos' or exists (
      select 1 from public.almacen_cortes as c where c.fecha = a.fecha and c.publicado_en is not null
      and c.turno = a.turno and a.orden > c.ajustes_hasta
    )
  );
  return jsonb_build_object('revision', revision_actual, 'ultimo', ultimo.id,
    'fecha', ultimo.fecha, 'turno', ultimo.turno, 'cortes', datos_cortes, 'ajustes', ajustes);
end;
$$;

create function public.almacen_enlace_consulta(accion text) returns text
language sql set search_path = '' as $$
  select almacen_privado.gestionar_enlace_consulta(accion)
$$;

create function public.almacen_consultar_en_vivo(enlace text, revision_conocida bigint default null) returns jsonb
language sql stable set search_path = '' as $$
  select almacen_privado.leer_cortes_por_enlace(enlace, revision_conocida)
$$;

revoke all on function almacen_privado.campos_de_consulta(jsonb, text[]),
  almacen_privado.gestionar_enlace_consulta(text), almacen_privado.leer_cortes_por_enlace(text, bigint),
  public.almacen_enlace_consulta(text), public.almacen_consultar_en_vivo(text, bigint)
from public, anon, authenticated;
grant usage on schema almacen_privado to anon;
grant execute on function almacen_privado.gestionar_enlace_consulta(text), public.almacen_enlace_consulta(text) to authenticated;
grant execute on function almacen_privado.leer_cortes_por_enlace(text, bigint),
  public.almacen_consultar_en_vivo(text, bigint) to anon, authenticated;
