// Datos del mensaje de confirmación de Genesys (respaldo cuando BuilderBot manda variables sin llenar)
import { datosDeConfirmacion } from '../_shared/dominio.ts'

function igual(real: unknown, esperado: unknown) {
  if (JSON.stringify(real) !== JSON.stringify(esperado)) throw new Error(`Se esperaba ${JSON.stringify(esperado)} y llegó ${JSON.stringify(real)}`)
}

Deno.test('datosDeConfirmacion', () => {
  igual(datosDeConfirmacion('Confirma si tus datos son correctos 👇  \nNombres: Rudy Rodríguez apo  \nDocumento: 74642960  \nCarrera: *Nutrición Humana*  \nResponde *SÍ* para registrarte.'),
    { nombre: 'Rudy Rodríguez apo', dni: '74642960', carrera: 'Nutrición Humana', modalidad: null })
  igual(datosDeConfirmacion('Confirma si tus datos son correctos 👇  \nNombres: Erick  \nDocumento: (pendiente)  \nCarrera: Ingeniería Civil  \nResponde *SÍ* para registrarte.'),
    { nombre: 'Erick', dni: null, carrera: 'Ingeniería Civil', modalidad: null })
  igual(datosDeConfirmacion('Hola').nombre, null)
})
