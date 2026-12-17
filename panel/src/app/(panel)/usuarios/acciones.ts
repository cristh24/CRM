'use server'

// Administración de asesores y cuentas del panel (solo admin).
// Las cuentas se crean con funciones de la base de datos (security definer que
// verifican es_admin), así el panel nunca necesita la service_role key.
import { revalidatePath } from 'next/cache'
import { mensajeError } from '@/lib/formato'
import { exigirPermiso, exigirSuperadmin } from '@/lib/sesion'
import { PERMISOS_ADMIN, PERMISOS_ASESOR, TIPOS_USUARIO, type TipoUsuario } from '@crm/db'
import { crearClienteServidor } from '@/lib/supabase/server'

export interface Resultado {
  error?: string
  ok?: string
}

function normalizarTelefono(valor: string): string | null {
  const digitos = valor.replace(/\D/g, '')
  if (!digitos) return null
  return /^9\d{8}$/.test(digitos) ? `51${digitos}` : digitos
}

function listaCarreras(valor: string): string[] {
  return valor.split(',').map((c) => c.trim()).filter(Boolean)
}

/** Nuevo asesor (y opcionalmente su cuenta del panel). */
export async function crearAsesor(_previo: Resultado, formData: FormData): Promise<Resultado> {
  const { superadmin: soySuperadmin } = await exigirPermiso('usuarios')
  const texto = (campo: string) => String(formData.get(campo) ?? '').trim()
  const nombre = texto('nombre')
  // Tipo: asesor, administrador o (solo si lo crea un super admin) super admin
  const elegido = texto('rol')
  if (elegido === 'superadmin' && !soySuperadmin) return { error: 'Solo un super admin puede crear otro super admin.' }
  const rol = elegido === 'admin' || elegido === 'superadmin' ? 'admin' : 'asesor'
  const telefono = normalizarTelefono(texto('telefono'))
  const usuario = texto('usuario').toLowerCase()
  const clave = texto('clave')

  if (!nombre) return { error: 'El nombre es obligatorio.' }
  if (rol === 'asesor' && !telefono) return { error: 'El asesor necesita un celular para recibir los avisos de leads.' }
  if (usuario && clave.length < 6) return { error: 'La contraseña debe tener al menos 6 caracteres.' }

  const supabase = await crearClienteServidor()
  const { data: asesor, error } = await supabase.from('asesores')
    // Los administradores empiezan sin recibir leads; se activan con "Recibe leads"
    .insert({
      nombre, telefono, rol, activo: rol === 'asesor', carreras: listaCarreras(texto('carreras')),
      // El super admin deja los permisos del tipo elegido (los demás usan los de asesor por defecto)
      ...(soySuperadmin ? { superadmin: elegido === 'superadmin', permisos: [...(rol === 'admin' ? PERMISOS_ADMIN : PERMISOS_ASESOR)] } : {}),
    })
    .select('id').single()
  if (error) return { error: mensajeError(error) }

  if (usuario) {
    const { error: errorCuenta } = await supabase.rpc('crear_usuario_panel', {
      p_asesor_id: asesor.id, p_usuario: usuario, p_clave: clave, p_debe_cambiar: formData.get('debe_cambiar') === 'on',
    })
    if (errorCuenta) {
      revalidatePath('/usuarios')
      return { error: `Asesor creado, pero no su cuenta: ${mensajeError(errorCuenta)}` }
    }
  }
  revalidatePath('/usuarios')
  return { ok: usuario ? `${nombre} creado con el usuario ${usuario}.` : `${nombre} creado.` }
}

/** Cuenta del panel para un asesor que aún no la tiene. */
export async function crearCuenta(asesorId: string, _previo: Resultado, formData: FormData): Promise<Resultado> {
  await exigirPermiso('usuarios')
  const usuario = String(formData.get('usuario') ?? '').trim().toLowerCase()
  const clave = String(formData.get('clave') ?? '')

  const supabase = await crearClienteServidor()
  const { error } = await supabase.rpc('crear_usuario_panel', {
    p_asesor_id: asesorId, p_usuario: usuario, p_clave: clave, p_debe_cambiar: formData.get('debe_cambiar') === 'on',
  })
  if (error) return { error: mensajeError(error) }
  revalidatePath('/usuarios')
  return { ok: `Usuario ${usuario} creado.` }
}

export async function restablecerClave(asesorId: string, _previo: Resultado, formData: FormData): Promise<Resultado> {
  await exigirPermiso('usuarios')
  const clave = String(formData.get('clave') ?? '')

  const supabase = await crearClienteServidor()
  const { error } = await supabase.rpc('restablecer_clave_usuario', {
    p_asesor_id: asesorId, p_clave: clave, p_debe_cambiar: formData.get('debe_cambiar') === 'on',
  })
  if (error) return { error: mensajeError(error) }
  return { ok: 'Contraseña restablecida.' }
}

