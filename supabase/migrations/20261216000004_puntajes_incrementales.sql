-- =====================================================================
--  Ahorro de la base: actualizar_puntajes recalculaba los ~1400 leads cada
--  10 minutos (~0.9 s cada vez, lo más pesado de toda la base).
--  Ahora cada 10 minutos solo recalcula los leads con movimiento reciente
--  (cambios en el lead, mensajes, proformas, apoyo) y los que justo cumplen
--  14 días sin escribir. Una vez al día, de madrugada, recalcula todos.
--  También se limpia el historial de ejecuciones del cron (crecía sin límite).
-- =====================================================================

create or replace function public.actualizar_puntajes(p_todos boolean default false)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_n integer;
  v_desde timestamptz := now() - interval '25 minutes';
begin
  -- Sin disparar avisos ni cambios de estado: solo cambian puntaje y motivos
  perform set_config('crm.solo_puntaje', 'on', true);
  with candidatos as (
    select l.id from public.leads l
    where l.eliminado_at is null
      and (p_todos
        or l.updated_at > v_desde
        or coalesce(l.ultimo_mensaje_lead_at, l.created_at) between now() - interval '14 days' - interval '25 minutes' and now() - interval '14 days'
        or exists (select 1 from public.lead_interacciones i where i.lead_id = l.id and i.created_at > v_desde)
        or exists (select 1 from public.proformas f where f.lead_id = l.id and f.created_at > v_desde)
        or exists (select 1 from public.lead_apoyo a where a.lead_id = l.id and a.created_at > v_desde))
  ), nuevos as (
    select c.id, p.puntaje, p.motivos
    from candidatos c cross join lateral public.calcular_puntaje(c.id) p
  )
  update public.leads l set puntaje = n.puntaje, puntaje_motivos = n.motivos
  from nuevos n
  where l.id = n.id and (l.puntaje is distinct from n.puntaje or l.puntaje_motivos is distinct from n.motivos);
  get diagnostics v_n = row_count;
  perform set_config('crm.solo_puntaje', '', true);
  return v_n;
end $function$;

-- La versión sin parámetros (la que llamaba el cron) se reemplaza por la nueva
drop function if exists public.actualizar_puntajes();
revoke all on function public.actualizar_puntajes(boolean) from public, anon, authenticated;

select cron.unschedule('actualizar-puntajes') where exists (select 1 from cron.job where jobname = 'actualizar-puntajes');
select cron.schedule('actualizar-puntajes', '*/10 * * * *', 'select public.actualizar_puntajes(false)');
-- 3:15 am de Lima
select cron.unschedule('actualizar-puntajes-todos') where exists (select 1 from cron.job where jobname = 'actualizar-puntajes-todos');
select cron.schedule('actualizar-puntajes-todos', '15 8 * * *', 'select public.actualizar_puntajes(true)');

-- Historial del cron: solo la última semana (domingo 3:30 am de Lima)
select cron.unschedule('limpiar-historial-cron') where exists (select 1 from cron.job where jobname = 'limpiar-historial-cron');
select cron.schedule('limpiar-historial-cron', '30 8 * * 0', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
