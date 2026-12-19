import assert from 'node:assert/strict';
import { test } from 'node:test';
import { procesar } from '../src/reglas/estados.ts';
import type { Categoria, Evento } from '../src/reglas/eventos.ts';
import { alertasSaturacion, evaluarSaturacion } from '../src/reglas/saturacion.ts';
import { ejemplos, eventosDelDia } from './apoyo.ts';

const DIA = '2026-12-16';
const horas = (eventos: Evento[]) => alertasSaturacion(eventos).map((a) => a.hora);

/** Llegada y triage de una persona en el mismo minuto. */
function ingreso(id: string, hora: string, categoria: Categoria): Evento[] {
  const comun = { paciente_id: id, fecha_hora: `${DIA}T${hora}` };
  return [
    { ...comun, event_id: `${id}-L`, tipo: 'llegada' },
    { ...comun, event_id: `${id}-T`, tipo: 'triage', categoria },
  ];
}

const ingresos = (cantidad: number, hora: string, categoria: Categoria) =>
  Array.from({ length: cantidad }, (_, i) => ingreso(`C${categoria}-${i}`, hora, categoria)).flat();

test('D4: en el día completo coinciden las 11 alertas esperadas', () => {
  const esperadas = ejemplos.dia_completo.alertas_saturacion_a_lo_largo_del_dia;
  assert.equal(esperadas.length, 11);
  assert.deepEqual(horas(eventosDelDia), esperadas);
});

test('R7: alerta con 5 personas en C3, no con 4', () => {
  assert.deepEqual(alertasSaturacion(ingresos(4, '08:00', 3)), []);
  assert.deepEqual(alertasSaturacion(ingresos(5, '08:00', 3)), [
    { hora: `${DIA}T08:00`, personas_en_c3: 5 },
  ]);
});

test('R7: se repite desde los 60 minutos, no antes', () => {
  const base = ingresos(5, '08:00', 3);
  assert.equal(horas([...base, ...ingreso('X', '08:59', 5)]).length, 1);
  assert.deepEqual(horas([...base, ...ingreso('X', '09:00', 5)]), [`${DIA}T08:00`, `${DIA}T09:00`]);
});

test('D4: quien sube de C4 a C3 suma y quien sube de C3 a C2 deja de contar', () => {
  // A las 12:01 las 5 personas de C4 llevan 241 minutos: ya son C3.
  assert.deepEqual(horas([...ingresos(5, '08:00', 4), ...ingreso('X', '12:01', 5)]), [`${DIA}T12:01`]);
  // A las 10:01 las 5 personas de C3 llevan 121 minutos: ya son C2.
  assert.deepEqual(horas([...ingresos(5, '08:00', 3), ...ingreso('X', '10:01', 5)]), [`${DIA}T08:00`]);
});

test('D4: no hay alerta hasta que llega un evento', () => {
  const base = ingresos(5, '08:00', 4);
  assert.deepEqual(horas(base), []);
  assert.deepEqual(horas([...base, ...ingreso('X', '13:00', 5)]), [`${DIA}T13:00`]);
});

test('D4: se evalúa una vez aplicados todos los eventos del mismo minuto', () => {
  const eventos = ingresos(4, '08:00', 3);
  // A las 09:00 entra una quinta persona a C3 y otra pasa a atención: quedan 4.
  eventos.push(...ingreso('X', '09:00', 3), {
    event_id: 'I',
    paciente_id: 'C3-0',
    tipo: 'inicio_atencion',
    fecha_hora: `${DIA}T09:00`,
    box: 'BOX-1',
  });
  assert.deepEqual(horas(eventos), []);
});

test('D1 y D4: el orden de recepción no cambia las alertas', () => {
  assert.deepEqual(alertasSaturacion(eventosDelDia.toReversed()), alertasSaturacion(eventosDelDia));
});

test('D4: antes de la última alerta no se emite otra', () => {
  const personas = [...procesar(ingresos(5, '08:00', 3)).personas.values()];
  const evaluar = (hora: string, ultima: string | null) =>
    evaluarSaturacion(personas, `${DIA}T${hora}`, ultima && `${DIA}T${ultima}`)?.hora;
  assert.equal(evaluar('08:18', null), `${DIA}T08:18`);
  assert.equal(evaluar('08:18', '11:08'), undefined);
  assert.equal(evaluar('08:59', '08:00'), undefined);
  assert.equal(evaluar('09:00', '08:00'), `${DIA}T09:00`);
});
