import { compararEventos, type Categoria, type Evento } from './eventos.ts';

type Triage = { hora: string; categoria: Categoria };

/** Lo que se sabe de una persona. El estado indica qué eventos válidos ya ocurrieron. */
export type Persona = { paciente_id: string; llegada: string } & (
  | { estado: 'esperando_triage' }
  | { estado: 'en_espera'; triage: Triage }
  | { estado: 'en_atencion'; triage: Triage; inicio: string; box: string }
  | {
      estado: 'egresada';
      triage: Triage;
      inicio: string;
      box: string;
      egreso: string;
      destino: 'alta' | 'hospitalizacion';
    }
);

export type Transicion = {
  event_id: string;
  paciente_id: string;
  hora: string;
  anterior: Persona['estado'] | null;
  nuevo: Persona['estado'];
  motivo: string;
};

export type Rechazo = { event_id: string; paciente_id: string; motivo: string };

export type Resultado = {
  personas: Map<string, Persona>;
  /** `event_id` de cada repetición ignorada. */
  duplicados: string[];
  rechazos: Rechazo[];
  /** Cambios de estado producidos por los eventos válidos, en el orden en que ocurrieron. */
  transiciones: Transicion[];
};

/** Aplica un evento a una persona. Devuelve `null` si está fuera de orden. */
export function aplicar(persona: Persona | undefined, evento: Evento): Persona | null {
  switch (evento.tipo) {
    case 'llegada':
      if (persona) return null;
      return {
        estado: 'esperando_triage',
        paciente_id: evento.paciente_id,
        llegada: evento.fecha_hora,
      };
    case 'triage':
      if (persona?.estado !== 'esperando_triage') return null;
      return {
        ...persona,
        estado: 'en_espera',
        triage: { hora: evento.fecha_hora, categoria: evento.categoria },
      };
    case 'inicio_atencion':
      if (persona?.estado !== 'en_espera') return null;
      return { ...persona, estado: 'en_atencion', inicio: evento.fecha_hora, box: evento.box };
    case 'alta':
    case 'hospitalizacion':
      if (persona?.estado !== 'en_atencion') return null;
      return { ...persona, estado: 'egresada', egreso: evento.fecha_hora, destino: evento.tipo };
  }
}

function motivoDe(evento: Evento): string {
  switch (evento.tipo) {
    case 'triage':
      return `triage en C${evento.categoria}`;
    case 'inicio_atencion':
      return `inicio de atención en ${evento.box}`;
    case 'hospitalizacion':
      return 'hospitalización';
    default:
      return evento.tipo;
  }
}

/** Separa las repeticiones y deja los eventos en el orden en que ocurrieron. */
export function ordenar(recibidos: readonly Evento[]): { eventos: Evento[]; duplicados: string[] } {
  const unicos = new Map<string, Evento>();
  const duplicados: string[] = [];
  for (const evento of recibidos) {
    if (unicos.has(evento.event_id)) duplicados.push(evento.event_id);
    else unicos.set(evento.event_id, evento);
  }
  return { eventos: [...unicos.values()].sort(compararEventos), duplicados };
}

/**
 * Calcula el estado de todas las personas desde cero (D1). Por eso un evento
 * rechazado pasa a ser válido si después se recibe el que faltaba.
 */
export function procesar(recibidos: readonly Evento[]): Resultado {
  const { eventos, duplicados } = ordenar(recibidos);
  const personas = new Map<string, Persona>();
  const rechazos: Rechazo[] = [];
  const transiciones: Transicion[] = [];
  for (const evento of eventos) {
    const { event_id, paciente_id, tipo } = evento;
    const actual = personas.get(paciente_id);
    const siguiente = aplicar(actual, evento);
    if (siguiente) {
      personas.set(paciente_id, siguiente);
      transiciones.push({
        event_id,
        paciente_id,
        hora: evento.fecha_hora,
        anterior: actual?.estado ?? null,
        nuevo: siguiente.estado,
        motivo: motivoDe(evento),
      });
    } else {
      const motivo = `${tipo} fuera de orden: estado ${actual?.estado ?? 'sin_llegada'}`;
      rechazos.push({ event_id, paciente_id, motivo });
    }
  }
  return { personas, duplicados, rechazos, transiciones };
}
