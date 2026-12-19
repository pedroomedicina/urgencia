import type { Categoria } from './eventos.ts';

/** R2: minutos máximos entre el triage y el inicio de atención. */
export const OBJETIVO: Record<Categoria, number> = { 1: 0, 2: 10, 3: 60, 4: 120, 5: 240 };

/** Minutos entre dos horas. La `Z` evita que influya la zona horaria del equipo. */
export function minutosEntre(desde: string, hasta: string): number {
  return (Date.parse(`${hasta}Z`) - Date.parse(`${desde}Z`)) / 60_000;
}
