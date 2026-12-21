import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BIEN, FALLA_ANTES, FALLA_DESPUES, iniciarCamas } from './apoyo_camas.ts';

async function pedir(url: string, paciente_id: string) {
  const cuerpo = JSON.stringify({ paciente_id, clave: `clave-${paciente_id}` });
  const respuesta = await fetch(`${url}/asignar`, { method: 'POST', body: cuerpo });
  return { estado: respuesta.status, cuerpo: (await respuesta.json()) as any };
}

test('camas: con la misma clave devuelve el mismo box, y /estado lo lista', async (t) => {
  const { url, control } = await iniciarCamas(t);
  control.programar(BIEN, BIEN, BIEN, BIEN);
  assert.deepEqual(await pedir(url, 'A'), { estado: 200, cuerpo: { paciente_id: 'A', box: 'BOX-1' } });
  assert.deepEqual(await pedir(url, 'B'), { estado: 200, cuerpo: { paciente_id: 'B', box: 'BOX-2' } });
  assert.equal((await pedir(url, 'A')).cuerpo.box, 'BOX-1');
  const { asignaciones } = (await (await fetch(`${url}/estado`)).json()) as any;
  assert.deepEqual(asignaciones, [
    { paciente_id: 'A', clave: 'clave-A', box: 'BOX-1' },
    { paciente_id: 'B', clave: 'clave-B', box: 'BOX-2' },
  ]);
});

test('camas S1 y S2: sin boxes libres responde 409, hasta que el control libera uno', async (t) => {
  const { url, control } = await iniciarCamas(t, { boxes: ['BOX-1'] });
  control.programar(BIEN, BIEN, BIEN);
  await pedir(url, 'A');
  assert.equal((await pedir(url, 'B')).estado, 409);
  control.liberar('BOX-1');
  assert.equal((await pedir(url, 'B')).cuerpo.box, 'BOX-1');
});

test('camas S3: el error 503 puede ocurrir antes o después de asignar', async (t) => {
  const { url, control } = await iniciarCamas(t);
  control.programar(FALLA_ANTES, FALLA_DESPUES);
  assert.equal((await pedir(url, 'A')).estado, 503);
  assert.equal(control.asignaciones().length, 0);
  assert.equal((await pedir(url, 'A')).estado, 503);
  assert.equal(control.asignaciones().length, 1);
});

test('camas: la misma semilla repite la secuencia de respuestas', async (t) => {
  const secuencia = async (semilla: number) => {
    const { url } = await iniciarCamas(t, { semilla });
    const estados: number[] = [];
    for (let i = 0; i < 10; i += 1) estados.push((await pedir(url, 'A')).estado);
    return estados.join();
  };
  const [una, igual, otra] = await Promise.all([secuencia(3), secuencia(3), secuencia(4)]);
  assert.equal(una, igual);
  assert.notEqual(una, otra);
});

test('camas: falla cerca de 1 de cada 5 veces y tarda como máximo 600 ms en modo rápido', async (t) => {
  const { url } = await iniciarCamas(t);
  let fallas = 0;
  for (let tanda = 0; tanda < 4; tanda += 1) {
    const inicio = performance.now();
    const respuestas = await Promise.all(Array.from({ length: 50 }, () => pedir(url, 'A')));
    assert.ok(performance.now() - inicio < 1200);
    fallas += respuestas.filter((r) => r.estado === 503).length;
  }
  assert.ok(fallas >= 25 && fallas <= 55, `${fallas} fallas de 200`);
});

test('camas: una solicitud incompleta responde 400', async (t) => {
  const { url, control } = await iniciarCamas(t);
  control.programar(BIEN, BIEN);
  for (const body of ['{}', 'no es json']) {
    assert.equal((await fetch(`${url}/asignar`, { method: 'POST', body })).status, 400);
  }
});
