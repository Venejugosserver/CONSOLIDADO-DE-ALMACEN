create function almacen_privado.leer_cliente_factura_excluida(
  enlace text, fecha_consulta date, turno_consulta text, origen_consulta text, documento_consulta text
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  identificacion jsonb;
begin
  if enlace is null or length(enlace) <> 64 or not exists (
    select 1 from almacen_privado.enlace_consulta where id and clave = enlace
  ) then
    return null;
  end if;

  if fecha_consulta is null or turno_consulta not in ('mediodia', 'cierre', 'ambos')
    or nullif(btrim(documento_consulta), '') is null then
    return null;
  end if;

  with identidades as (
    select nullif(btrim(registro->>'rif'), '') as rif,
           nullif(btrim(registro->>'cliente'), '') as cliente,
           c.publicado_en, posicion
    from public.almacen_cortes as c
    cross join lateral jsonb_array_elements(c.datos->'incidencias') with ordinality as filas(registro, posicion)
    where c.fecha = fecha_consulta and c.publicado_en is not null
      and c.fecha = (
        select fecha from public.almacen_cortes
        where publicado_en is not null order by publicado_en desc, id desc limit 1
      )
      and (turno_consulta = 'ambos' or c.turno = turno_consulta)
      and (registro->>'excluido' = 'true' or registro->>'tipo' = 'Error')
      and upper(btrim(coalesce(registro->>'origen', ''))) = upper(btrim(origen_consulta))
      and regexp_replace(upper(btrim(registro->>'documento')), '^0+(?=[0-9]+$)', '') = documento_consulta
  )
  select jsonb_build_object(
    'rif', (select rif from identidades where rif is not null
      order by (cliente is not null) desc, publicado_en desc, posicion limit 1),
    'cliente', (select cliente from identidades where cliente is not null
      order by (rif is not null) desc, publicado_en desc, posicion limit 1)
  ) into identificacion;
  return identificacion;
end;
$$;

create function public.almacen_cliente_factura_excluida(
  enlace text, fecha_consulta date, turno_consulta text, origen_consulta text, documento_consulta text
) returns jsonb
language sql stable set search_path = '' as $$
  select almacen_privado.leer_cliente_factura_excluida(
    enlace, fecha_consulta, turno_consulta, origen_consulta, documento_consulta
  )
$$;

revoke all on function almacen_privado.leer_cliente_factura_excluida(text, date, text, text, text),
  public.almacen_cliente_factura_excluida(text, date, text, text, text) from public, anon, authenticated;
grant execute on function almacen_privado.leer_cliente_factura_excluida(text, date, text, text, text),
  public.almacen_cliente_factura_excluida(text, date, text, text, text) to anon, authenticated;
