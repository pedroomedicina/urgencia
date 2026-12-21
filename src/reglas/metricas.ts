import type { Persona } from './estados.ts';
import type { Categoria } from './eventos.ts';
import { minutosEntre, OBJETIVO } from './tiempo.ts';

export type Tiempos = {
  atendidas: number;
  atendidas_excedidas: number;
  en_espera: number;
  en_espera_excedidas: number;
  /** Minutos sobre el objetivo de quien más lo excedió; 0 si nadie lo hizo. */
  exceso_maximo_min: number;
};

export type TiemposPorCategoria = Record<`C${Categoria}`, Tiempos>;

const CATEGORIAS: readonly Categoria[] = [1, 2, 3, 4, 5];

/**
 * Cuántas personas excedieron su tiempo objetivo hasta la hora de corte, según su
 * categoría original. Quien aún no tiene triage no cuenta, porque su espera se mide
 * desde ahí (R2).
 */
export function medirTiempos(personas: Iterable<Persona>, corte: string): TiemposPorCategoria {
  const todas = [...personas];
  const medir = (categoria: Categoria): Tiempos => {
    const tiempos: Tiempos = {
      atendidas: 0,
      atendidas_excedidas: 0,
      en_espera: 0,
      en_espera_excedidas: 0,
      exceso_maximo_min: 0,
    };
    for (const persona of todas) {
      if (!('triage' in persona) || persona.triage.categoria !== categoria) continue;
      const atendida = 'inicio' in persona;
      const espera = minutosEntre(persona.triage.hora, atendida ? persona.inicio : corte);
      const exceso = espera - OBJETIVO[categoria];
      tiempos[atendida ? 'atendidas' : 'en_espera'] += 1;
      if (exceso > 0) tiempos[atendida ? 'atendidas_excedidas' : 'en_espera_excedidas'] += 1;
      tiempos.exceso_maximo_min = Math.max(tiempos.exceso_maximo_min, exceso);
    }
    return tiempos;
  };
  return Object.fromEntries(CATEGORIAS.map((c) => [`C${c}`, medir(c)])) as TiemposPorCategoria;
}