/** Nombre, celular y carreras exclusivas (vacío = asesor general de la rotación). */
export async function actualizarAsesor(asesorId: string, _previo: Resultado, formData: FormData): Promise<Resultado> {
  await exigirPermiso('usuarios')
  const nombre = String(formData.get('nombre') ?? '').trim()
  const telefono = normalizarTelefono(String(formData.get('telefono') ?? ''))
  if (!nombre) return { error: 'El nombre es obligatorio.' }
  if (telefono && !/^\d{9,15}$/.test(telefono)) return { error: 'Revisa el celular (9 dígitos, o con código de país).' }

  const supabase = await crearClienteServidor()
  const { error } = await supabase.from('asesores').update({
    nombre,
    telefono,
    carreras: listaCarreras(String(formData.get('carreras') ?? '')),
  }).eq('id', asesorId)
  if (error?.code === '23505') {
    // Decir quién lo tiene, para que se pueda corregir
    const { data: otro } = await supabase.from('asesores').select('nombre')
      .eq('telefono', telefono ?? '').is('eliminado_at', null).neq('id', asesorId).maybeSingle()
    return { error: otro ? `Ese celular ya lo tiene ${otro.nombre}. Cámbialo primero en su ficha.` : 'Ese celular ya lo tiene otro usuario.' }
  }
  if (error) return { error: mensajeError(error) }
  revalidatePath('/usuarios')
  return { ok: 'Datos guardados.' }
}

/** Papelera: el usuario deja de entrar al panel y de recibir leads (se puede restaurar). */
export async function eliminarAsesor(asesorId: string): Promise<Resultado> {
  await exigirPermiso('usuarios')
  const supabase = await crearClienteServidor()
  const { error } = await supabase.rpc('eliminar_asesor', { p_id: asesorId })
  if (error) return { error: mensajeError(error) }
  revalidatePath('/usuarios')
  revalidatePath('/papelera')
  return { ok: 'Enviado a la papelera.' }
}

/**
 * "Recibe leads" (columna activo), para cualquier rol: entra al reparto por turnos, puede ser
 * responsable de una actividad y le llegan los avisos por WhatsApp. Sin él sigue viendo sus leads.
 */
export async function cambiarActivo(asesorId: string, activo: boolean): Promise<Resultado> {
  await exigirPermiso('usuarios')
  const supabase = await crearClienteServidor()
  if (activo) {
    const { data } = await supabase.from('asesores').select('telefono').eq('id', asesorId).single()
    if (!data?.telefono) return { error: 'Primero agrégale un celular (Editar): ahí le llegan los avisos de sus leads.' }
  }
  const { data: actual } = await supabase.from('asesores').select('ausencia_activa').eq('id', asesorId).single()
  if (actual?.ausencia_activa) return { error: 'Está ausente: termina su ausencia primero.' }
  const { error } = await supabase.from('asesores').update({ activo }).eq('id', asesorId)
  if (error) return { error: mensajeError(error) }
  revalidatePath('/usuarios')
  return { ok: activo ? 'Ahora recibe leads y avisos.' : 'Ya no recibe leads nuevos (sigue viendo los suyos).' }
}

/**
 * Cambia el tipo de usuario (solo el super admin): asesor, administrador o super admin.
 * Aplica los permisos de ese tipo (después se ajustan en Módulos y permisos). Nadie cambia su propio tipo
 * y la base exige que quede al menos un super admin.
 */
export async function cambiarTipo(asesorId: string, tipo: string): Promise<Resultado> {
  const { perfil } = await exigirSuperadmin()
  if (!TIPOS_USUARIO.some((x) => x.clave === tipo)) return { error: 'Elige un tipo de usuario.' }
  if (asesorId === perfil.id) return { error: 'No puedes cambiar tu propio tipo de usuario.' }
  const nuevo = tipo as TipoUsuario
  const supabase = await crearClienteServidor()
  const { error } = await supabase.from('asesores').update({
    rol: nuevo === 'asesor' ? 'asesor' : 'admin',
    superadmin: nuevo === 'superadmin',
    permisos: [...(nuevo === 'asesor' ? PERMISOS_ASESOR : PERMISOS_ADMIN)],
  }).eq('id', asesorId)
  if (error) return { error: mensajeError(error) }
  revalidatePath('/usuarios')
  revalidatePath('/permisos')
  return { ok: `Ahora es ${TIPOS_USUARIO.find((x) => x.clave === nuevo)!.nombre.toLowerCase()}. Sus permisos se ajustan en Módulos y permisos.` }
}
