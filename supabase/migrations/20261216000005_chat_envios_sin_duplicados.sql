-- =====================================================================
--  Ahorro de espacio (plan gratis: 1 GB): el mismo folleto PDF se guardaba
--  una vez por cada envío (un PDF de 6 MB estaba 14 veces). Ahora el panel
--  guarda cada archivo una sola vez en "chat-envios/comun/<huella SHA-256>"
--  y, si ya existe, reutiliza su enlace.
-- =====================================================================
drop policy if exists "chat-envios: sube a la carpeta común" on storage.objects;
create policy "chat-envios: sube a la carpeta común" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-envios' and (storage.foldername(name))[1] = 'comun');
