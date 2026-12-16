-- =====================================================================
--  Revisión del bot: menos ruido. "Te lo confirma tu asesor" ya no marca
--  una respuesta (Genesys lo dice en casi todas, aunque sí dé el dato).
--  Se marcan solo las que muestran que de verdad faltó información:
--  "no está especificado", "no me figura", "en la información que tengo",
--  plantillas sin llenar ("S/ [pendiente]")… Los mensajes de confirmación
--  de datos ("Nombres: [pendiente]") son parte del registro y no cuentan.
-- =====================================================================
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
    and b.contenido ~* '(no tengo (la |esa )?informaci|no cuento con|no dispongo|lamentablemente|malentendido|no puedo (ayudarte|enviar|brindar)|no estoy segur|no tengo (datos|confirmad|aqu)|no est[aá] (incluid|especificad|detallad|indicad)|no ofrecemos|no contamos con|te recomiendo acercarte|no tengo acceso|no es posible|no (me )?(figura|aparece)|(informaci[oó]n|info|ficha) que (tengo|manejo)|\[(pendiente|monto|fechas|horario|lugar)\])'
    and b.contenido !~* '(confirma si tus datos|aparece el contenido)'
  order by b.created_at desc
  limit 300;
end $function$;
