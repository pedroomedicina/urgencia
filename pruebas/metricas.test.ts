import assert from 'node:assert/strict';
import { test } from 'node:test';
import { procesar } from '../src/reglas/estados.ts';
import type { Evento } from '../src/reglas/eventos.ts';
import { medirTiempos } from '../src/reglas/metricas.ts';
import { eventosDelDia, hasta } from './apoyo.ts';

const DIA = '2026-12-16';

function medir(eventos: Evento[], corte: string) {
  return medirTiempos(procesar(eventos).personas.values(), corte);
}

test('4.4: justo en el objetivo no se excede; un minuto después, sí', () => {
  const eventos: Evento[] = [
    { event_id: '1', paciente_id: 'A', tipo: 'llegada', fecha_hora: `${DIA}T08:00` },
    { event_id: '2', paciente_id: 'A', tipo: 'triage', fecha_hora: `${DIA}T08:00`, categoria: 3 },
    { event_id: '3', paciente_id: 'B', tipo: 'llegada', fecha_hora: `${DIA}T08:00` },
  ];
  const cero = { atendidas: 0, atendidas_excedidas: 0, en_espera: 0, en_espera_excedidas: 0, exceso_maximo_min: 0 };
  // B llegó y no tiene triage: no cuenta.
  assert.deepEqual(medir(eventos, `${DIA}T09:00`), {
    C1: cero,
    C2: cero,
    C3: { ...cero, en_espera: 1 },
    C4: cero,
    C5: cero,
  });
  assert.deepEqual(medir(eventos, `${DIA}T09:01`).C3, {
    ...cero,
    en_espera: 1,
    en_espera_excedidas: 1,
    exceso_maximo_min: 1,
  });
  // Ya atendida, el tiempo se mide hasta el inicio de atención y no sigue creciendo.
  const inicio: Evento = { event_id: '4', paciente_id: 'A', tipo: 'inicio_atencion', fecha_hora: `${DIA}T09:05`, box: 'BOX-1' };
  assert.deepEqual(medir([...eventos, inicio], `${DIA}T18:00`).C3, {
    ...cero,
    atendidas: 1,
    atendidas_excedidas: 1,
    exceso_maximo_min: 5,
  });
});

test('4.4: tiempos por categoría a las 12:00 con los datos del desafío', () => {
  const corte = `${DIA}T12:00`;
  const filas = Object.entries(medir(hasta(corte), corte)).map(([c, t]) => [c, ...Object.values(t)]);
  assert.deepEqual(filas, [
    ['C1', 0, 0, 0, 0, 0],
    ['C2', 7, 4, 3, 3, 181],
    ['C3', 10, 7, 7, 4, 276],
    ['C4', 9, 3, 10, 5, 204],
    ['C5', 3, 1, 5, 2, 90],
  ]);
});

test('4.4: en el día completo suma las mismas 31 personas atendidas fuera de plazo que las alertas', () => {
  const tiempos = Object.values(medir(eventosDelDia, `${DIA}T18:14`));
  assert.equal(tiempos.reduce((suma, t) => suma + t.atendidas_excedidas, 0), 31);
});
