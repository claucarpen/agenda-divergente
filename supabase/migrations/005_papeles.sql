-- Spec 005: papeles y vencimientos de la obra social.
-- Regla de datos (decisions.md, [datos]): solo fechas, estados y notas cortas; nunca archivos,
-- fotos, URLs ni datos clínicos. Mismo patrón: RLS en todo, acceso solo por funciones
-- security definer con search_path vacío. La única función de reloj para `anon` sigue siendo
-- `tomar_recordatorios`.

-- Tablas ---------------------------------------------------------------------------------------

create table public.tipos_papel (
  id text primary key,
  nombre text not null,
  titular text not null check (titular in ('hijo', 'terapia', 'profesional', 'cualquiera')),
  ritmo text not null check (ritmo in ('unica_vez', 'anual', 'semestral', 'variable')),
  dias_aviso int[] not null,
  orden int not null
);

insert into public.tipos_papel (id, nombre, titular, ritmo, dias_aviso, orden) values
  ('cud', 'CUD', 'hijo', 'variable', array[90, 30, 7, 0], 1),
  ('resumen_historia_clinica', 'Resumen de historia clínica', 'hijo', 'anual', array[30, 7, 0], 2),
  ('autorizacion', 'Autorización de obra social', 'terapia', 'anual', array[60, 30, 7, 0], 3),
  ('indicacion_medica', 'Indicación médica', 'terapia', 'anual', array[30, 7, 0], 4),
  ('plan_tratamiento', 'Plan de tratamiento', 'terapia', 'anual', array[30, 7, 0], 5),
  ('consentimiento', 'Consentimiento informado', 'terapia', 'anual', array[30, 7, 0], 6),
  ('presupuesto', 'Presupuesto', 'terapia', 'anual', array[30, 7, 0], 7),
  ('informe_evolutivo', 'Informe evolutivo', 'terapia', 'semestral', array[30, 7, 0], 8),
  ('titulo', 'Título habilitante', 'profesional', 'unica_vez', array[30, 7, 0], 9),
  ('inscripcion_superintendencia', 'Inscripción en Superintendencia', 'profesional', 'anual', array[30, 7, 0], 10),
  ('habilitacion', 'Habilitación', 'profesional', 'anual', array[30, 7, 0], 11),
  ('mala_praxis', 'Póliza de mala praxis', 'profesional', 'anual', array[30, 7, 0], 12),
  ('matricula', 'Matrícula profesional', 'profesional', 'anual', array[30, 7, 0], 13),
  ('otro', 'Otro papel', 'cualquiera', 'variable', array[30, 7, 0], 14);

