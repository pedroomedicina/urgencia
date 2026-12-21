import assert from 'node:assert/strict';
import type { iniciarConBaseNueva } from './apoyo.ts';

type Servicio = Awaited<ReturnType<typeof iniciarConBaseNueva>>;

/** Envía los eventos `[hora, tipo, dato]` de una persona. El dato es la categoría o el box. */
export async function enviar(servicio: Servicio, id: string, ...eventos: [string, string, (number | string)?][]) {
  for (const [fecha_hora, tipo, dato] of eventos) {
    const extra = tipo === 'triage' ? { categoria: dato } : tipo === 'inicio_atencion' ? { box: dato } : {};
    const evento = { event_id: `${id}-${tipo}`, paciente_id: id, tipo, fecha_hora, ...extra };
    assert.equal((await servicio.enviar('/eventos', evento)).estado, 201);
  }
}

export const pedirBox = (servicio: Servicio) => servicio.enviar('/asignaciones', '');

export async function cola({ obtener }: Servicio): Promise<any[]> {
  return (await obtener('/cola')).cuerpo.personas;
}

/** Repite la revisión periódica hasta que nadie quede pendiente. */
export async function revisarHastaResolver(servicio: Servicio, hora: string): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    if (!(await cola(servicio)).some((p) => p.situacion_box === 'pendiente')) return;
    await servicio.urgencia.revisar(hora);
  }
  assert.fail('quedaron pendientes después de 30 revisiones');
}
