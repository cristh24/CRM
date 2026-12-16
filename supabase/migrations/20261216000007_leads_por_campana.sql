-- =====================================================================
--  Leads clasificados por campaña de admisión (como el "entry term" de los
--  CRM de admisión: cada prospecto pertenece a un periodo y, si no se
--  convirtió, pasa al siguiente).
--  - Campañas de admisión = las de public.campanas SIN origen (las que tienen
--    origen siguen siendo filtros de anuncios por fecha).
--  - Cada lead guarda su campaña (leads.campana_id): la de su fecha de registro
--    (si se registró entre dos campañas, la siguiente).
--  - Al cerrar una campaña: los MATRICULADOS se quedan en ella (ya ingresaron);
--    los demás pasan solos a la campaña actual. Perdidos / no interesados se
--    quedan, salvo que vuelvan a escribir.
--  - leads.campana_cerrada = su campaña ya terminó: salen de la vista diaria
--    (leads, kanban, chats y recordatorios) y quedan en la pestaña de su campaña.
--    Si un alumno de una campaña cerrada vuelve a escribir (y no está
--    matriculado), pasa en ese momento a la campaña actual.
-- =====================================================================

alter table public.leads
  add column if not exists campana_id bigint references public.campanas(id) on delete set null,
  add column if not exists campana_cerrada boolean not null default false;
create index if not exists idx_leads_campana on public.leads (campana_id);
create index if not exists idx_leads_campana_cerrada on public.leads (campana_cerrada) where campana_cerrada;

comment on column public.leads.campana_id is 'Campaña de admisión del lead (campanas sin origen). Al cerrar la campaña, los no matriculados pasan a la siguiente.';
comment on column public.leads.campana_cerrada is 'Su campaña ya terminó (fin < hoy): no sale en la vista diaria.';

-- Campaña de admisión de un día: la que lo incluye; si cae entre dos, la siguiente; si no hay más, la última.
create or replace function public.campana_de_fecha(p_dia date)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select id from public.campanas where origen is null and activa and inicio <= p_dia and fin >= p_dia order by inicio desc, id desc limit 1),
    (select id from public.campanas where origen is null and activa and inicio > p_dia order by inicio, id limit 1),
    (select id from public.campanas where origen is null and activa and fin < p_dia order by fin desc, id desc limit 1)
  )
$$;
revoke all on function public.campana_de_fecha(date) from public, anon;
grant execute on function public.campana_de_fecha(date) to authenticated;

-- Clasifica a todos: asigna campaña a los que no tienen, pasa a la actual a los no matriculados
-- de campañas cerradas y marca campana_cerrada. Corre cada madrugada y al crear/editar campañas.
create or replace function public.clasificar_leads_por_campana()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_hoy date := (now() at time zone 'America/Lima')::date;
  v_actual bigint;
  v_n integer := 0;
  v_m integer;
begin
  if auth.uid() is not null and not public.tiene_permiso('gestionar_campanas') then
    raise exception 'No tienes permiso para gestionar campañas';
  end if;
  -- Solo cambian estas columnas: sin avisos ni otros efectos del trigger de antes de actualizar
  perform set_config('crm.solo_puntaje', 'on', true);

  -- Campaña actual (o la próxima, si hoy no hay ninguna en curso)
  select id into v_actual from public.campanas
  where origen is null and activa and fin >= v_hoy order by inicio, id limit 1;

  -- 1. Sin campaña: la de su fecha de registro
  update public.leads l set campana_id = public.campana_de_fecha((l.created_at at time zone 'America/Lima')::date)
  where l.campana_id is null and public.campana_de_fecha((l.created_at at time zone 'America/Lima')::date) is not null;
  get diagnostics v_m = row_count; v_n := v_n + v_m;

  -- 2. Campaña cerrada: pasan a la actual los no matriculados (perdidos / no interesados solo si volvieron a escribir)
  if v_actual is not null then
    update public.leads l set campana_id = v_actual
    from public.campanas c
    where c.id = l.campana_id and c.fin < v_hoy and l.campana_id <> v_actual
      and l.estado <> 'lead_matriculado'
      and (l.estado not in ('lead_perdido', 'lead_no_interesado')
           or l.ultimo_mensaje_lead_at >= ((c.fin + 1)::timestamp at time zone 'America/Lima'));
    get diagnostics v_m = row_count; v_n := v_n + v_m;
  end if;

  -- 3. Marca de campaña cerrada
  update public.leads l set campana_cerrada = coalesce(c.fin < v_hoy, false)
  from (select l2.id, c2.fin from public.leads l2 left join public.campanas c2 on c2.id = l2.campana_id) c
  where c.id = l.id and l.campana_cerrada is distinct from coalesce(c.fin < v_hoy, false);
  get diagnostics v_m = row_count; v_n := v_n + v_m;

  perform set_config('crm.solo_puntaje', '', true);
  return v_n;
end $$;
revoke all on function public.clasificar_leads_por_campana() from public, anon;
grant execute on function public.clasificar_leads_por_campana() to authenticated;

-- Lead nuevo: entra a la campaña de hoy
create or replace function public.fn_leads_campana_al_crear()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_hoy date := (now() at time zone 'America/Lima')::date;
begin
  if new.campana_id is null then
    new.campana_id := public.campana_de_fecha(v_hoy);
  end if;
  new.campana_cerrada := coalesce((select c.fin < v_hoy from public.campanas c where c.id = new.campana_id), false);
  return new;
