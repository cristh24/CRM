'use client'

import { useActionState, useOptimistic, useState, useTransition } from 'react'
import { CATEGORIAS_RESPUESTA, categoriaRespuesta, estadoCampana, type CampanaDeRespuestas, type RespuestaRapida } from '@crm/db'
import { useConfirmar } from '@/components/Confirmacion'
import { cambiarActiva, cambiarPara, cambiarUso, eliminarCampana, eliminarRespuesta, eliminarRespuestasDeCampana, guardarCampana, guardarRespuesta, type Resultado } from './acciones'

export interface AsesorOpcion { id: string; nombre: string }

/** "2027-02-08" -> "08/02/2027" */
export const fechaCampana = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`

const ESTADOS = {
  vigente: { texto: 'Vigente', clase: 'bg-emerald-100 text-emerald-800' },
  proxima: { texto: 'Próxima', clase: 'bg-sky-100 text-sky-800' },
  terminada: { texto: 'Terminada · archivada', clase: 'bg-slate-200 text-slate-600' },
} as const

/** Etiqueta de la campaña de una respuesta (con su estado de hoy). */
export function EtiquetaCampana({ campana, hoy }: { campana: CampanaDeRespuestas; hoy: string }) {
  const e = ESTADOS[estadoCampana(campana, hoy)]
  return (
    <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-normal ${e.clase}`} title={`${e.texto}${campana.desde ? ` · desde el ${fechaCampana(campana.desde)}` : ''} · hasta el ${fechaCampana(campana.hasta)}`}>
      🗓️ {campana.nombre} · {e.texto === 'Vigente' ? `hasta el ${fechaCampana(campana.hasta)}` : e.texto}
    </span>
  )
}

/** Formulario de una campaña (nombre y vigencia). */
function FormularioCampana({ campana, alGuardar }: { campana?: CampanaDeRespuestas; alGuardar?: () => void }) {
  const [r, accion, guardando] = useActionState<Resultado, FormData>(
    async (previo, formData) => {
      const resultado = await guardarCampana(campana?.id ?? null, previo, formData)
      if (resultado.ok) alGuardar?.()
      return resultado
    },
    {},
  )
  return (
    <form action={accion} className="grid gap-3 md:grid-cols-[1fr_10rem_10rem_auto] md:items-end">
      <label className="text-sm text-slate-600">Nombre de la campaña
        <input name="nombre" required maxLength={60} defaultValue={campana?.nombre} placeholder="Ej.: Examen 14 de febrero 2027" className="campo mt-1" />
      </label>
      <label className="text-sm text-slate-600">Desde <span className="text-xs">(opcional)</span>
        <input name="desde" type="date" defaultValue={campana?.desde ?? ''} className="campo mt-1" />
      </label>
      <label className="text-sm text-slate-600">Hasta
        <input name="hasta" type="date" required defaultValue={campana?.hasta} className="campo mt-1" />
      </label>
      <button className="boton" disabled={guardando}>{guardando ? 'Guardando…' : campana ? 'Guardar' : 'Crear campaña'}</button>
      <div className="md:col-span-4"><Mensaje r={r} /></div>
    </form>
  )
}

/** Lista de campañas: cuántas respuestas tiene cada una, su estado y (con permiso) editar o eliminar. */
export function ListaCampanas({ campanas, cuantas, hoy, admin }: {
  campanas: CampanaDeRespuestas[]; cuantas: Record<number, number>; hoy: string; admin: boolean
}) {
  return (
    <div className="space-y-3">
      {admin && (
        <details className="rounded-lg border border-dashed border-slate-300 p-4">
          <summary className="cursor-pointer text-sm font-medium">+ Nueva campaña</summary>
          <p className="mt-1 mb-3 text-xs text-slate-500">
            Al pasar la fecha «hasta», sus respuestas dejan de salir en el chat y quedan archivadas (no se borran). Para reutilizarla en otra fecha, solo cambia sus fechas.
          </p>
          <FormularioCampana />
        </details>
      )}
      {campanas.length ? (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {campanas.map((c) => <FilaCampana key={c.id} campana={c} cuantas={cuantas[c.id] ?? 0} hoy={hoy} admin={admin} />)}
        </ul>
      ) : <p className="text-sm text-slate-500">Aún no hay campañas.</p>}
    </div>
  )
}

