export type Categoria = 1 | 2 | 3 | 4 | 5;

type Comun = {
  event_id: string;
  paciente_id: string;
  /** Hora local sin zona, con precisión de minutos: `2026-12-16T11:05`. */
  fecha_hora: string;
};

export type Evento = Comun &
  (
    | { tipo: 'llegada' }
    | { tipo: 'triage'; categoria: Categoria }
    | { tipo: 'inicio_atencion'; box: string }
    | { tipo: 'alta' }
    | { tipo: 'hospitalizacion' }
  );

/** Orden del proceso: decide entre eventos de una persona en el mismo minuto. */
const PASO: Record<Evento['tipo'], number> = {
  llegada: 0,
  triage: 1,
  inicio_atencion: 2,
  alta: 3,
  hospitalizacion: 3,
};

/** Orden por texto, igual en cualquier equipo. */
export function compararTexto(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Orden en que ocurrieron los hechos (D1). No depende del orden de recepción. */
export function compararEventos(a: Evento, b: Evento): number {
  return (
    compararTexto(a.fecha_hora, b.fecha_hora) ||
    PASO[a.tipo] - PASO[b.tipo] ||
    compararTexto(a.event_id, b.event_id)
  );
}
