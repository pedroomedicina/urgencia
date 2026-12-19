import assert from 'node:assert/strict';
import { test } from 'node:test';
import { procesar } from '../src/reglas/estados.ts';
import type { Evento } from '../src/reglas/eventos.ts';
import { ejemplos, eventosDelDia, hasta } from './apoyo.ts';

const DIA = '2026-12-16';
const persona = { paciente_id: 'PAC-1' };
const llegada: Evento = { ...persona, event_id: 'E1', tipo: 'llegada', fecha_hora: `${DIA}T08:00` };
const triage: Evento = { ...persona, event_id: 'E2', tipo: 'triage', fecha_hora: `${DIA}T08:10`, categoria: 3 };
const inicio: Evento = { ...persona, event_id: 'E3', tipo: 'inicio_atencion', fecha_hora: `${DIA}T08:40`, box: 'BOX-1' };
const alta: Evento = { ...persona, event_id: 'E4', tipo: 'alta', fecha_hora: `${DIA}T09:30` };
const hospitalizacion: Evento = { ...persona, event_id: 'E5', tipo: 'hospitalizacion', fecha_hora: `${DIA}T09:30` };
const todos = [llegada, triage, inicio, alta, hospitalizacion];

const estado = (eventos: Evento[]) => procesar(eventos).personas.get('PAC-1')?.estado;
const rechazados = (eventos: Evento[]) => procesar(eventos).rechazos.map((r) => r.event_id);

test('R1: una persona recorre los cuatro estados', () => {
  assert.equal(estado([llegada]), 'esperando_triage');
  assert.equal(estado([llegada, triage]), 'en_espera');
  assert.equal(estado([llegada, triage, inicio]), 'en_atencion');
  assert.equal(estado([llegada, triage, inicio, alta]), 'egresada');
  assert.equal(estado([llegada, triage, inicio, hospitalizacion]), 'egresada');
});

test('R1: un evento fuera de orden se rechaza y no cambia el estado', () => {
  const casos: { previos: Evento[]; validos: Evento['tipo'][] }[] = [
    { previos: [], validos: ['llegada'] },
    { previos: [llegada], validos: ['triage'] },
    { previos: [llegada, triage], validos: ['inicio_atencion'] },
    { previos: [llegada, triage, inicio], validos: ['alta', 'hospitalizacion'] },
    { previos: [llegada, triage, inicio, alta], validos: [] },
  ];
  for (const { previos, validos } of casos) {
    for (const evento of todos) {
      if (validos.includes(evento.tipo)) continue;
      const tardio: Evento = { ...evento, event_id: 'X', fecha_hora: `${DIA}T10:00` };
      assert.deepEqual(rechazados([...previos, tardio]), ['X']);
      assert.equal(estado([...previos, tardio]), estado(previos));
    }
  }
});

test('CA3: enviar dos veces el mismo evento da el mismo resultado que enviarlo una vez', () => {
  const una = procesar([llegada, triage]);
  const dos = procesar([llegada, triage, triage]);
  assert.deepEqual(dos.personas, una.personas);
  assert.deepEqual(dos.rechazos, una.rechazos);
  assert.deepEqual(dos.duplicados, ['E2']);
});

test('CA3: enviar dos veces el día completo no cambia estados ni rechazos', () => {
  const una = procesar(eventosDelDia);
  const dos = procesar([...eventosDelDia, ...eventosDelDia]);
  assert.deepEqual(dos.personas, una.personas);
  assert.deepEqual(dos.rechazos, una.rechazos);
});

test('CA4: un alta antes del triage se rechaza y queda informada con su motivo', () => {
  const { personas, rechazos } = procesar([llegada, alta]);
  assert.equal(personas.get('PAC-1')?.estado, 'esperando_triage');
  assert.deepEqual(rechazos, [
    {
      event_id: 'E4',
      paciente_id: 'PAC-1',
      motivo: 'alta fuera de orden: estado esperando_triage',
    },
  ]);
});

test('D1: un evento rechazado pasa a válido si después llegan los que faltaban', () => {
  assert.deepEqual(rechazados([llegada, alta]), ['E4']);
  assert.deepEqual(rechazados([llegada, alta, inicio, triage]), []);
  assert.equal(estado([llegada, alta, inicio, triage]), 'egresada');
});

test('D1: en el mismo minuto, los eventos de una persona siguen el orden del proceso', () => {
  // Códigos en orden inverso al proceso, para que no sean ellos los que ordenen.
  const mismoMinuto = [alta, inicio, triage, llegada].map((evento, i) => ({
    ...evento,
    event_id: `E${i}`,
    fecha_hora: `${DIA}T08:00`,
  }));
  assert.equal(estado(mismoMinuto), 'egresada');
});

test('a las 12:00 hay 161 eventos, 5 duplicados y los 4 rechazos esperados', () => {
  const esperado = ejemplos.dia_completo;
  const recibidos = hasta(esperado.corte);
  const { duplicados, rechazos } = procesar(recibidos);
  assert.equal(recibidos.length, esperado.eventos_hasta_el_corte);
  assert.equal(duplicados.length, esperado.duplicados_ignorados);
  assert.deepEqual(rechazos.map((r) => r.event_id), esperado.rechazados);
});

test('cada cambio de estado queda con su evento y su motivo', () => {
  const { transiciones } = procesar([llegada, triage, inicio, alta]);
  assert.deepEqual(
    transiciones.map(({ event_id, anterior, nuevo, motivo }) => [event_id, anterior, nuevo, motivo]),
    [
      ['E1', null, 'esperando_triage', 'llegada'],
      ['E2', 'esperando_triage', 'en_espera', 'triage en C3'],
      ['E3', 'en_espera', 'en_atencion', 'inicio de atención en BOX-1'],
      ['E4', 'en_atencion', 'egresada', 'alta'],
    ],
  );
});

test('el historial nunca contradice al estado ni a los rechazos', () => {
  const { personas, rechazos, transiciones } = procesar(eventosDelDia.toReversed());
  const ultimo = new Map(transiciones.map((t) => [t.paciente_id, t.nuevo]));
  assert.deepEqual(ultimo, new Map([...personas].map(([id, p]) => [id, p.estado])));
  const conCambio = new Set(transiciones.map((t) => t.event_id));
  assert.ok(rechazos.every((r) => !conCambio.has(r.event_id)));
  assert.deepEqual(transiciones, procesar(eventosDelDia).transiciones);
});
