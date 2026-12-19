import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { crearServidor } from '../src/servidor.ts';

async function levantar(t: TestContext, comprobarBase: () => Promise<void>): Promise<string> {
  const servidor = crearServidor({ comprobarBase }).listen(0, '127.0.0.1');
  t.after(() => servidor.close());
  await once(servidor, 'listening');
  return `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
}

test('/salud responde 200 si la base responde', async (t) => {
  const url = await levantar(t, async () => {});
  const respuesta = await fetch(`${url}/salud`);
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), { servicio: 'ok', base: 'ok' });
});

test('/salud responde 503 si la base no responde', async (t) => {
  t.mock.method(console, 'error', () => {});
  const url = await levantar(t, async () => {
    throw new Error('sin conexión');
  });
  const respuesta = await fetch(`${url}/salud`);
  assert.equal(respuesta.status, 503);
  assert.deepEqual(await respuesta.json(), { servicio: 'ok', base: 'no_responde' });
});

test('una ruta desconocida responde 404', async (t) => {
  const url = await levantar(t, async () => {});
  assert.equal((await fetch(`${url}/otra`)).status, 404);
});