end $$;
revoke all on function public.fn_leads_campana_al_crear() from public, anon, authenticated;
drop trigger if exists trg_leads_campana_al_crear on public.leads;
create trigger trg_leads_campana_al_crear before insert on public.leads
  for each row execute function public.fn_leads_campana_al_crear();

-- Alumno de una campaña cerrada que vuelve a escribir (y no está matriculado): pasa a la campaña actual
create or replace function public.fn_leads_campana_al_escribir()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_hoy date := (now() at time zone 'America/Lima')::date;
  v_actual bigint;
begin
  if new.campana_cerrada and new.estado <> 'lead_matriculado' then
    select id into v_actual from public.campanas
    where origen is null and activa and fin >= v_hoy order by inicio, id limit 1;
    if v_actual is not null then
      new.campana_id := v_actual;
      new.campana_cerrada := false;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.fn_leads_campana_al_escribir() from public, anon, authenticated;
drop trigger if exists trg_leads_campana_al_escribir on public.leads;
create trigger trg_leads_campana_al_escribir before update of ultimo_mensaje_lead_at on public.leads
  for each row when (new.ultimo_mensaje_lead_at is distinct from old.ultimo_mensaje_lead_at)
  execute function public.fn_leads_campana_al_escribir();

-- Cada madrugada (00:10 de Lima)
select cron.unschedule('clasificar-leads-campana') where exists (select 1 from cron.job where jobname = 'clasificar-leads-campana');
select cron.schedule('clasificar-leads-campana', '10 5 * * *', 'select public.clasificar_leads_por_campana()');

-- Resumen de campañas: las de admisión cuentan por la campaña del lead; las de anuncios, por fecha y origen
create or replace function public.resumen_campanas()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'nombre', c.nombre, 'origen', c.origen, 'inicio', c.inicio, 'fin', c.fin, 'activa', c.activa,
    'total', coalesce(s.total, 0),
    'contactados', coalesce(s.contactados, 0),
    'matriculados', coalesce(s.matriculados, 0),
    'perdidos', coalesce(s.perdidos, 0)
  ) order by c.inicio desc, c.id desc), '[]'::jsonb)
  from public.campanas c
  left join lateral (
    select count(*)::int total,
           (count(*) filter (where l.estado in ('lead_contactado', 'lead_atendido', 'lead_inscrito', 'lead_matriculado')))::int contactados,
           (count(*) filter (where l.estado = 'lead_matriculado'))::int matriculados,
           (count(*) filter (where l.estado in ('lead_perdido', 'lead_no_interesado')))::int perdidos
    from public.leads l
    where l.eliminado_at is null
      and case when c.origen is null then l.campana_id = c.id
               else (l.created_at at time zone 'America/Lima')::date between c.inicio and c.fin and l.origen_campana = c.origen end
  ) s on true
$$;

-- Recordatorios masivos: no a alumnos de campañas cerradas
CREATE OR REPLACE FUNCTION public.destinatarios_recordatorio(p_id bigint, p_ignorar_seleccion boolean DEFAULT false)
 RETURNS SETOF leads
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select l.*
  from public.recordatorios_alumnos r
  join public.leads l on true
  where r.id = p_id
    and l.eliminado_at is null
    and not l.no_recordatorios
    and not l.campana_cerrada                                      -- su campaña ya terminó
    and l.ultimo_mensaje_lead_at is not null                       -- ya nos escribió
    and l.estado not in ('lead_inscrito', 'lead_matriculado', 'lead_perdido', 'lead_no_interesado')
    and (not r.solo_registrados or l.dni is not null)
    and (cardinality(r.carreras) = 0
         or exists (select 1 from unnest(r.carreras) c where coalesce(l.carrera_interes, l.modalidad, '') ilike '%' || c || '%'))
    and not exists (select 1 from unnest(r.excluir_carreras) c where coalesce(l.carrera_interes, l.modalidad, '') ilike '%' || c || '%')
    and (p_ignorar_seleccion or r.solo_leads is null or l.id = any(r.solo_leads))
    and not exists (select 1 from public.recordatorios_envios e where e.recordatorio_id = r.id and e.lead_id = l.id)
    -- Automático por inactividad
    and (r.dias_sin_contacto is null or (
      l.asesor_id is not null
      -- último contacto: mensajes del chat (alumno o asesor), su último mensaje al bot o una llamada / "ya le respondí"
      and coalesce(greatest(l.ultimo_mensaje_at, l.ultimo_contacto, l.atendido_at), l.created_at)
          between now() - make_interval(days => r.dias_maximo) and now() - make_interval(days => r.dias_sin_contacto)
      -- el asesor ya agendó contactarlo
      and not exists (select 1 from public.tareas t where t.lead_id = l.id and t.completada_at is null and t.vence_at > now())
      -- una sola vez por alumno entre todos los recordatorios automáticos
      and not exists (select 1 from public.recordatorios_envios e join public.recordatorios_alumnos r2 on r2.id = e.recordatorio_id
                      where e.lead_id = l.id and r2.dias_sin_contacto is not null)
    ))
$function$;

-- Clasificación inicial
select public.clasificar_leads_por_campana();