function FilaCampana({ campana, cuantas, hoy, admin }: { campana: CampanaDeRespuestas; cuantas: number; hoy: string; admin: boolean }) {
  const [editando, setEditando] = useState(false)
  const [r, setR] = useState<Resultado>({})
  const [pendiente, iniciar] = useTransition()
  const confirmar = useConfirmar()
  const estado = estadoCampana(campana, hoy)
  return (
    <li className={`px-4 py-3 ${estado === 'terminada' ? 'bg-slate-50' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <b>🗓️ {campana.nombre}</b>
          <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${ESTADOS[estado].clase}`}>{ESTADOS[estado].texto}</span>
          <span className="ml-2 text-xs text-slate-500">
            {campana.desde ? `del ${fechaCampana(campana.desde)} ` : ''}hasta el {fechaCampana(campana.hasta)} · {cuantas} {cuantas === 1 ? 'respuesta' : 'respuestas'}
          </span>
        </p>
        {admin && (
          <div className="flex flex-wrap gap-3 text-xs font-medium">
            <button onClick={() => setEditando(!editando)} className="text-marca-700 hover:underline">{editando ? 'Cerrar' : estado === 'terminada' ? 'Reutilizar (cambiar fechas)' : 'Editar'}</button>
            <button
              disabled={pendiente} className="text-slate-500 hover:underline"
              onClick={async () => {
                if (await confirmar({ titulo: '¿Quitar esta campaña?', mensaje: `Sus ${cuantas} respuestas no se borran: pasan a ser permanentes.`, confirmar: 'Quitar campaña' })) {
                  iniciar(async () => setR(await eliminarCampana(campana.id)))
                }
              }}
            >
              Quitar campaña
            </button>
            {estado === 'terminada' && cuantas > 0 && (
              <button
                disabled={pendiente} className="text-rose-600 hover:underline"
                onClick={async () => {
                  if (await confirmar({ titulo: '¿Eliminar la campaña y sus respuestas?', mensaje: `Se eliminarán «${campana.nombre}» y sus ${cuantas} respuestas. No se puede deshacer.`, confirmar: 'Eliminar todo', peligro: true })) {
                    iniciar(async () => setR(await eliminarRespuestasDeCampana(campana.id)))
                  }
                }}
              >
                Eliminar con sus respuestas
              </button>
            )}
          </div>
        )}
      </div>
      {editando && <div className="mt-3"><FormularioCampana campana={campana} alGuardar={() => setEditando(false)} /></div>}
      <Mensaje r={r} />
    </li>
  )
}

function Mensaje({ r }: { r: Resultado }) {
  if (r.error) return <p role="alert" className="text-sm text-rose-600">{r.error}</p>
  if (r.ok) return <p className="text-sm text-emerald-600">{r.ok}</p>
  return null
}

/** Selector "para quién" del formulario (solo quien administra las respuestas). */
function SelectorPara({ valor, asesores, miId }: { valor: string; asesores: AsesorOpcion[]; miId: string }) {
  return (
    <select name="para" defaultValue={valor} className="campo mt-1" aria-label="Para quién">
      <option value="todos">👥 Para todos</option>
      <option value={miId}>👤 Personal (mía)</option>
      {asesores.filter((a) => a.id !== miId).map((a) => <option key={a.id} value={a.id}>👤 Personal de {a.nombre}</option>)}
    </select>
  )
}

export function FormularioRespuesta({ respuesta, alGuardar, admin, asesores, miId, campanas, hoy }: {
  respuesta?: RespuestaRapida; alGuardar?: () => void; admin: boolean; asesores: AsesorOpcion[]; miId: string
  campanas: CampanaDeRespuestas[]; hoy: string
}) {
  // Se puede elegir una campaña que no terminó (o la que ya tiene)
  const elegibles = campanas.filter((c) => estadoCampana(c, hoy) !== 'terminada' || c.id === respuesta?.campana_id)
  const [r, accion, guardando] = useActionState<Resultado, FormData>(
    async (previo, formData) => {
      const resultado = await guardarRespuesta(respuesta?.id ?? null, previo, formData)
      if (resultado.ok) alGuardar?.()
      return resultado
    },
    {},
  )

  return (
    <form action={accion} className={`grid gap-3 ${admin ? 'md:grid-cols-[1fr_12rem_12rem_12rem_5rem]' : 'md:grid-cols-[1fr_12rem_12rem_5rem]'}`}>
      <label className="text-sm text-slate-600">Título
        <input name="titulo" required maxLength={80} defaultValue={respuesta?.titulo} placeholder="Ej.: Costos de pensión" className="campo mt-1" />
      </label>
      <label className="text-sm text-slate-600">Categoría
        <select name="categoria" defaultValue={respuesta?.categoria ?? 'otros'} className="campo mt-1" aria-label="Categoría">
          {CATEGORIAS_RESPUESTA.map((c) => <option key={c.clave} value={c.clave}>{c.icono} {c.nombre}</option>)}
        </select>
      </label>
      <label className="text-sm text-slate-600">Campaña
        <select name="campana" defaultValue={respuesta?.campana_id ?? ''} className="campo mt-1" aria-label="Campaña">
          <option value="">📌 Permanente (siempre)</option>
          {elegibles.map((c) => <option key={c.id} value={c.id}>🗓️ {c.nombre} (hasta el {fechaCampana(c.hasta)})</option>)}
        </select>
      </label>
      {admin && (
        <label className="text-sm text-slate-600">Para quién
          <SelectorPara valor={respuesta ? (respuesta.asesor_id ?? 'todos') : 'todos'} asesores={asesores} miId={miId} />
        </label>
      )}
      <label className="text-sm text-slate-600">Orden
        <input name="orden" type="number" defaultValue={respuesta?.orden ?? 100} className="campo mt-1" />
      </label>
      <label className={`text-sm text-slate-600 ${admin ? 'md:col-span-5' : 'md:col-span-4'}`}>Mensaje
        <textarea
          name="contenido" required maxLength={1500} rows={4} defaultValue={respuesta?.contenido}
          placeholder="Hola {nombre}, la pensión de {carrera} es…" className="campo mt-1"
        />
      </label>
      <div className={`flex flex-wrap items-center gap-3 ${admin ? 'md:col-span-5' : 'md:col-span-4'}`}>
        <button className="boton" disabled={guardando}>{guardando ? 'Guardando…' : respuesta ? 'Guardar cambios' : 'Crear respuesta'}</button>
        <Mensaje r={r} />
      </div>
    </form>
  )
}

