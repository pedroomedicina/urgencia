import { readFileSync } from 'node:fs';
import type { Evento } from '../src/reglas/eventos.ts';

function leer(archivo: string): string {
  return readFileSync(new URL(`../datos/${archivo}`, import.meta.url), 'utf8');
}

export function leerJson<T>(archivo: string): T {
  return JSON.parse(leer(archivo)) as T;
}

type EnCola = {
  paciente_id: string;
  categoria_efectiva: number;
  escalada: boolean;
  motivo?: string | null;
};

/** Resultados esperados que entrega el desafío. */
export const ejemplos = leerJson<{
  criterios_1_y_2: { corte: string; cola_esperada: EnCola[] };
  dia_completo: {
    corte: string;
    eventos_hasta_el_corte: number;
    duplicados_ignorados: number;
    rechazados: string[];
    cola_esperada: EnCola[];
    alertas_saturacion_a_lo_largo_del_dia: string[];
  };
}>('ejemplos_aceptacion.json');

/** Los 311 eventos del archivo, en su orden original. */
export const archivoDelDia = leer('eventos.jsonl');
export const eventosDelDia: Evento[] = archivoDelDia
  .trim()
  .split('\n')
  .map((linea) => JSON.parse(linea) as Evento);

export function hasta(corte: string): Evento[] {
  return eventosDelDia.filter((evento) => evento.fecha_hora <= corte);
}
