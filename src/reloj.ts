const FORMATO = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santiago',
  dateStyle: 'short',
  timeStyle: 'short',
});

/** Hora de Chile con el formato de los eventos: `2026-12-16T11:05`. */
export function horaDeChile(instante: Date = new Date()): string {
  return FORMATO.format(instante).replace(' ', 'T');
}
