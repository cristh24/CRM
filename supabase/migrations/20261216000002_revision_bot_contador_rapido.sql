-- =====================================================================
--  Velocidad: el menú mostraba el número de "Revisión del bot" corriendo el
--  detector completo (con la pregunta de cada respuesta) en CADA página que
--  abría un administrador (~290 ms). Ahora:
--   - la regla del detector vive en una sola función (respuesta_bot_sin_dato);
--   - el menú usa contar_revision_bot(), que solo cuenta;
--   - índice parcial para las respuestas del bot por fecha.
-- =====================================================================

create index if not exists lead_interacciones_respuesta_bot_idx
  on public.lead_interacciones (created_at desc) where tipo = 'respuesta_bot';

/** ¿Esta respuesta de Genesys muestra que le faltó información? */
create or replace function public.respuesta_bot_sin_dato(p_texto text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select p_texto ~* '(no tengo (la |esa )?informaci|no cuento con|no dispongo|lamentablemente|malentendido|no puedo (ayudarte|enviar|brindar)|no estoy segur|no tengo (datos|confirmad|aqu)|no est[aá] (incluid|especificad|detallad|indicad)|no ofrecemos|no contamos con|te recomiendo acercarte|no tengo acceso|no es posible|no (me )?(figura|aparece)|(informaci[oó]n|info|ficha) que (tengo|manejo)|\[(pendiente|monto|fechas|horario|lugar)\])'
     and p_texto !~* '(confirma si tus datos|aparece el contenido)'
$$;

CREATE OR REPLACE FUNCTION public.preguntas_sin_respuesta(p_dias integer DEFAULT 30)
 RETURNS TABLE(interaccion_id bigint, lead_id uuid, lead_nombre text, lead_telefono text, pregunta text, respuesta text, respondida_at timestamp with time zone, revisada boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.tiene_permiso('conocimiento') then
    raise exception 'No tienes permiso para revisar las respuestas del bot';
  end if;
  return query
  select b.id, l.id, l.nombre, l.telefono,
         (select m.contenido from public.lead_interacciones m
          where m.lead_id = b.lead_id and m.tipo = 'mensaje_lead' and m.created_at <= b.created_at
          order by m.created_at desc limit 1),
         b.contenido, b.created_at,
         exists (select 1 from public.revision_bot r where r.interaccion_id = b.id)
  from public.lead_interacciones b
  join public.leads l on l.id = b.lead_id and l.eliminado_at is null
  where b.tipo = 'respuesta_bot'
    and b.created_at > now() - make_interval(days => greatest(1, least(p_dias, 365)))
    and public.respuesta_bot_sin_dato(b.contenido)
  order by b.created_at desc
  limit 300;
end $function$;

/** Respuestas sin revisar de los últimos 30 días, para el número del menú. */
create or replace function public.contar_revision_bot()
returns integer
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public.tiene_permiso('conocimiento') then return 0; end if;
  return (
    select count(*)::int
    from public.lead_interacciones b
    join public.leads l on l.id = b.lead_id and l.eliminado_at is null
    where b.tipo = 'respuesta_bot'
      and b.created_at > now() - interval '30 days'
      and public.respuesta_bot_sin_dato(b.contenido)
      and not exists (select 1 from public.revision_bot r where r.interaccion_id = b.id)
  );
end $$;

revoke all on function public.contar_revision_bot() from public, anon;
grant execute on function public.contar_revision_bot() to authenticated;
