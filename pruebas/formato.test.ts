import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esHora, FormatoInvalido, leerEvento } from '../src/reglas/formato.ts';
import { eventosDelDia } from './apoyo.ts';

const base = { event_id: 'EV-1', paciente_id: 'PAC-1', fecha_hora: '2026-12-16T08:00' };

test('R1: los 311 eventos del archivo tienen formato válido y no se alteran', () => {
  for (const evento of eventosDelDia) assert.deepEqual(leerEvento(evento), evento);
});

test('R1: un evento con datos inválidos falla e indica el campo', () => {
  const casos: [unknown, RegExp][] = [
    [null, /objeto JSON/],
    [[], /objeto JSON/],
    ['texto', /objeto JSON/],
    [{ ...base, tipo: 'otro' }, /^tipo/],
    [base, /^tipo/],
    [{ ...base, tipo: 'llegada', event_id: '' }, /^event_id/],
    [{ ...base, tipo: 'llegada', event_id: 7 }, /^event_id/],
    [{ ...base, tipo: 'llegada', paciente_id: 'PAC 1' }, /^paciente_id/],
    [{ ...base, tipo: 'llegada', fecha_hora: '16-12-2026 08:00' }, /^fecha_hora/],
    [{ ...base, tipo: 'triage' }, /^categoria/],
    [{ ...base, tipo: 'triage', categoria: 0 }, /^categoria/],
    [{ ...base, tipo: 'triage', categoria: 6 }, /^categoria/],
    [{ ...base, tipo: 'triage', categoria: 2.5 }, /^categoria/],
    [{ ...base, tipo: 'triage', categoria: '3' }, /^categoria/],
    [{ ...base, tipo: 'inicio_atencion' }, /^box/],
  ];
  for (const [dato, message] of casos) {
    assert.throws(() => leerEvento(dato), (error) => {
      assert.ok(error instanceof FormatoInvalido);
      assert.match(error.message, message);
      return true;
    });
  }
});

test('una hora debe existir y tener precisión de minutos', () => {
  assert.equal(esHora('2028-02-29T23:59'), true);
  for (const hora of ['2026-02-29T10:00', '2026-13-01T10:00', '2026-12-16T24:00', '2026-12-16T10:60', '2026-12-16T10:00:00', '2026-12-16T10:00Z', '2026-12-16', '']) {
    assert.equal(esHora(hora), false, hora);
  }
});
