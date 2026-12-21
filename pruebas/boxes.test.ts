import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularBoxes, SIN_SOLICITAR, type SituacionBox } from '../src/reglas/boxes.ts';
import { calcularCola } from '../src/reglas/cola.ts';
import { procesar } from '../src/reglas/estados.ts';
import type { Evento } from '../src/reglas/eventos.ts';
import { eventosDelDia, hasta } from './apoyo.ts';

const DIA = '2026-12-16';

function visita(id: string, inicio?: string, box = 'BOX-1', alta?: string): Evento[] {
  const evento = (n: number, hora: string) => ({
    event_id: `${id}-${n}`,
    paciente_id: id,
    fecha_hora: `${DIA}T${hora}`,
  });
  return [
    { ...evento(1, '07:00'), tipo: 'llegada' },
    { ...evento(2, '07:10'), tipo: 'triage', categoria: 3 },
    ...(inicio ? [{ ...evento(3, inicio), tipo: 'inicio_atencion', box } as const] : []),
    ...(alta ? [{ ...evento(4, alta), tipo: 'alta' } as const] : []),
  ];
}

function boxes(eventos: Evento[], asignados: Record<string, string> = {}) {
  const situaciones = new Map<string, SituacionBox>();
  for (const [id, box] of Object.entries(asignados)) {
    situaciones.set(id, { situacion_box: 'asignado', box, motivo_pendiente: null });
  }
  const { ocupados, advertencias } = calcularBoxes(procesar(eventos).personas, situaciones);
  return {
    ocupados: [...ocupados.values()].map((o) => `${o.box} ${o.paciente_id} ${o.por}`),
    advertencias: advertencias.map((a) => `${a.hora.slice(11)} ${a.paciente_id} ${a.tipo}: ${a.detalle}`),
  };
}

test('D10: ocupan un box quien está en atención y quien lo tiene asignado', () => {
  const eventos = [...visita('A', '08:00'), ...visita('B'), ...visita('C', '08:00', 'BOX-3', '09:00')];
  assert.deepEqual(boxes(eventos, { B: 'BOX-2' }), {
    ocupados: ['BOX-2 B asignacion', 'BOX-1 A atencion'],
    advertencias: [],
  });
});

test('D12: si dos personas coinciden en un box, vale el inicio más reciente', () => {
  const coinciden = [...visita('A', '08:00', 'BOX-1', '10:00'), ...visita('B', '09:00')];
  assert.deepEqual(boxes(coinciden), {
    ocupados: ['BOX-1 B atencion'],
    advertencias: ['09:00 B box_ocupado: BOX-1 estaba ocupado por A'],
  });
  // B egresa y falta el egreso de A: el box queda libre y C no recibe advertencia.
  const sinEgreso = [...visita('A', '08:00'), ...visita('B', '09:00', 'BOX-1', '10:00')];
  assert.deepEqual(boxes([...sinEgreso, ...visita('C', '11:00', 'BOX-1', '11:30')]), {
    ocupados: [],
    advertencias: ['09:00 B box_ocupado: BOX-1 estaba ocupado por A'],
  });
});

test('D12: entrar en el minuto en que sale la persona anterior no es un choque', () => {
  const eventos = [...visita('A', '08:00', 'BOX-1', '09:00'), ...visita('B', '09:00')];
  assert.deepEqual(boxes(eventos).advertencias, []);
});

test('D12: iniciar en un box distinto al asignado libera el asignado', () => {
  assert.deepEqual(boxes(visita('A', '08:00', 'BOX-1'), { A: 'BOX-2' }), {
    ocupados: ['BOX-1 A atencion'],
    advertencias: ['08:00 A box_distinto: tenía asignado BOX-2'],
  });
});

test('D12: una advertencia desaparece si llega el alta que faltaba', () => {
  const eventos = [...visita('A', '08:00'), ...visita('B', '09:00')];
  assert.equal(boxes(eventos).advertencias.length, 1);
  assert.equal(boxes([...eventos, ...visita('A', '08:00', 'BOX-1', '08:50')]).advertencias.length, 0);
});

test('D12: los datos traen 33 choques de box, 14 de ellos hasta las 12:00', () => {
  assert.equal(boxes(eventosDelDia).advertencias.length, 33);
  assert.equal(boxes(hasta(`${DIA}T12:00`)).advertencias.length, 14);
});

test('D6: la cola informa la situación de box sin cambiar el orden', () => {
  const { personas } = procesar([...visita('A'), ...visita('B')]);
  const pendiente: SituacionBox = {
    situacion_box: 'pendiente',
    box: null,
    motivo_pendiente: 'sin_boxes',
  };
  const cola = calcularCola(personas.values(), `${DIA}T07:30`, new Map([['A', pendiente]]));
  assert.deepEqual(
    cola.map(({ paciente_id, situacion_box, motivo_pendiente }) => [paciente_id, situacion_box, motivo_pendiente]),
    [
      ['A', 'pendiente', 'sin_boxes'],
      ['B', SIN_SOLICITAR.situacion_box, null],
    ],
  );
});
