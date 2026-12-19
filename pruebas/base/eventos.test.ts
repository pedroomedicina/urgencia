import assert from 'node:assert/strict';
import { eventosDelDia } from '../apoyo.ts';
import { iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';

const DIA = '2026-12-16';
const llegada = { event_id: 'E1', paciente_id: 'PAC-1', tipo: 'llegada', fecha_hora: `${DIA}T08:00` };
const triage = { event_id: 'E2', paciente_id: 'PAC-1', tipo: 'triage', fecha_hora: `${DIA}T08:10`, categoria: 3 };
const alta = { event_id: 'E4', paciente_id: 'PAC-1', tipo: 'alta', fecha_hora: `${DIA}T09:30` };
const archivo = eventosDelDia.map((evento) => JSON.stringify(evento)).join('\n');

pruebaConBase('POST /eventos: 201 aceptado, 200 duplicado y 409 fuera de orden', async (t) => {
  const { enviar, base } = await iniciarConBaseNueva(t);
  assert.deepEqual(await enviar('/eventos', llegada), {
    estado: 201,
    cuerpo: { event_id: 'E1', resultado: 'aceptado' },
  });
  assert.deepEqual(await enviar('/eventos', llegada), {
    estado: 200,
    cuerpo: { event_id: 'E1', resultado: 'duplicado' },
  });
  assert.deepEqual(await enviar('/eventos', alta), {
    estado: 409,
    cuerpo: {
      event_id: 'E4',
      resultado: 'rechazado',
      motivo: 'alta fuera de orden: estado esperando_triage',
    },
  });
  const { rows } = await base.query('SELECT event_id FROM eventos ORDER BY recepcion');
  assert.deepEqual(rows, [{ event_id: 'E1' }, { event_id: 'E4' }]);
});

pruebaConBase('POST /eventos: 400 con formato inválido, y no se guarda', async (t) => {
  const { enviar, base } = await iniciarConBaseNueva(t);
  for (const cuerpo of ['', '{', [], { ...triage, categoria: 9 }]) {
    const respuesta = await enviar('/eventos', cuerpo);
    assert.equal(respuesta.estado, 400);
    assert.equal(respuesta.cuerpo.error, 'formato_invalido');
  }
  assert.equal((await base.query('SELECT 1 FROM eventos')).rowCount, 0);
});

pruebaConBase('POST /eventos: el mismo evento enviado 20 veces a la vez se acepta una', async (t) => {
  const { enviar } = await iniciarConBaseNueva(t);
  const respuestas = await Promise.all(Array.from({ length: 20 }, () => enviar('/eventos', llegada)));
  assert.equal(respuestas.filter((r) => r.cuerpo.resultado === 'aceptado').length, 1);
  assert.equal(respuestas.filter((r) => r.cuerpo.resultado === 'duplicado').length, 19);
});

pruebaConBase('POST /eventos/lote: recibe el archivo completo, y repetirlo no agrega nada', async (t) => {
  const { enviar, base } = await iniciarConBaseNueva(t);
  const { resultados, ...primera } = (await enviar('/eventos/lote', archivo)).cuerpo;
  assert.deepEqual(primera, { recibidos: 311, aceptados: 298, duplicados: 9, rechazados: 4, invalidos: 0 });
  assert.equal(resultados.length, 311);
  const { resultados: _, ...segunda } = (await enviar('/eventos/lote', archivo)).cuerpo;
  assert.deepEqual(segunda, { recibidos: 311, aceptados: 0, duplicados: 311, rechazados: 0, invalidos: 0 });
  assert.equal((await base.query('SELECT 1 FROM eventos')).rowCount, 302);
});

pruebaConBase('POST /eventos/lote: una línea inválida se informa y no detiene a las demás', async (t) => {
  const { enviar } = await iniciarConBaseNueva(t);
  const lineas = [JSON.stringify(llegada), 'no es json', '', JSON.stringify(triage)].join('\r\n');
  const { estado, cuerpo } = await enviar('/eventos/lote', lineas);
  assert.equal(estado, 200);
  assert.deepEqual(cuerpo.resultados, [
    { linea: 1, event_id: 'E1', resultado: 'aceptado' },
    { linea: 2, resultado: 'invalido', motivo: 'no es JSON válido' },
    { linea: 4, event_id: 'E2', resultado: 'aceptado' },
  ]);
  assert.equal((await enviar('/eventos/lote', '\n')).estado, 400);
});
