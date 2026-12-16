-- =====================================================================
--  Respuestas rápidas por campaña (como las carpetas con vigencia de los
--  helpdesks: Zendesk/Freshdesk). Una respuesta es PERMANENTE (sin campaña)
--  o pertenece a una CAMPAÑA con fechas (ej. "Examen 14 de febrero").
--  Al pasar la fecha "hasta", sus mensajes salen solos del chat y quedan
--  archivados (no se borran): se pueden reutilizar cambiando las fechas.
-- =====================================================================

create table if not exists public.respuestas_campanas (
  id         bigint generated always as identity primary key,
  nombre     text not null check (length(trim(nombre)) between 1 and 60),
  desde      date,
  hasta      date not null,
  created_at timestamptz not null default now(),
  check (desde is null or hasta >= desde)
);

comment on table public.respuestas_campanas is 'Campañas de las respuestas rápidas: fuera de su rango de fechas (hora de Lima) sus respuestas no salen en el chat.';

alter table public.respuestas_campanas enable row level security;
revoke all on public.respuestas_campanas from anon;
grant select, insert, update, delete on public.respuestas_campanas to authenticated;

drop policy if exists "respuestas_campanas: las ven los del panel" on public.respuestas_campanas;
create policy "respuestas_campanas: las ven los del panel" on public.respuestas_campanas
  for select to authenticated using ((select public.mi_asesor_id()) is not null);
drop policy if exists "respuestas_campanas: las administra quien tiene el permiso" on public.respuestas_campanas;
create policy "respuestas_campanas: las administra quien tiene el permiso" on public.respuestas_campanas
  for all to authenticated
  using ((select public.tiene_permiso('respuestas')))
  with check ((select public.tiene_permiso('respuestas')));

alter table public.respuestas_rapidas
  add column if not exists campana_id bigint references public.respuestas_campanas(id) on delete set null;
create index if not exists idx_respuestas_rapidas_campana on public.respuestas_rapidas (campana_id);

-- Campañas actuales con las respuestas que ya existen (Medicina no se toca: queda como está)
do $$
declare v bigint;
begin
  if not exists (select 1 from public.respuestas_campanas) then
    insert into public.respuestas_campanas (nombre, desde, hasta) values ('Pago anticipado Ingresantes 2027-1', null, '2026-12-31') returning id into v;
    update public.respuestas_rapidas set campana_id = v where titulo = 'Pago anticipado Ingresantes 2027-1' and asesor_id is null;

    insert into public.respuestas_campanas (nombre, desde, hasta) values ('Simulacro virtual 10 de enero', null, '2027-01-10') returning id into v;
    update public.respuestas_rapidas set campana_id = v where titulo = 'Simulacro virtual 10 de enero' and asesor_id is null;

    insert into public.respuestas_campanas (nombre, desde, hasta) values ('CEPRE Verano 2027-1', null, '2027-02-10') returning id into v;
    update public.respuestas_rapidas set campana_id = v where titulo = 'CEPRE Verano 2027-1' and asesor_id is null;

    insert into public.respuestas_campanas (nombre, desde, hasta) values ('Examen 14 de febrero 2027', null, '2027-02-08') returning id into v;
    update public.respuestas_rapidas set campana_id = v where titulo = 'Examen 14 de febrero' and asesor_id is null;
  end if;
end $$;
