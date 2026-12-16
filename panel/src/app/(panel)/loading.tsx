// Se muestra apenas se hace clic en otra página, mientras el servidor arma la nueva
// (antes la pantalla quedaba congelada hasta que llegaban todos los datos).
export default function Cargando() {
  return (
    <div role="status" aria-label="Cargando" className="animate-pulse space-y-4">
      <div className="h-8 w-56 rounded-lg bg-slate-200/70 dark:bg-slate-700/50" />
      <div className="h-4 w-80 max-w-full rounded bg-slate-200/60 dark:bg-slate-700/40" />
      <div className="tarjeta space-y-3 p-5">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-700/30" />
        ))}
      </div>
      <span className="sr-only">Cargando…</span>
    </div>
  )
}