create table public.papeles (
  id uuid primary key default gen_random_uuid(),
  familia_id uuid not null references public.familias (id) on delete cascade,
  tipo_id text not null references public.tipos_papel (id),
  nombre_otro text check (nombre_otro is null or char_length(nombre_otro) between 1 and 50),
  hijo_id uuid references public.hijos (id) on delete cascade,
  terapia_id uuid references public.terapias (id) on delete cascade,
  profesional_id uuid references public.profesionales (id) on delete cascade,
  estado text not null check (estado in ('pendiente', 'presentado', 'aprobado')),
  vence_en date,
  nota text check (nota is null or char_length(nota) between 1 and 80),
  actualizado_por uuid references public.perfiles (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (num_nonnulls(hijo_id, terapia_id, profesional_id) = 1),
  check ((tipo_id = 'otro' and nombre_otro is not null) or (tipo_id <> 'otro' and nombre_otro is null))
);
create index papeles_por_familia on public.papeles (familia_id);

alter table public.tipos_papel enable row level security;
alter table public.papeles enable row level security;
revoke all on public.tipos_papel, public.papeles from anon, authenticated;

alter table public.movimientos drop constraint movimientos_tipo_check;
alter table public.movimientos add constraint movimientos_tipo_check check (tipo in (
  'creo_familia', 'invito', 'se_unio', 'agrego_hijo', 'edito_hijo',
  'agrego_profesional', 'edito_profesional', 'agrego_terapia', 'edito_terapia', 'termino_terapia',
  'agrego_horario', 'quito_horario', 'agrego_evento', 'quito_evento',
  'cambio_turno', 'anulo_cambio', 'activo_avisos', 'desactivo_avisos',
  'agrego_evento_fecha', 'edito_evento_fecha', 'borro_evento_fecha', 'eligio_avatar',
  'agrego_papel', 'edito_papel', 'renovo_papel', 'aprobo_papel', 'quito_papel'));

-- Funciones internas ---------------------------------------------------------------------------

create function public._papel_estado_vencimiento(vence_en date, dias_aviso int[], hoy date) returns text
language sql immutable set search_path = ''
as $$
  select case
    when vence_en is null then 'sin_vencimiento'
    when vence_en < hoy then 'vencido'
    when (vence_en - hoy) <= coalesce((select max(d) from unnest(dias_aviso) d), 0) then 'por_vencer'
    else 'vigente'
  end
$$;

create function public._papel_json(p public.papeles) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'tipo_id', p.tipo_id,
    'tipo', tp.nombre,
    'nombre', case when p.tipo_id = 'otro' then p.nombre_otro else tp.nombre end,
    'nombre_otro', p.nombre_otro,
    'ritmo', tp.ritmo,
    'dias_aviso', tp.dias_aviso,
    'titular_tipo', case
      when p.hijo_id is not null then 'hijo'
      when p.terapia_id is not null then 'terapia'
      else 'profesional'
    end,
    'hijo_id', p.hijo_id,
    'terapia_id', p.terapia_id,
    'profesional_id', p.profesional_id,
    'titular', case
      when p.hijo_id is not null then (select h.nombre from public.hijos h where h.id = p.hijo_id)
      when p.terapia_id is not null then (
        select tt.nombre from public.terapias t
        join public.tipos_terapia tt on tt.id = t.tipo_id
        where t.id = p.terapia_id)
      else (select pr.nombre from public.profesionales pr where pr.id = p.profesional_id)
    end,
    'titular_detalle', case
      when p.terapia_id is not null then (
        select pr.nombre from public.terapias t
        join public.profesionales pr on pr.id = t.profesional_id
        where t.id = p.terapia_id)
      when p.profesional_id is not null then (
        select tt.nombre from public.profesionales pr
        join public.tipos_terapia tt on tt.id = pr.tipo_id
        where pr.id = p.profesional_id)
      else null
    end,
    'terapia_estado', case
      when p.terapia_id is not null then (select t.estado from public.terapias t where t.id = p.terapia_id)
      else null
    end,
    'estado', p.estado,
    'vence_en', p.vence_en,
    'estado_vencimiento', public._papel_estado_vencimiento(p.vence_en, tp.dias_aviso, public._hoy()),
    'dias_restantes', case when p.vence_en is null then null else (p.vence_en - public._hoy()) end,
    'nota', p.nota,
    'actualizado_por', (select pf.nombre from public.perfiles pf where pf.id = p.actualizado_por),
    'actualizado_en', p.actualizado_en
  )
  from public.tipos_papel tp
  where tp.id = p.tipo_id
$$;

-- Funciones públicas ---------------------------------------------------------------------------

create function public.tipos_papel() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._exigir_familia();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', tp.id,
      'nombre', tp.nombre,
      'titular', tp.titular,
      'ritmo', tp.ritmo,
      'dias_aviso', tp.dias_aviso,
      'orden', tp.orden
    ) order by tp.orden)
    from public.tipos_papel tp
  ), '[]'::jsonb);
end
$$;

create function public.mis_papeles() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  hoy date := public._hoy();
begin
  return coalesce((
    select jsonb_agg(public._papel_json(p) order by
      case public._papel_estado_vencimiento(p.vence_en, tp.dias_aviso, hoy)
        when 'vencido' then 0
        when 'por_vencer' then 1
        when 'sin_vencimiento' then case when p.estado in ('pendiente', 'presentado') then 2 else 4 end
        when 'vigente' then 3
        else 4
      end,
      p.vence_en asc nulls last,
      tp.orden asc,
      p.creado_en asc)
    from public.papeles p
    join public.tipos_papel tp on tp.id = p.tipo_id
    where p.familia_id = fam
  ), '[]'::jsonb);
end
$$;

