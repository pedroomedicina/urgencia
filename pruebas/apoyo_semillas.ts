import { crearAzar } from '../simulador/camas.ts';
import { BIEN, FALLA_ANTES, FALLA_DESPUES, TARDE } from './apoyo_camas.ts';

export const SEMILLAS = Array.from({ length: 20 }, (_, i) => i + 1);

/**
 * Pruebas a la vez en cada archivo. Cada una usa su propia base y su servicio: con más,
 * la batería se acerca a las 100 conexiones que admite Postgres.
 */
export const EN_PARALELO = { concurrency: 5 };

/** Copia mezclada al azar. La misma semilla da siempre el mismo orden. */
export function mezclar<T>(lista: readonly T[], semilla: number): T[] {
  const azar = crearAzar(semilla);
  return lista
    .map((valor) => ({ valor, lugar: azar() }))
    .sort((a, b) => a.lugar - b.lugar)
    .map(({ valor }) => valor);
}

/**
 * Respuestas de camas con las probabilidades del contrato: la mitad llega después
 * de los 3 segundos y 1 de cada 5 falla. Solo hay respuestas inmediatas o claramente
 * tardías, para que el resultado no dependa de la velocidad del equipo.
 */
export function guionDeCamas(semilla: number, pasos = 200) {
  const azar = crearAzar(semilla);
  return Array.from({ length: pasos }, () => {
    const [tarda, falla, momento] = [azar() < 0.5, azar() < 0.2, azar() < 0.5];
    if (tarda) return TARDE;
    if (!falla) return BIEN;
    return momento ? FALLA_ANTES : FALLA_DESPUES;
  });
}
