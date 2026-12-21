import type { Persona } from './estados.ts';
import { compararTexto } from './eventos.ts';

/** D9: por qué una persona quedó pendiente de box. */
export type MotivoPendiente = 'camas_no_responde' | 'sin_boxes' | 'box_ocupado';

/** Avance de la solicitud de box de una persona mientras está `en_espera`. */
export type SituacionBox = {
  situacion_box: 'sin_solicitar' | 'solicitando' | 'asignado' | 'pendiente';
  /** Solo si está asignado. */
  box: string | null;
  /** Solo si está pendiente. */
  motivo_pendiente: MotivoPendiente | null;
};

export const SIN_SOLICITAR: SituacionBox = {
  situacion_box: 'sin_solicitar',
  box: null,
  motivo_pendiente: null,
};

export type Ocupacion = {
  box: string;
  paciente_id: string;
  /** Lo informó un inicio de atención o lo asignó el servicio. */
  por: 'atencion' | 'asignacion';
};

export type Advertencia = {
  tipo: 'box_ocupado' | 'box_distinto';
  hora: string;
  paciente_id: string;
  box: string;
  detalle: string;
};

type Atendida = Extract<Persona, { inicio: string }>;

/**
 * Quién ocupa cada box (D10) y qué inicios de atención lo contradicen (D12).
 * Si dos personas coinciden en un box, vale el inicio más reciente: cuando esa
 * persona egresa, el box queda libre aunque falte el egreso de la anterior.
 */
export function calcularBoxes(
  personas: ReadonlyMap<string, Persona>,
  situaciones: ReadonlyMap<string, SituacionBox>,
): { ocupados: Map<string, Ocupacion>; advertencias: Advertencia[] } {
  const atendidas = [...personas.values()]
    .filter((p): p is Atendida => 'inicio' in p)
    .sort(
      (a, b) => compararTexto(a.inicio, b.inicio) || compararTexto(a.paciente_id, b.paciente_id),
    );
  const ultima = new Map<string, Atendida>();
  const advertencias: Advertencia[] = [];
  for (const persona of atendidas) {
    const { paciente_id, box, inicio: hora } = persona;
    const comun = { hora, paciente_id, box };
    const anterior = ultima.get(box);
    if (anterior && (anterior.estado === 'en_atencion' || anterior.egreso > hora)) {
      const detalle = `${box} estaba ocupado por ${anterior.paciente_id}`;
      advertencias.push({ ...comun, tipo: 'box_ocupado', detalle });
    }
    const asignado = situaciones.get(paciente_id)?.box;
    if (asignado && asignado !== box) {
      advertencias.push({ ...comun, tipo: 'box_distinto', detalle: `tenía asignado ${asignado}` });
    }
    ultima.set(box, persona);
  }

  const ocupados = new Map<string, Ocupacion>();
  for (const [paciente_id, { box }] of situaciones) {
    if (box && personas.get(paciente_id)?.estado === 'en_espera') {
      ocupados.set(box, { box, paciente_id, por: 'asignacion' });
    }
  }
  // Una persona ya en atención prevalece sobre una asignación.
  for (const [box, { estado, paciente_id }] of ultima) {
    if (estado === 'en_atencion') ocupados.set(box, { box, paciente_id, por: 'atencion' });
  }
  return { ocupados, advertencias };
}
