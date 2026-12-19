import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as respiro } from 'node:timers/promises';
import { repetir } from '../src/revision.ts';

test('D3: las revisiones se repiten y no se superponen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pendientes: (() => void)[] = [];
  const { detener } = repetir(() => new Promise((terminar) => pendientes.push(terminar)), 30_000);
  assert.equal(pendientes.length, 0);
  t.mock.timers.tick(30_000);
  assert.equal(pendientes.length, 1);
  t.mock.timers.tick(90_000);
  assert.equal(pendientes.length, 1, 'la primera no ha terminado');
  pendientes[0]?.();
  await respiro();
  t.mock.timers.tick(30_000);
  assert.equal(pendientes.length, 2);
  detener();
  pendientes[1]?.();
  await respiro();
  t.mock.timers.tick(90_000);
  assert.equal(pendientes.length, 2, 'ya se detuvo');
});

test('D3: una revisión que falla no detiene las siguientes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'error', () => {});
  let veces = 0;
  const { detener } = repetir(async () => {
    veces += 1;
    throw new Error('sin conexión');
  }, 1000);
  for (let i = 0; i < 3; i += 1) {
    t.mock.timers.tick(1000);
    await respiro();
  }
  assert.equal(veces, 3);
  detener();
});

test('D3: con intervalo 0 no se revisa', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let veces = 0;
  repetir(async () => {
    veces += 1;
  }, 0);
  t.mock.timers.tick(3_600_000);
  assert.equal(veces, 0);
});
