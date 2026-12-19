import { calcularCola } from './cola.ts';
import { aplicar, ordenar, type Persona } from './estados.ts';
import type { Evento } from './eventos.ts';
import { minutosEntre } from './tiempo.ts';

/** R7: personas en C3 que producen la alerta y minutos mínimos entre dos alertas. */
const PERSONAS_EN_C3 = 5;
const MINUTOS_ENTRE_ALERTAS = 60;

export type AlertaSaturacion = { hora: string; personas_en_c3: number };

/**
 * Alertas de saturación (R7, D4). Cuenta la categoría ya escalada y evalúa a la
 * hora de cada evento, una vez aplicados todos los de ese minuto.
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
    const ultima = alertas.at(-1);
    if (ultima && minutosEntre(ultima.hora, hora) < MINUTOS_ENTRE_ALERTAS) continue;
    const enC3 = calcularCola(personas.values(), hora).filter((p) => p.categoria_efectiva === 3);
    if (enC3.length >= PERSONAS_EN_C3) alertas.push({ hora, personas_en_c3: enC3.length });
  }
  return alertas;
}
