import { SIN_SOLICITAR, type SituacionBox } from './boxes.ts';
import type { Persona } from './estados.ts';
import { compararTexto, type Categoria } from './eventos.ts';
import { minutosEntre, OBJETIVO } from './tiempo.ts';

export type EnCola = {
  paciente_id: string;
  llegada: string;
  hora_triage: string;
  espera_min: number;
  categoria_original: Categoria;
  categoria_efectiva: Categoria;
  escalada: boolean;
  motivo: string | null;
  /** Objetivo de la categoría original: es el plazo que se incumplió. */
  objetivo_min: number;
  /** Minutos sobre el objetivo; 0 si sigue dentro del plazo. */
  exceso_min: number;
} & SituacionBox;

/**
 * R4: quien en C3, C4 o C5 espera más del doble de su objetivo sube una categoría.
 * Sube una sola vez porque siempre se parte de la categoría original.
 */
export function escalar(
  original: Categoria,
  espera: number,
): { categoria: Categoria; motivo: string | null } {
  const objetivo = OBJETIVO[original];
  if (original < 3 || espera <= 2 * objetivo) return { categoria: original, motivo: null };
  const categoria = (original - 1) as Categoria;
  const motivo = `escalada de C${original} a C${categoria}: espera ${espera} min > 2 x ${objetivo} min`;
  return { categoria, motivo };
}

/** R3: menor categoría primero y, a igual categoría, mayor espera primero. */
function compararEnCola(a: EnCola, b: EnCola): number {
  return (
    a.categoria_efectiva - b.categoria_efectiva ||
    b.espera_min - a.espera_min ||
    // Empate: quien llegó antes. El código solo asegura un orden siempre igual.
    compararTexto(a.llegada, b.llegada) ||
    compararTexto(a.paciente_id, b.paciente_id)
  );
}

/**
 * Cola a la hora de corte (D2). `personas` debe venir de los eventos ocurridos
 * hasta esa hora. La situación de box se informa y no influye en el orden (D6).
 */
export function calcularCola(
  personas: Iterable<Persona>,
  corte: string,
  situaciones?: ReadonlyMap<string, SituacionBox>,
): EnCola[] {
  const cola: EnCola[] = [];
  for (const persona of personas) {
    if (persona.estado !== 'en_espera') continue;
    const { hora, categoria: original } = persona.triage;
    const espera = minutosEntre(hora, corte);
    const { categoria, motivo } = escalar(original, espera);
    cola.push({
      paciente_id: persona.paciente_id,
      llegada: persona.llegada,
      hora_triage: hora,
      espera_min: espera,
      categoria_original: original,
      categoria_efectiva: categoria,
      escalada: motivo !== null,
      motivo,
      objetivo_min: OBJETIVO[original],
      exceso_min: Math.max(0, espera - OBJETIVO[original]),
      ...(situaciones?.get(persona.paciente_id) ?? SIN_SOLICITAR),
    });
  }
  return cola.sort(compararEnCola);
}
