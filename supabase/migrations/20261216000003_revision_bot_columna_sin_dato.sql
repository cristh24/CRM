-- =====================================================================
--  Velocidad: pasar la expresión regular del detector por ~3000 respuestas
--  tomaba ~220 ms en cada página. Se calcula UNA vez, al guardar el mensaje,
--  en una columna generada (sin_dato) con índice parcial.
--  Si se cambia public.respuesta_bot_sin_dato hay que volver a crear la columna
--  (drop column + add column) para recalcular los mensajes ya guardados.
-- =====================================================================

alter table public.lead_interacciones
  add column if not exists sin_dato boolean
  generated always as (tipo = 'respuesta_bot' and public.respuesta_bot_sin_dato(contenido)) stored;

create index if not exists lead_interacciones_sin_dato_idx
  on public.lead_interacciones (created_at desc) where sin_dato;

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
  where b.sin_dato
    and b.created_at > now() - make_interval(days => greatest(1, least(p_dias, 365)))
  order by b.created_at desc
  limit 300;
end $function$;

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
    where b.sin_dato
      and b.created_at > now() - interval '30 days'
      and not exists (select 1 from public.revision_bot r where r.interaccion_id = b.id)
  );
end $$;
