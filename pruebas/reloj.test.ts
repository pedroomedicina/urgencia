import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esHora } from '../src/reglas/formato.ts';
import { horaDeChile } from '../src/reloj.ts';

test('D2: la hora actual es la de Chile, en horario de verano e invierno', () => {
  assert.equal(horaDeChile(new Date('2026-12-16T14:05:59Z')), '2026-12-16T11:05');
  assert.equal(horaDeChile(new Date('2026-07-16T14:05:59Z')), '2026-07-16T10:05');
  assert.equal(horaDeChile(new Date('2026-12-16T03:00:00Z')), '2026-12-16T00:00');
  assert.ok(esHora(horaDeChile()));
});