export function FilaRespuesta({ respuesta, usada, puedeEditar, admin, asesores, miId, duenio, campanas, hoy }: {
  respuesta: RespuestaRapida
  campanas: CampanaDeRespuestas[]
  hoy: string
  /** La usa en su chat (no la ocultó) */
  usada: boolean
  /** Es suya o administra las respuestas */
  puedeEditar: boolean
  admin: boolean
  asesores: AsesorOpcion[]
  miId: string
  /** Nombre del dueño, para las personales de otros */
  duenio?: string
}) {
  const [editando, setEditando] = useState(false)
  const [r, setR] = useState<Resultado>({})
  const [pendiente, iniciar] = useTransition()
  const confirmar = useConfirmar()
  const ejecutar = (accion: () => Promise<Resultado>) => iniciar(async () => setR(await accion()))
  // La casilla cambia al instante; si falla, vuelve sola al valor del servidor
  const [usadaVista, setUsadaVista] = useOptimistic(usada)
  const deOtro = !!respuesta.asesor_id && respuesta.asesor_id !== miId
  const campana = campanas.find((c) => c.id === respuesta.campana_id)
  const archivada = !!campana && estadoCampana(campana, hoy) !== 'vigente'

  return (
    <li className={`px-5 py-4 ${respuesta.activa && !archivada && (usadaVista || deOtro) ? '' : 'bg-slate-50 opacity-70'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {respuesta.titulo}
            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">{categoriaRespuesta(respuesta.categoria).icono} {categoriaRespuesta(respuesta.categoria).nombre}</span>
            {campana && <EtiquetaCampana campana={campana} hoy={hoy} />}
            {!respuesta.activa && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">Inactiva</span>}
            {duenio && <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-700">👤 {duenio}</span>}
          </p>
          {!editando && <p className="mt-1 text-sm whitespace-pre-wrap text-slate-600">{respuesta.contenido}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
          {!deOtro && respuesta.activa && (
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-700" title="Si la desmarcas, no sale en tu chat (⚡ y /)">
              <input
                type="checkbox" checked={usadaVista} disabled={pendiente}
                onChange={(e) => { const usar = e.target.checked; iniciar(async () => { setUsadaVista(usar); setR(await cambiarUso(respuesta.id, usar)) }) }}
                className="h-4 w-4 accent-marca-600"
              />
              La uso
            </label>
          )}
          {admin && (
            <select
              value={respuesta.asesor_id ?? 'todos'} disabled={pendiente} aria-label="Para quién"
              onChange={(e) => ejecutar(() => cambiarPara(respuesta.id, e.target.value))}
              className="rounded border border-slate-300 bg-superficie px-1.5 py-0.5 text-xs"
            >
              <option value="todos">👥 Para todos</option>
              <option value={miId}>👤 Personal (mía)</option>
              {asesores.filter((a) => a.id !== miId).map((a) => <option key={a.id} value={a.id}>👤 {a.nombre}</option>)}
            </select>
          )}
          {puedeEditar && (
            <>
              <button onClick={() => setEditando(!editando)} className="text-marca-700 hover:underline">{editando ? 'Cerrar' : 'Editar'}</button>
              {(admin || respuesta.asesor_id === miId) && (
                <button disabled={pendiente} onClick={() => ejecutar(() => cambiarActiva(respuesta.id, !respuesta.activa))} className="text-slate-500 hover:underline">
                  {respuesta.activa ? 'Desactivar' : 'Activar'}
                </button>
              )}
              <button
                disabled={pendiente} className="text-rose-600 hover:underline"
                onClick={async () => {
                  const mensaje = respuesta.asesor_id ? `"${respuesta.titulo}" se eliminará.` : `"${respuesta.titulo}" dejará de aparecer en el chat de todos.`
                  if (await confirmar({ titulo: '¿Eliminar esta respuesta rápida?', mensaje, confirmar: 'Eliminar', peligro: true })) {
                    ejecutar(() => eliminarRespuesta(respuesta.id))
                  }
                }}
              >
                Eliminar
              </button>
            </>
          )}
        </div>
      </div>
      {editando && (
        <div className="mt-3">
          <FormularioRespuesta respuesta={respuesta} alGuardar={() => setEditando(false)} admin={admin} asesores={asesores} miId={miId} campanas={campanas} hoy={hoy} />
        </div>
      )}
      <Mensaje r={r} />
    </li>
  )
}
