import { calcularCola } from './cola.ts';
import { aplicar, ordenar, type Persona } from './estados.ts';
import type { Evento } from './eventos.ts';
import { minutosEntre } from './tiempo.ts';

/** R7: personas en C3 que producen la alerta y minutos mínimos entre dos alertas. */
const PERSONAS_EN_C3 = 5;
const MINUTOS_ENTRE_ALERTAS = 60;

export type AlertaSaturacion = { hora: string; personas_en_c3: number };

/**
 * Decide si corresponde una alerta a esa hora (R7, D4). Cuenta la categoría ya
 * escalada. Solo avanza: antes de la última alerta, la diferencia es negativa y
 * tampoco se emite.
 */
export function evaluarSaturacion(
  personas: Iterable<Persona>,
  hora: string,
  ultimaAlerta: string | null,
): AlertaSaturacion | null {
  if (ultimaAlerta && minutosEntre(ultimaAlerta, hora) < MINUTOS_ENTRE_ALERTAS) return null;
  const enC3 = calcularCola(personas, hora).filter((p) => p.categoria_efectiva === 3);
  return enC3.length >= PERSONAS_EN_C3 ? { hora, personas_en_c3: enC3.length } : null;
}

/**
 * Alertas de un conjunto completo de eventos. Evalúa a la hora de cada evento,
 * una vez aplicados todos los de ese minuto.
 */
export function alertasSaturacion(recibidos: readonly Evento[]): AlertaSaturacion[] {
  const { eventos } = ordenar(recibidos);
  const personas = new Map<string, Persona>();
  const alertas: AlertaSaturacion[] = [];
  for (const [i, evento] of eventos.entries()) {
    const siguiente = aplicar(personas.get(evento.paciente_id), evento);
    if (siguiente) personas.set(evento.paciente_id, siguiente);

    const hora = evento.fecha_hora;
    if (eventos[i + 1]?.fecha_hora === hora) continue;
    const alerta = evaluarSaturacion(personas.values(), hora, alertas.at(-1)?.hora ?? null);
    if (alerta) alertas.push(alerta);
  }
  return alertas;
}
