import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { conectarCamas } from '../src/camas.ts';
import { BIEN, ESPERA_MS, FALLA_ANTES, FALLA_DESPUES, iniciarCamas, TARDE } from './apoyo_camas.ts';

test('CA5: falla dos veces y luego funciona; el box se asigna una sola vez', async (t) => {
  for (const falla of [FALLA_ANTES, FALLA_DESPUES]) {
    const { camas, control } = await iniciarCamas(t);
    control.programar(falla, falla, BIEN);
    assert.deepEqual(await camas.asignar('A'), { tipo: 'box', box: 'BOX-1' });
    assert.equal(control.solicitudes(), 3);
    assert.deepEqual(control.asignaciones().map((a) => a.box), ['BOX-1']);
  }
});

test('R5: si camas asigna después de la espera máxima, el reintento recibe el mismo box', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  control.programar(TARDE, { ...BIEN, latencia_ms: 200 });
  assert.deepEqual(await camas.asignar('A'), { tipo: 'box', box: 'BOX-1' });
  assert.equal(control.solicitudes(), 2);
  assert.equal(control.asignaciones().length, 1);
});

test('D7: la clave es la misma en solicitudes distintas, y no asigna otro box', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  control.programar(TARDE, TARDE, TARDE, BIEN);
  assert.deepEqual(await camas.asignar('A'), { tipo: 'no_responde' });
  assert.deepEqual(await camas.asignar('A'), { tipo: 'box', box: 'BOX-1' });
  assert.equal(control.asignaciones().length, 1);
});

test('R5: abandona tras 3 intentos de la espera máxima cada uno', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  control.caer();
  const inicio = performance.now();
  assert.deepEqual(await camas.asignar('A'), { tipo: 'no_responde' });
  const duracion = performance.now() - inicio;
  assert.ok(duracion >= 3 * ESPERA_MS - 30 && duracion < 5 * ESPERA_MS, `tardó ${duracion} ms`);
  assert.equal(control.solicitudes(), 3);
  assert.equal(await camas.reservas(), null);
});

test('S2: sin boxes es una respuesta válida y no se reintenta', async (t) => {
  const { camas, control } = await iniciarCamas(t, { boxes: [] });
  control.programar(BIEN);
  assert.deepEqual(await camas.asignar('A'), { tipo: 'sin_boxes' });
  assert.equal(control.solicitudes(), 1);
});

test('R5: camas apagado o una respuesta inesperada cuentan como falla', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const cuerpos = ['no es json', '{}', '{"paciente_id":"OTRA","box":"BOX-1"}', '{"paciente_id":"A","box":""}'];
  for (const cuerpo of cuerpos) {
    let veces = 0;
    const servidor = createServer((_, res) => {
      veces += 1;
      res.end(cuerpo);
    }).listen(0, '127.0.0.1');
    await once(servidor, 'listening');
    const camas = conectarCamas(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}`, ESPERA_MS);
    assert.deepEqual(await camas.asignar('A'), { tipo: 'no_responde' }, cuerpo);
    assert.equal(veces, 3);
    servidor.closeAllConnections();
    servidor.close();
    await once(servidor, 'close');
    // El mismo puerto, ya cerrado, rechaza la conexión.
    assert.deepEqual(await camas.asignar('A'), { tipo: 'no_responde' });
  }
});

test('D13: las reservas se leen de /estado, con los mismos reintentos', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  control.programar(BIEN, FALLA_ANTES, BIEN);
  await camas.asignar('A');
  const [reserva] = (await camas.reservas()) ?? [];
  assert.equal(reserva?.paciente_id, 'A');
  assert.equal(reserva?.box, 'BOX-1');
});
