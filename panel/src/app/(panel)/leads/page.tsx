import type { Metadata } from 'next'
import Link from '@/components/Enlace'
import { ESTADOS_LEAD, ETIQUETAS_ESTADO, ETIQUETAS_FUENTE, ORIGENES, type Fuente, type LeadEstado } from '@crm/db'
import { InsigniaEstado } from '@/components/InsigniaEstado'
import { PuntajeInteres } from '@/components/PuntajeInteres'
import { fechaHora, haceCuanto } from '@/lib/formato'
import { exigirPermiso } from '@/lib/sesion'
import { fechaCorta, mesLima, nombreMes, rangoMes } from '@/lib/periodos'
import { FiltrosAvanzados } from '@/components/FiltrosAvanzados'
import { BarraMasiva } from './BarraMasiva'
import { VentanaWhatsApp } from '@/components/VentanaWhatsApp'
import { crearClienteServidor } from '@/lib/supabase/server'
import { rutaUbigeo } from '@/lib/ubigeos'
import { UBIGEOS } from '@/lib/ubigeos-servidor'
import { hoyLima, parametro } from '@/lib/texto'

export const metadata: Metadata = { title: 'Leads' }

const POR_PAGINA = 50

export default async function PaginaLeads(props: PageProps<'/leads'>) {
  const sp = await props.searchParams
  // "mes=2026-09" (selector de mes) se convierte en desde/hasta
  const mes = rangoMes(parametro(sp.mes))
  const filtros = {
    q: parametro(sp.q),
    estado: parametro(sp.estado),
    carrera: parametro(sp.carrera),
    convocatoria: parametro(sp.convocatoria),
    asesor: parametro(sp.asesor),
    origen: parametro(sp.origen),
    campana: parametro(sp.campana),
    // "todas": sin separar por campaña (por defecto, solo la campaña actual)
    ver: parametro(sp.ver) === 'todas' ? 'todas' : '',
    actividad: /^\d+$/.test(parametro(sp.actividad)) ? parametro(sp.actividad) : '',
    // Procedencia (desde el reporte): UBIGEO de 2 (departamento), 4 (provincia) o 6 dígitos (distrito)
    ubigeo: /^(\d{2}|\d{4}|\d{6})$/.test(parametro(sp.ubigeo)) ? parametro(sp.ubigeo) : '',
    desde: mes?.desde ?? parametro(sp.desde),
    hasta: mes?.hasta ?? parametro(sp.hasta),
    // "interes": primero los más interesados (puntaje); por defecto, los que escribieron último
    // Por defecto: los asignados o reasignados más recientes arriba
    orden: ['interes', 'mensaje'].includes(parametro(sp.orden)) ? parametro(sp.orden) : '',
  }
  const pagina = Math.max(1, Number.parseInt(parametro(sp.pagina) || '1', 10) || 1)

  const { esAdmin, puede } = await exigirPermiso('leads')
  const supabase = await crearClienteServidor()
  const { data: campanas } = await supabase.from('campanas').select('id, nombre, origen, inicio, fin, activa')
    .order('inicio', { ascending: false })
  const campana = (campanas ?? []).find((c) => String(c.id) === filtros.campana)
  const { data: actividad } = filtros.actividad
    ? await supabase.from('actividades').select('id, nombre, lugar').eq('id', Number(filtros.actividad)).maybeSingle()
    : { data: null }

  let consulta = supabase
    .from('leads')
    .select('id, nombre, telefono, dni, carrera_interes, modalidad, programa, convocatoria, estado, origen, origen_campana, reasignaciones, created_at, fecha_asignado, ultimo_contacto, reconsultas, sin_responder, ultimo_mensaje_lead_at, puntaje, puntaje_motivos, asesor:asesores!leads_asesor_id_fkey(nombre)', { count: 'exact' })

  if (filtros.q) {
    // Quita caracteres que alteran la sintaxis del filtro de PostgREST
    const q = filtros.q.replace(/[,()*%\\]/g, ' ').trim()
    if (q) consulta = consulta.or(`nombre.ilike.*${q}*,telefono.ilike.*${q}*,dni.ilike.*${q}*`)
  }
  if (ESTADOS_LEAD.includes(filtros.estado as LeadEstado)) consulta = consulta.eq('estado', filtros.estado as LeadEstado)
  if (filtros.carrera === 'Sin carrera') consulta = consulta.is('carrera_interes', null)
  else if (filtros.carrera) consulta = consulta.eq('carrera_interes', filtros.carrera)
  if (filtros.convocatoria) consulta = consulta.eq('convocatoria', filtros.convocatoria)
  if (esAdmin && filtros.asesor === 'sin_asesor') consulta = consulta.is('asesor_id', null)
  else if (esAdmin && filtros.asesor) consulta = consulta.eq('asesor_id', filtros.asesor)
  if (filtros.origen === 'Sin dato') consulta = consulta.is('origen_campana', null)
  else if (filtros.origen) consulta = consulta.eq('origen_campana', filtros.origen)
  if (filtros.actividad) consulta = consulta.eq('actividad_id', Number(filtros.actividad))
  if (filtros.ubigeo) consulta = consulta.like('ubigeo', `${filtros.ubigeo}%`)
  // Campaña de admisión (sin origen): la campaña del lead (los no matriculados pasan solos a la siguiente).
  // Campaña de anuncios (con origen): por fecha de registro y origen.
  if (campana?.origen) {
    consulta = consulta.gte('created_at', `${campana.inicio}T00:00:00-05:00`).lte('created_at', `${campana.fin}T23:59:59.999-05:00`)
    consulta = consulta.eq('origen_campana', campana.origen)
  } else if (campana) {
    consulta = consulta.eq('campana_id', campana.id)
  }
  // Por defecto, solo la campaña actual. Una búsqueda, un QR o una procedencia buscan en todas.
  const buscaEnTodas = !!(filtros.q || filtros.actividad || filtros.ubigeo)
  const soloActual = !campana && filtros.ver !== 'todas' && !buscaEnTodas
  if (soloActual) consulta = consulta.eq('campana_cerrada', false)
  // Fechas en hora de Lima (UTC-5)
  if (/^\d{4}-\d{2}-\d{2}$/.test(filtros.desde)) consulta = consulta.gte('created_at', `${filtros.desde}T00:00:00-05:00`)
  if (/^\d{4}-\d{2}-\d{2}$/.test(filtros.hasta)) consulta = consulta.lte('created_at', `${filtros.hasta}T23:59:59.999-05:00`)

  const desde = (pagina - 1) * POR_PAGINA
  const [{ data: leads, count, error }, { data: carreras }, { data: convocatorias }, { data: asesores }, { data: deCerradas }] = await Promise.all([
    // Por defecto, los últimos asignados o reasignados arriba ('mensaje': los que escribieron último)
    (filtros.orden === 'interes' ? consulta.order('puntaje', { ascending: false }).order('ultimo_contacto', { ascending: false })
      : filtros.orden === 'mensaje' ? consulta.order('ultimo_contacto', { ascending: false })
      : consulta.order('fecha_asignado', { ascending: false, nullsFirst: false }).order('ultimo_contacto', { ascending: false }))
      .range(desde, desde + POR_PAGINA - 1),
    supabase.from('vista_leads_por_carrera').select('carrera'),
    supabase.from('leads').select('convocatoria').not('convocatoria', 'is', null).limit(2000),
    esAdmin || puede('asignar')
      ? supabase.from('asesores').select('id, nombre').or('rol.eq.asesor,activo.eq.true').is('eliminado_at', null).order('nombre')
      : Promise.resolve({ data: [] as { id: string; nombre: string }[] }),
    // Cuántos hay en cada campaña cerrada (para sus pestañas)
    supabase.from('leads').select('campana_id').eq('campana_cerrada', true).limit(10000),
  ])

  // Pestañas por campaña de admisión: la actual, cada campaña cerrada (con sus leads) y todas
  const hoy = hoyLima()
  const deAdmision = (campanas ?? []).filter((c) => !c.origen && c.activa)
  const campanaActual = [...deAdmision].filter((c) => c.fin >= hoy).sort((a, b) => a.inicio.localeCompare(b.inicio))[0]
  const enCerrada = new Map<number, number>()
  for (const l of deCerradas ?? []) if (l.campana_id) enCerrada.set(l.campana_id, (enCerrada.get(l.campana_id) ?? 0) + 1)
  const cerradas = deAdmision.filter((c) => c.fin < hoy && enCerrada.get(c.id))
  const enlaceCampana = (cambios: { campana?: string; ver?: string }) => {
    const p = new URLSearchParams(Object.entries({ ...filtros, campana: '', ver: '', ...cambios }).filter(([, v]) => v))
    return `/leads?${p.toString()}` as `/leads?${string}`
  }
  const pestana = (activa: boolean) => `shrink-0 border-r border-slate-300 px-3 py-1.5 whitespace-nowrap last:border-r-0 ${activa ? 'bg-marca-600 text-white' : 'bg-superficie text-slate-700 hover:bg-slate-50'}`

  // Leads que llegaron a su asesor actual por un cambio (reasignación, reparto o a mano): dice "Reasignado"
  const { data: movidos } = leads?.length
    ? await supabase.from('movimientos_lead').select('lead_id').in('lead_id', leads.map((l) => l.id))
    : { data: [] }
  const reasignados = new Set((movidos ?? []).map((m) => m.lead_id))

  const listaConvocatorias =[...new Set((convocatorias ?? []).map((c) => c.convocatoria!))].sort().reverse()
  const total = count ?? 0
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA))
  const hayFiltros = Object.values(filtros).some(Boolean)

  const enlacePagina = (n: number) => {
    const p = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v))
    if (n > 1) p.set('pagina', String(n))
    return `/leads?${p.toString()}`
  }

  // Atajos de periodo: conservan los demás filtros y reemplazan fechas y campaña
  const enlacePeriodo = (desdeP: string, hastaP: string) => {
    const p = new URLSearchParams(Object.entries(filtros).filter(([k, v]) => v && !['desde', 'hasta', 'campana'].includes(k)))
    if (desdeP) p.set('desde', desdeP)
    if (hastaP) p.set('hasta', hastaP)
    return `/leads?${p.toString()}` as `/leads?${string}`
  }
  const periodos = [0, -1, -2].map((n) => {
    const m = mesLima(n)
    const r = rangoMes(m)!
    return { texto: n === 0 ? 'Este mes' : n === -1 ? 'Mes pasado' : nombreMes(m), ...r }
  })

  // Filtros del panel "Filtros" que están aplicados: se muestran como etiquetas que se quitan con ✕
  const periodoActual = periodos.find((q) => !filtros.campana && q.desde === filtros.desde && q.hasta === filtros.hasta)
  const fechaFiltro = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso)
  const nombreAsesor = filtros.asesor === 'sin_asesor' ? 'Sin asesor' : (asesores ?? []).find((a) => a.id === filtros.asesor)?.nombre ?? 'Elegido'
  const aplicados: { clave: string; texto: string }[] = [
    campana ? { clave: 'campana', texto: campana.nombre } : null,
    periodoActual ? { clave: 'periodo', texto: `Periodo: ${periodoActual.texto}` } : null,
    !periodoActual && filtros.desde ? { clave: 'desde', texto: `Desde ${fechaFiltro(filtros.desde)}` } : null,
    !periodoActual && filtros.hasta ? { clave: 'hasta', texto: `Hasta ${fechaFiltro(filtros.hasta)}` } : null,
    filtros.carrera ? { clave: 'carrera', texto: `Carrera: ${filtros.carrera}` } : null,
    filtros.convocatoria ? { clave: 'convocatoria', texto: `Convocatoria: ${filtros.convocatoria}` } : null,
    esAdmin && filtros.asesor ? { clave: 'asesor', texto: `Asesor: ${nombreAsesor}` } : null,
    filtros.origen ? { clave: 'origen', texto: `Nos conoció por: ${filtros.origen}` } : null,
    filtros.orden ? { clave: 'orden', texto: filtros.orden === 'mensaje' ? 'Escribieron último primero' : 'Más interesados primero' } : null,
  ].filter((a) => a !== null)
  /** La misma lista sin un filtro ("periodo" quita desde y hasta). */
  const sinFiltro = (clave: string) => {
    const quitar = clave === 'periodo' ? ['desde', 'hasta'] : [clave]
    const p = new URLSearchParams(Object.entries(filtros).filter(([k, v]) => v && !quitar.includes(k)))
    return `/leads?${p.toString()}` as `/leads?${string}`
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Leads</h1>
          <p className="text-sm text-slate-500">
            {esAdmin ? 'Todos los leads' : 'Tus leads asignados'} · {total} {total === 1 ? 'resultado' : 'resultados'}
          </p>
        </div>
        <div className="flex gap-2">
          {/* Descarga con los mismos filtros de la lista */}
          {puede('exportar') && <a
            href={`/leads/exportar?${new URLSearchParams(Object.entries(filtros).filter(([, v]) => v)).toString()}`}
            className="boton-secundario" download
          >
            ⬇ Exportar Excel
          </a>}
          {/* En el celular "Registrar" ya está en la barra inferior */}
          {puede('registrar') && <Link href="/leads/nuevo" className="boton max-md:hidden">+ Registrar lead</Link>}
        </div>
      </div>

      {/* Pestañas por campaña: los de una campaña cerrada (ej. los que ya ingresaron) quedan aparte */}
      {deAdmision.length > 0 && (
        <div className="space-y-1">
          <nav className="flex max-w-full overflow-x-auto rounded-lg border border-slate-300 text-sm" aria-label="Campañas">
            <Link href={enlaceCampana({})} className={pestana(soloActual)}>
              📣 Campaña actual{campanaActual ? `: ${campanaActual.nombre}` : ''}{soloActual ? ` · ${total}` : ''}
            </Link>
            {cerradas.map((c) => (
              <Link key={c.id} href={enlaceCampana({ campana: String(c.id) })} className={pestana(campana?.id === c.id)}>
                🗄️ {c.nombre} · cerrada <span className="opacity-70">{enCerrada.get(c.id)}</span>
              </Link>
            ))}
            <Link href={enlaceCampana({ ver: 'todas' })} className={pestana(!soloActual && !campana)}>Todas</Link>
          </nav>
          {buscaEnTodas && !campana && filtros.ver !== 'todas' && (
            <p className="text-xs text-slate-500">Buscando en todas las campañas.</p>
          )}
          {campana && !campana.origen && campana.fin < hoy && (
            <p className="text-xs text-slate-500">
              Campaña cerrada: aquí quedan los matriculados y los que no siguieron. Los demás pasaron solos a la campaña actual.
              Si alguno vuelve a escribir (y no está matriculado), pasa a la campaña actual.
            </p>
          )}
        </div>
      )}

      <form className="tarjeta p-3 sm:p-4">
        <FiltrosAvanzados
          activos={aplicados.length}
          barra={<>
            <input name="q" defaultValue={filtros.q} placeholder="⌕ Buscar nombre, celular o DNI" className="campo min-w-0 flex-1 basis-56 py-2 max-sm:basis-full" aria-label="Buscar" />
            <select name="estado" defaultValue={filtros.estado} className="campo min-w-0 flex-1 py-2 sm:w-auto sm:flex-none" aria-label="Estado">
              <option value="">Todos los estados</option>
              {ESTADOS_LEAD.map((e) => <option key={e} value={e}>{ETIQUETAS_ESTADO[e]}</option>)}
            </select>
          </>}
          acciones={<button className="boton" aria-label="Buscar"><span aria-hidden className="sm:hidden">⌕</span><span className="hidden sm:inline">Buscar</span></button>}
        >
          {/* Periodo rápido: mes o campaña */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <span className="text-sm text-slate-500">Periodo:</span>
            <div className="flex max-w-full overflow-x-auto rounded-lg border border-slate-300 text-sm">
              {periodos.map((q) => {
                const activo = !filtros.campana && q.desde === filtros.desde && q.hasta === filtros.hasta
                return (
                  <Link
                    key={q.texto} href={enlacePeriodo(q.desde, q.hasta)}
                    className={`shrink-0 border-r border-slate-300 px-3 py-1.5 whitespace-nowrap first-letter:uppercase last:border-r-0 ${activo ? 'bg-marca-600 text-white' : 'bg-superficie text-slate-700 hover:bg-slate-50'}`}
                  >
                    {q.texto}
                  </Link>
                )
              })}
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              o elige un mes <input type="month" name="mes" aria-label="Mes" className="campo w-auto py-1.5" />
            </label>
            {(campanas ?? []).length > 0 && (
              <select name="campana" defaultValue={filtros.campana} className="campo w-auto max-w-full py-1.5" aria-label="Campaña">
                <option value="">Todas las campañas</option>
                {(campanas ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre} ({fechaCorta(c.inicio)} – {fechaCorta(c.fin)})</option>
                ))}
              </select>
            )}
          </div>
          <select name="carrera" defaultValue={filtros.carrera} className="campo" aria-label="Carrera">
            <option value="">Todas las carreras</option>
            {(carreras ?? []).map((c) => <option key={c.carrera} value={c.carrera!}>{c.carrera}</option>)}
          </select>
          <select name="convocatoria" defaultValue={filtros.convocatoria} className="campo" aria-label="Convocatoria">
            <option value="">Todas las convocatorias</option>
            {listaConvocatorias.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {esAdmin && (
            <select name="asesor" defaultValue={filtros.asesor} className="campo" aria-label="Asesor">
              <option value="">Todos los asesores</option>
              <option value="sin_asesor">Sin asesor</option>
              {(asesores ?? []).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
            </select>
          )}
          <select name="origen" defaultValue={filtros.origen} className="campo" aria-label="Nos conoció por">
            <option value="">Todos los orígenes</option>
            {ORIGENES.map((o) => <option key={o} value={o}>{o}</option>)}
            <option value="Sin dato">Sin dato</option>
          </select>
          <select name="orden" defaultValue={filtros.orden} className="campo" aria-label="Ordenar">
            <option value="">Ordenar: asignados o reasignados más recientes</option>
            <option value="mensaje">Ordenar: escribieron último</option>
            <option value="interes">Ordenar: más interesados primero</option>
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            Registrado desde <input type="date" name="desde" defaultValue={filtros.desde} className="campo" />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            hasta <input type="date" name="hasta" defaultValue={filtros.hasta} className="campo" />
          </label>
          <div className="flex items-center sm:col-span-2 lg:col-span-1 lg:justify-end">
            <button className="boton w-full lg:w-auto">Aplicar filtros</button>
          </div>
        </FiltrosAvanzados>
        {actividad && <input type="hidden" name="actividad" value={actividad.id} />}
        {filtros.ver && <input type="hidden" name="ver" value={filtros.ver} />}
        {filtros.ubigeo && <input type="hidden" name="ubigeo" value={filtros.ubigeo} />}

        {/* Filtros aplicados: se ven de un vistazo y se quitan con ✕ */}
        {(aplicados.length > 0 || campana || actividad || filtros.ubigeo) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {campana && (
              <span className="rounded-full bg-marca-50 px-2.5 py-1 text-marca-700">
                📣 Campaña <b>{campana.nombre}</b> ({fechaCorta(campana.inicio)} – {fechaCorta(campana.fin)}{campana.origen ? ` · ${campana.origen}` : ''})
                <Link href={sinFiltro('campana')} className="ml-1.5 font-semibold hover:text-rose-600" aria-label="Quitar campaña">✕</Link>
              </span>
            )}
            {actividad && (
              <span className="rounded-full bg-dorado-50 px-2.5 py-1 text-dorado-700">
                QR de <b>{actividad.nombre}</b>{actividad.lugar ? ` (${actividad.lugar})` : ''}
                <Link href={sinFiltro('actividad')} className="ml-1.5 font-semibold hover:text-rose-600" aria-label="Quitar actividad">✕</Link>
              </span>
            )}
            {filtros.ubigeo && (
              <span className="rounded-full bg-marca-50 px-2.5 py-1 text-marca-700">
                📍 De <b>{rutaUbigeo(filtros.ubigeo.padEnd(6, '0'), UBIGEOS)}</b>
                <Link href={sinFiltro('ubigeo')} className="ml-1.5 font-semibold hover:text-rose-600" aria-label="Quitar procedencia">✕</Link>
              </span>
            )}
            {aplicados.filter((a) => a.clave !== 'campana').map((a) => (
              <span key={a.clave} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700">
                {a.texto}
                <Link href={sinFiltro(a.clave)} className="ml-1.5 font-semibold text-slate-400 hover:text-rose-600" aria-label={`Quitar ${a.texto}`}>✕</Link>
              </span>
            ))}
            {hayFiltros && <Link href="/leads" className="font-medium text-marca-700 hover:underline">Limpiar todo</Link>}
          </div>
        )}
      </form>

      {error && <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">Error cargando leads: {error.message}</p>}

      <BarraMasiva asesores={puede('asignar') ? asesores ?? [] : []} puedePapelera={puede('papelera')} />

      <div className="tarjeta overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="w-10 py-3 pl-4">
                <input type="checkbox" data-lead-todos aria-label="Seleccionar todos los de esta página" className="h-4 w-4 accent-marca-600" />
              </th>
              <th className="px-4 py-3">Lead</th>
              <th className="hidden px-4 py-3 md:table-cell">Interés</th>
              <th className="hidden px-4 py-3 md:table-cell">Convocatoria</th>
              <th className="hidden px-4 py-3 md:table-cell">Estado</th>
              {esAdmin && <th className="hidden px-4 py-3 md:table-cell">Asesor</th>}
              <th className="hidden px-4 py-3 md:table-cell">Fuente</th>
              <th className="px-4 py-3">Último contacto</th>
              <th className="px-4 py-3" title="Hace cuánto se le asignó o reasignó el lead a su asesor actual">Asignado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(leads ?? []).map((l) => (
              <tr key={l.id} className="hover:bg-slate-50 has-checked:bg-marca-50">
                <td className="py-3 pl-4">
                  <input type="checkbox" data-lead-sel value={l.id} aria-label={`Seleccionar ${l.nombre ?? l.telefono}`} className="h-4 w-4 accent-marca-600" />
                </td>
                <td className="px-4 py-3">
                  <Link href={`/leads/${l.id}`} className="font-medium text-marca-700 hover:underline">
                    {l.nombre ?? 'Sin nombre'}
                  </Link>
                  <span className="ml-2"><PuntajeInteres puntaje={l.puntaje} motivos={l.puntaje_motivos} /></span>
                  {l.sin_responder && (
                    <Link href={`/chats/${l.id}`} className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-700">✉ Sin responder</Link>
                  )}
                  <span className="ml-1"><VentanaWhatsApp ultimoMensajeAlumno={l.ultimo_mensaje_lead_at} variante="mini" /></span>
                  <p className="text-xs text-slate-500">
                    {l.telefono}{l.dni ? ` · DNI ${l.dni}` : ''}
                  </p>
                  {/* Celular: estado, carrera y asesor debajo del nombre (las columnas se esconden) */}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 md:hidden">
                    <InsigniaEstado estado={l.estado} />
                    {(l.carrera_interes ?? l.modalidad) && <span>{l.programa === 'cepre' ? 'CePre · ' : ''}{l.carrera_interes ?? l.modalidad}</span>}
                    {esAdmin && <span>· {l.asesor?.nombre ?? 'Sin asesor'}</span>}
                  </div>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {l.programa === 'cepre' && <span className="mr-1 rounded bg-violet-100 px-1.5 py-0.5 text-xs font-medium text-violet-700">CePre</span>}
                  {l.carrera_interes ?? l.modalidad ?? <span className="text-slate-400">—</span>}
                </td>
                <td className="hidden px-4 py-3 md:table-cell">{l.convocatoria ?? <span className="text-slate-400">—</span>}</td>
                <td className="hidden px-4 py-3 md:table-cell"><InsigniaEstado estado={l.estado} /></td>
                {esAdmin && <td className="hidden px-4 py-3 md:table-cell">{l.asesor?.nombre ?? <span className="text-slate-400">Sin asesor</span>}</td>}
                <td className="hidden px-4 py-3 text-slate-600 md:table-cell">
                  {ETIQUETAS_FUENTE[l.origen as Fuente] ?? l.origen}
                  {l.origen_campana && <p className="text-xs text-slate-500">📣 {l.origen_campana}</p>}
                </td>
                <td className="px-4 py-3 text-xs whitespace-nowrap md:text-sm" title={`Último contacto: ${fechaHora(l.ultimo_contacto)} · Registrado: ${fechaHora(l.created_at)}`}>
                  {haceCuanto(l.ultimo_contacto)}
                  {l.reconsultas > 0 && (
                    <span className="ml-1 text-xs text-slate-500" title="Veces que volvió a consultar">🔁 {l.reconsultas}</span>
                  )}
                  {l.reasignaciones > 0 && (
                    <span className="ml-1 text-xs text-amber-600" title="Veces que se reasignó por no ser contactado a tiempo">⇄ {l.reasignaciones}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs whitespace-nowrap md:text-sm" title={l.fecha_asignado ? `${reasignados.has(l.id) ? 'Reasignado' : 'Asignado'} el ${fechaHora(l.fecha_asignado)}` : undefined}>
                  {l.asesor && l.fecha_asignado ? (
                    <>
                      {haceCuanto(l.fecha_asignado)}
                      <p className={`text-xs ${reasignados.has(l.id) ? 'text-amber-600' : 'text-slate-400'}`}>{reasignados.has(l.id) ? 'reasignado' : 'asignado'}</p>
                    </>
                  ) : <span className="text-slate-400">—</span>}
                </td>
              </tr>
            ))}
            {!leads?.length && (
              <tr>
                <td colSpan={esAdmin ? 9 : 8} className="px-4 py-12 text-center text-slate-500">
                  {hayFiltros ? 'No hay leads con estos filtros.' : 'Todavía no hay leads.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {paginas > 1 && (
        <nav className="flex items-center justify-between text-sm">
          <span className="text-slate-500">Página {pagina} de {paginas}</span>
          <div className="flex gap-2">
            {pagina > 1 && <Link href={enlacePagina(pagina - 1) as `/leads?${string}`} className="boton-secundario">← Anterior</Link>}
            {pagina < paginas && <Link href={enlacePagina(pagina + 1) as `/leads?${string}`} className="boton-secundario">Siguiente →</Link>}
          </div>
        </nav>
      )}
    </div>
  )
}