create function public.papel(id uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  p public.papeles%rowtype;
begin
  select * into p from public.papeles x where x.id = papel.id and x.familia_id = fam;
  if not found then raise exception 'ajeno'; end if;
  return public._papel_json(p);
end
$$;

create function public.agregar_papel(
  tipo_id text,
  hijo_id uuid default null,
  terapia_id uuid default null,
  profesional_id uuid default null,
  estado text default 'pendiente',
  vence_en date default null,
  nombre_otro text default null,
  nota text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  tp public.tipos_papel%rowtype;
  no text := public._limpio(agregar_papel.nombre_otro);
  n text := public._limpio(agregar_papel.nota);
  p public.papeles%rowtype;
begin
  select * into tp from public.tipos_papel x where x.id = agregar_papel.tipo_id;
  if not found then raise exception 'tipo_papel_invalido'; end if;

  if num_nonnulls(agregar_papel.hijo_id, agregar_papel.terapia_id, agregar_papel.profesional_id) <> 1 then
    raise exception 'titular_invalido';
  end if;
  if tp.titular = 'hijo' and agregar_papel.hijo_id is null then raise exception 'titular_invalido'; end if;
  if tp.titular = 'terapia' and agregar_papel.terapia_id is null then raise exception 'titular_invalido'; end if;
  if tp.titular = 'profesional' and agregar_papel.profesional_id is null then raise exception 'titular_invalido'; end if;

  if agregar_papel.hijo_id is not null and not exists (
    select 1 from public.hijos h where h.id = agregar_papel.hijo_id and h.familia_id = fam
  ) then raise exception 'ajeno'; end if;
  if agregar_papel.terapia_id is not null and not exists (
    select 1 from public.terapias t where t.id = agregar_papel.terapia_id and t.familia_id = fam
  ) then raise exception 'ajeno'; end if;
  if agregar_papel.profesional_id is not null and not exists (
    select 1 from public.profesionales pr where pr.id = agregar_papel.profesional_id and pr.familia_id = fam
  ) then raise exception 'ajeno'; end if;

  if agregar_papel.estado is null or agregar_papel.estado not in ('pendiente', 'presentado', 'aprobado') then
    raise exception 'estado_invalido';
  end if;

  if agregar_papel.estado = 'aprobado' and tp.ritmo in ('anual', 'semestral') and agregar_papel.vence_en is null then
    raise exception 'vence_en_requerida';
  end if;

  if tp.id = 'otro' then
    if no is null or char_length(no) > 50 then raise exception 'nombre_otro_invalido'; end if;
  else
    no := null;
  end if;

  if n is not null and char_length(n) > 80 then raise exception 'nota_invalida'; end if;

  insert into public.papeles (
    familia_id, tipo_id, nombre_otro, hijo_id, terapia_id, profesional_id, estado, vence_en, nota, actualizado_por
  ) values (
    fam, tp.id, no, agregar_papel.hijo_id, agregar_papel.terapia_id, agregar_papel.profesional_id,
    agregar_papel.estado, agregar_papel.vence_en, n, auth.uid()
  ) returning * into p;

  perform public._registrar(fam, 'agrego_papel');
  return public._papel_json(p);
end
$$;

create function public.editar_papel(
  id uuid,
  estado text,
  vence_en date default null,
  nombre_otro text default null,
  nota text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  previo public.papeles%rowtype;
  nuevo_estado text;
  ritmo_tipo text;
  no text := public._limpio(editar_papel.nombre_otro);
  n text := public._limpio(editar_papel.nota);
  p public.papeles%rowtype;
begin
  select * into previo from public.papeles x where x.id = editar_papel.id and x.familia_id = fam for update;
  if not found then raise exception 'ajeno'; end if;

  if editar_papel.estado is null or editar_papel.estado not in ('pendiente', 'presentado', 'aprobado') then
    raise exception 'estado_invalido';
  end if;
  if previo.estado = 'aprobado' then
    nuevo_estado := 'aprobado';
  else
    if editar_papel.estado = 'aprobado' then raise exception 'estado_invalido'; end if;
    nuevo_estado := editar_papel.estado;
  end if;

  select tp.ritmo into ritmo_tipo from public.tipos_papel tp where tp.id = previo.tipo_id;
  if nuevo_estado = 'aprobado' and ritmo_tipo in ('anual', 'semestral') and editar_papel.vence_en is null then
    raise exception 'vence_en_requerida';
  end if;

  if previo.tipo_id = 'otro' then
    if no is null or char_length(no) > 50 then raise exception 'nombre_otro_invalido'; end if;
  else
    no := null;
  end if;

  if n is not null and char_length(n) > 80 then raise exception 'nota_invalida'; end if;

  update public.papeles x
  set estado = nuevo_estado,
      vence_en = editar_papel.vence_en,
      nombre_otro = no,
      nota = n,
      actualizado_por = auth.uid(),
      actualizado_en = now()
  where x.id = previo.id
  returning * into p;

  perform public._registrar(fam, 'edito_papel');
  return public._papel_json(p);
end
$$;

create function public.renovar_papel(id uuid, estado text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  previo public.papeles%rowtype;
  p public.papeles%rowtype;
begin
  select * into previo from public.papeles x where x.id = renovar_papel.id and x.familia_id = fam for update;
  if not found then raise exception 'ajeno'; end if;
  if renovar_papel.estado is null or renovar_papel.estado not in ('pendiente', 'presentado') then
    raise exception 'estado_invalido';
  end if;

  update public.papeles x
  set estado = renovar_papel.estado,
      actualizado_por = auth.uid(),
      actualizado_en = now()
  where x.id = previo.id
  returning * into p;

  perform public._registrar(fam, 'renovo_papel');
  return public._papel_json(p);
end
$$;

create function public.aprobar_papel(id uuid, nueva_vence_en date default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  previo public.papeles%rowtype;
  ritmo_tipo text;
  p public.papeles%rowtype;
begin
  select * into previo from public.papeles x where x.id = aprobar_papel.id and x.familia_id = fam for update;
  if not found then raise exception 'ajeno'; end if;

  select tp.ritmo into ritmo_tipo from public.tipos_papel tp where tp.id = previo.tipo_id;
  if ritmo_tipo in ('anual', 'semestral') and aprobar_papel.nueva_vence_en is null then
    raise exception 'vence_en_requerida';
  end if;
  if aprobar_papel.nueva_vence_en is not null and aprobar_papel.nueva_vence_en <= public._hoy() then
    raise exception 'fecha_no_futura';
  end if;

  update public.papeles x
  set estado = 'aprobado',
      vence_en = aprobar_papel.nueva_vence_en,
      actualizado_por = auth.uid(),
      actualizado_en = now()
  where x.id = previo.id
  returning * into p;

  perform public._registrar(fam, 'aprobo_papel');
  return public._papel_json(p);
end
$$;

create function public.quitar_papel(id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  fam uuid := public._exigir_familia();
  previo public.papeles%rowtype;
  res jsonb;
begin
  select * into previo from public.papeles x where x.id = quitar_papel.id and x.familia_id = fam for update;
  if not found then raise exception 'ajeno'; end if;
  res := public._papel_json(previo);
  delete from public.papeles x where x.id = previo.id;
  perform public._registrar(fam, 'quito_papel');
  return res;
end
$$;

-- El reloj: recordatorios de la 004 más un único aviso diario de vencimientos a las 09:00 AR ---

create or replace function public.tomar_recordatorios(secreto text, ahora timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  local_ahora timestamp := ahora at time zone 'America/Argentina/Buenos_Aires';
  hoy date := local_ahora::date;
  manana date := (local_ahora::date + 1);
  esperado text := (select c.valor from public.config_privada c where c.clave = 'cron_secret');
  resultado jsonb;
begin
  if esperado is null or secreto is null or secreto <> esperado then raise exception 'secreto_invalido'; end if;

  with venc_items as (
    select
      p.familia_id,
      jsonb_agg(jsonb_build_object(
        'papel', case when p.tipo_id = 'otro' then p.nombre_otro else tp.nombre end,
        'contexto', case
          when p.hijo_id is not null then null
          when p.terapia_id is not null then (
            select tt.nombre from public.terapias t
            join public.tipos_terapia tt on tt.id = t.tipo_id
            where t.id = p.terapia_id)
          else (select pr.nombre from public.profesionales pr where pr.id = p.profesional_id)
        end,
        'dias', (p.vence_en - hoy)
      ) order by (p.vence_en - hoy) asc, case when p.tipo_id = 'otro' then p.nombre_otro else tp.nombre end asc) as items
    from public.papeles p
    join public.tipos_papel tp on tp.id = p.tipo_id
    where local_ahora::time >= time '09:00'
      and p.vence_en is not null
      and (
        p.hijo_id is not null
        or (p.terapia_id is not null and exists (
          select 1 from public.terapias t where t.id = p.terapia_id and t.estado = 'activa'))
        or (p.profesional_id is not null and exists (
          select 1 from public.terapias t
          where t.profesional_id = p.profesional_id and t.familia_id = p.familia_id and t.estado = 'activa'))
      )
      and (
        (p.vence_en - hoy) = any(tp.dias_aviso)
        or (p.vence_en < hoy and mod(hoy - p.vence_en, 7) = 0)
      )
    group by p.familia_id
  ),
  candidatos as (
    -- 10 minutos antes: turnos de terapia (con los cambios aplicados; los cancelados no avisan).
    select f.id as familia_id, 'diez'::text as tipo,
           '10min:t:' || (oc.item ->> 'horario_id') || ':' || oc.dia || ':' || oc.hora as clave,
           oc.item ->> 'tipo' as titulo, oc.dia as fecha, oc.hora, oc.item ->> 'lugar' as lugar,
           null::jsonb as items
    from public.familias f
    cross join lateral public._ocurrencias(f.id, hoy, manana) oc
    where oc.item ->> 'estado' <> 'cancelado'
      and (oc.dia + oc.hora) > local_ahora and (oc.dia + oc.hora) <= local_ahora + interval '10 minutes'
    union all
    -- 10 minutos antes: eventos semanales.
    select e.familia_id, 'diez', '10min:s:' || e.id || ':' || d.dia || ':' || e.hora,
           e.titulo, d.dia, e.hora, null, null::jsonb
    from public.eventos_familia e
    cross join (values (hoy), (manana)) d (dia)
    where e.dia_semana = extract(isodow from d.dia)
      and e.desde <= d.dia and (e.hasta is null or e.hasta >= d.dia)
      and (d.dia + e.hora) > local_ahora and (d.dia + e.hora) <= local_ahora + interval '10 minutes'
    union all
    -- 10 minutos antes: eventos con fecha y hora.
    select e.familia_id, 'diez', '10min:f:' || e.id || ':' || e.fecha || ':' || e.hora,
           e.titulo, e.fecha, e.hora, null, null::jsonb
    from public.eventos_fecha e
    where e.hora is not null
      and (e.fecha + e.hora) > local_ahora and (e.fecha + e.hora) <= local_ahora + interval '10 minutes'
    union all
    -- El día anterior, desde las 20:00: eventos con fecha de mañana (con hora o de todo el día).
    select e.familia_id, 'manana', 'manana:' || e.id || ':' || e.fecha,
           e.titulo, e.fecha, e.hora, null, null::jsonb
    from public.eventos_fecha e
    where e.fecha = manana and local_ahora::time >= time '20:00'
    union all
    -- Diario a partir de las 09:00 AR: un único aviso agrupado de vencimientos por familia.
    select v.familia_id, 'vencimientos', 'venc:' || v.familia_id || ':' || hoy,
           null::text, hoy, null::time, null::text, v.items
    from venc_items v
  ),
  nuevos as (
    insert into public.recordatorios_enviados (clave, familia_id)
    select c.clave, c.familia_id from candidatos c
    on conflict (clave) do nothing
    returning clave
  )
  select coalesce(jsonb_agg(
    case
      when c.tipo = 'vencimientos' then jsonb_build_object(
        'tipo', c.tipo, 'fecha', c.fecha, 'items', c.items, 'suscripciones', s.lista)
      else jsonb_build_object(
        'tipo', c.tipo, 'titulo', c.titulo, 'fecha', c.fecha,
        'hora', to_char(c.hora, 'HH24:MI'), 'lugar', c.lugar, 'suscripciones', s.lista)
    end
    order by c.fecha, c.hora nulls last, c.tipo), '[]'::jsonb)
  into resultado
  from candidatos c
  join nuevos n on n.clave = c.clave
  cross join lateral (
    select jsonb_agg(jsonb_build_object('endpoint', x.endpoint, 'p256dh', x.p256dh, 'auth', x.auth)) as lista
    from public.suscripciones_push x
    join public.miembros m on m.perfil_id = x.perfil_id
    join public.perfiles p on p.id = x.perfil_id
    where m.familia_id = c.familia_id and p.recordatorios) s
  where s.lista is not null;

  -- Se limpia lo enviado hace más de 3 días: las claves llevan fecha y no vuelven a tocar.
  delete from public.recordatorios_enviados r where r.enviado_en < now() - interval '3 days';
  return resultado;
end
$$;

-- Permisos de ejecución ------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.asegurar_perfil() to authenticated;
grant execute on function public.crear_familia(text) to authenticated;
grant execute on function public.mi_familia() to authenticated;
grant execute on function public.crear_invitacion() to authenticated;
grant execute on function public.invitacion_publica(text) to anon, authenticated;
grant execute on function public.aceptar_invitacion(text) to authenticated;
grant execute on function public.agregar_hijo(text, text, text) to authenticated;
grant execute on function public.editar_hijo(uuid, text, text, text) to authenticated;
grant execute on function public.agregar_profesional(text, text, text, boolean) to authenticated;
grant execute on function public.editar_profesional(uuid, text, text, text, boolean) to authenticated;
grant execute on function public.agregar_terapia(uuid, uuid, text, text, text, date) to authenticated;
grant execute on function public.editar_terapia(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.terminar_terapia(uuid, date) to authenticated;
grant execute on function public.agregar_horario(uuid, int, time, int, date) to authenticated;
grant execute on function public.quitar_horario(uuid, date) to authenticated;
grant execute on function public.agregar_evento(text, int, time, uuid, date) to authenticated;
grant execute on function public.quitar_evento(uuid, date) to authenticated;
grant execute on function public.mis_terapias() to authenticated;
grant execute on function public.terapia(uuid) to authenticated;
grant execute on function public.semana(date) to authenticated;
grant execute on function public.cambiar_turno_una_vez(uuid, date, text, date, time, text) to authenticated;
grant execute on function public.cambiar_turno_periodo(uuid, date, date, text, int, time, text) to authenticated;
grant execute on function public.anular_cambio(uuid) to authenticated;
grant execute on function public.cambios_vigentes() to authenticated;
grant execute on function public.turno(uuid, date) to authenticated;
grant execute on function public.guardar_suscripcion(text, text, text) to authenticated;
grant execute on function public.borrar_suscripcion(text) to authenticated;
grant execute on function public.destinatarios_aviso() to authenticated;
grant execute on function public.marcar_suscripcion(text, boolean) to authenticated;
grant execute on function public.estado_avisos() to authenticated;
grant execute on function public.agregar_evento_fecha(text, date, time, uuid, text) to authenticated;
grant execute on function public.editar_evento_fecha(uuid, text, date, time, uuid, text) to authenticated;
grant execute on function public.borrar_evento_fecha(uuid) to authenticated;
grant execute on function public.evento_fecha(uuid) to authenticated;
grant execute on function public.elegir_avatar(text) to authenticated;
grant execute on function public.elegir_avatar_hijo(uuid, text) to authenticated;
grant execute on function public.cambiar_recordatorios(boolean) to authenticated;
grant execute on function public.tipos_papel() to authenticated;
grant execute on function public.mis_papeles() to authenticated;
grant execute on function public.papel(uuid) to authenticated;
grant execute on function public.agregar_papel(text, uuid, uuid, uuid, text, date, text, text) to authenticated;
grant execute on function public.editar_papel(uuid, text, date, text, text) to authenticated;
grant execute on function public.renovar_papel(uuid, text) to authenticated;
grant execute on function public.aprobar_papel(uuid, date) to authenticated;
grant execute on function public.quitar_papel(uuid) to authenticated;
grant execute on function public.tomar_recordatorios(text, timestamptz) to anon;
