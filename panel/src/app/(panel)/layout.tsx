import { cookies } from 'next/headers'
import { AvisosEscritorio } from '@/components/AvisosEscritorio'
import { BarraInferior } from '@/components/BarraInferior'
import { BotonBuscar } from '@/components/BotonBuscar'
import { ProveedorConfirmacion } from '@/components/Confirmacion'
import { LogoUpeu } from '@/components/LogoUpeu'
import { MenuMovil } from '@/components/MenuMovil'
import { Navegacion } from '@/components/Navegacion'
import { PaletaComandos } from '@/components/PaletaComandos'
import { RefrescoEnVivo } from '@/components/RefrescoEnVivo'
import { SelectorTema } from '@/components/SelectorTema'
import { etiquetaRol, obtenerSesion } from '@/lib/sesion'
import { contarPendientes } from '@/lib/pendientes'
import { crearClienteServidor } from '@/lib/supabase/server'
import { fechaHora } from '@/lib/formato'
import { COOKIE_MENU, COOKIE_TEMA, TEMA_POR_DEFECTO, type Tema } from '@/lib/tema'
import { AlternarMenu } from '@/components/AlternarMenu'
import { cerrarSesion } from '../login/acciones'
import { FormularioClave } from './cuenta/FormularioClave'

export default async function LayoutPanel({ children }: { children: React.ReactNode }) {
  const sesion = await obtenerSesion()
  const { perfil, permisos, superadmin, debeCambiarClave } = sesion
  const supabase = await crearClienteServidor()
  const [{ count: sinResponder }, pendientes, { data: revision }, { data: estadoPrompt }, { data: conexion }] = await Promise.all([
    supabase.from('leads').select('id', { count: 'exact', head: true }).eq('sin_responder', true),
    contarPendientes(supabase),
    // Respuestas del bot sin revisar (solo para quien administra la base de conocimiento)
    // (solo cuenta: el detector completo con cada pregunta es para la página Revisión del bot)
    sesion.puede('conocimiento') ? supabase.rpc('contar_revision_bot') : Promise.resolve({ data: 0 }),
    // Fichas vencidas que BuilderBot aún tiene (hay que pegar el prompt nuevo)
    sesion.puede('conocimiento') ? supabase.rpc('estado_prompt_genesys') : Promise.resolve({ data: null }),
    // Conexión de WhatsApp de Genesys (la guarda el webhook: status.ready / status.disconnect)
    supabase.from('ajustes').select('valor').eq('clave', 'whatsapp_estado').maybeSingle(),
  ])
  let whatsappCaido: string | null = null
  try {
    const e = conexion?.valor ? JSON.parse(conexion.valor) as { estado?: string; desde?: string } : null
    if (e?.estado === 'desconectado') whatsappCaido = e.desde ?? ''
  } catch { /* sin estado guardado */ }
  const promptVencido = ((estadoPrompt as { vencidas?: unknown[] } | null)?.vencidas ?? []).length
  const revisionBot = revision ?? 0
  const temaGuardado = ((await cookies()).get(COOKIE_TEMA)?.value ?? TEMA_POR_DEFECTO) as Tema
  // Menú lateral plegado a solo íconos (lo elige cada usuario; más espacio para el chat)
  const menuCompacto = (await cookies()).get(COOKIE_MENU)?.value === '1'
  const iniciales = perfil.nombre.split(' ').slice(0, 2).map((p) => p[0]).join('').toUpperCase()
  const navegacion = !debeCambiarClave && (
    <Navegacion permisos={permisos} superadmin={superadmin} sinResponder={sinResponder ?? 0} pendientes={pendientes} revisionBot={revisionBot} promptVencido={promptVencido} />
  )
  const avatar = (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-marca-50 text-sm font-semibold text-marca-600">
      {iniciales}
    </div>
  )

  return (
    <ProveedorConfirmacion>
    <div className="min-h-screen md:flex">
      {!debeCambiarClave && <RefrescoEnVivo />}
      {!debeCambiarClave && <PaletaComandos permisos={permisos} superadmin={superadmin} />}

      {/* Menú lateral (blanco, estilo TailAdmin). En el celular se abre con ☰ o con "Menú" de la barra inferior */}
      <aside className={`hidden border-lateral-borde bg-lateral md:fixed md:inset-y-0 md:flex md:flex-col md:overflow-y-auto md:border-r md:py-6 ${menuCompacto ? 'md:w-[76px] md:px-3' : 'md:w-[270px] md:px-5'}`}>
        {/* Logo oficial UPeU */}
        {menuCompacto ? (
          <div className="mb-6 flex justify-center" title={`CRM Admisión · Juliaca · ${etiquetaRol(sesion)}`}><LogoUpeu tipo="isotipo" className="h-9" /></div>
        ) : (
          <div className="mb-8 px-2">
            <LogoUpeu className="h-11" />
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-marca-50 px-2.5 py-0.5 font-semibold text-marca-700">CRM Admisión</span>
              <span className="text-lateral-suave">Juliaca · {etiquetaRol(sesion)}</span>
            </div>
          </div>
        )}
        <AlternarMenu compacto={menuCompacto} />
        {!debeCambiarClave && (
          <Navegacion permisos={permisos} superadmin={superadmin} sinResponder={sinResponder ?? 0} pendientes={pendientes} revisionBot={revisionBot} promptVencido={promptVencido} compacto={menuCompacto} />
        )}
      </aside>

      <div className={`min-w-0 flex-1 overflow-x-clip ${menuCompacto ? 'md:ml-[76px]' : 'md:ml-[270px]'}`}>
        {/* Barra superior: buscador, avisos, tema y usuario */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-(--vidrio-borde) bg-(--vidrio-fondo) px-3 shadow-[0_8px_24px_-14px_rgba(44,71,105,0.25)] backdrop-blur-xl backdrop-saturate-150 md:top-3 md:mx-4 md:mt-3 md:h-16 md:gap-3 md:rounded-full md:border md:px-6">
          {/* Celular: ☰ con el menú completo, el tema y cerrar sesión */}
          <MenuMovil>
            <div className="mb-5 px-2 pr-10">
              <LogoUpeu className="h-9" />
              <div className="mt-4 flex items-center gap-3">
                {avatar}
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-sm font-medium text-lateral-titulo">{perfil.nombre}</p>
                  <p className="truncate text-xs text-lateral-suave">{etiquetaRol(sesion)} · {perfil.usuario}</p>
                </div>
              </div>
            </div>
            {navegacion}
            <div className="mt-6 flex items-center justify-between gap-3 border-t border-lateral-borde px-2 pt-4">
              <SelectorTema inicial={temaGuardado} />
              <form action={cerrarSesion}>
                <button className="rounded-lg px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50">⏻ Cerrar sesión</button>
              </form>
            </div>
          </MenuMovil>
          <LogoUpeu tipo="isotipo" className="h-7 md:hidden" />
          <div className="min-w-0 flex-1">{!debeCambiarClave && <BotonBuscar />}</div>
          {!debeCambiarClave && <AvisosEscritorio />}
          <div className="hidden md:block"><SelectorTema inicial={temaGuardado} /></div>
          <div className="ml-1 hidden items-center gap-3 border-l border-(--vidrio-linea) pl-3 md:flex">
            {avatar}
            <div className="hidden min-w-0 leading-tight lg:block">
              <p className="truncate text-sm font-medium text-lateral-titulo">{perfil.nombre}</p>
              <p className="truncate text-xs text-slate-500">{perfil.usuario}</p>
            </div>
            <form action={cerrarSesion}>
              <button title="Cerrar sesión" aria-label="Cerrar sesión" className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-rose-600">
                ⏻
              </button>
            </form>
          </div>
        </header>

        {whatsappCaido !== null && (
          <div role="alert" className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800 md:px-8">
            ⚠️ <b>WhatsApp de Genesys desconectado</b>{whatsappCaido ? ` desde el ${fechaHora(whatsappCaido)}` : ''}: no entran ni salen mensajes.
            Revisa la conexión en BuilderBot. Los avisos pendientes se reenvían solos al reconectarse.
          </div>
        )}
        <main className="p-4 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:p-8">
          {debeCambiarClave ? (
            <div className="mx-auto max-w-md">
              <div className="tarjeta p-6">
                <h1 className="text-xl font-semibold">Crea tu contraseña</h1>
                <p className="mt-1 mb-6 text-sm text-slate-500">
                  Por seguridad, antes de continuar debes reemplazar la contraseña temporal que te dio el administrador.
                </p>
                <FormularioClave />
              </div>
            </div>
          ) : (
            children
          )}
        </main>
        {!debeCambiarClave && <BarraInferior permisos={permisos} sinResponder={sinResponder ?? 0} pendientes={pendientes} />}
      </div>
    </div>
    </ProveedorConfirmacion>
  )
}
