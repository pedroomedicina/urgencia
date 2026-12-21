import assert from 'node:assert/strict';
import { describe, type TestContext } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import type { Camas } from '../../src/camas.ts';
import { BIEN, iniciarCamas } from '../apoyo_camas.ts';
import { EN_PARALELO, guionDeCamas, SEMILLAS } from '../apoyo_semillas.ts';
import { crearEntorno, pruebaConBase } from './apoyo.ts';
import { cola, enviar, pedirBox, revisarHastaResolver } from './apoyo_turno.ts';

// 4.5: casos propuestos por la persona responsable.

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;
type Servicio = Awaited<ReturnType<Entorno['iniciar']>>;

const noche = (hora: string) => `2026-12-17T${hora}`;

async function preparar(t: TestContext) {
  const { camas, control } = await iniciarCamas(t);
  const entorno = await crearEntorno(t);
  let hora = noche('03:00');
  const ahora = () => hora;
  /** Personas para las que se llamó a `POST /asignar`. */
  const pedidos: string[] = [];
  const anotada: Camas = {
    ...camas,
    asignar: (id, alIntentar) => {
      pedidos.push(id);
      return camas.asignar(id, alIntentar);
    },
  };
  return {
    camas,
    control,
    entorno,
    pedidos,
    ahora,
    poner: (nueva: string) => void (hora = noche(nueva)),
    iniciar: () => entorno.iniciar(ahora, anotada),
  };
}

/** Llegada y triage en C3. El primero en la lista es el primero de la cola. */
async function ingresar(servicio: Servicio, ...ids: string[]): Promise<void> {
  for (const [i, id] of ids.entries()) {
    await enviar(servicio, id, [noche('02:20'), 'llegada'], [noche(`02:3${i}`), 'triage', 3]);
  }
}

/**
 * Pide un box por persona y detiene el servicio antes de que oiga las respuestas.
 * Las solicitudes de `sinLlegar` no alcanzan a salir hacia camas.
 */
async function pedirYDetener(
  { camas, control, entorno, ahora }: Awaited<ReturnType<typeof preparar>>,
  personas: string[],
  sinLlegar: string[] = [],
): Promise<void> {
  let pedidas = 0;
  const servicio = await entorno.iniciar(ahora, {
    reservas: async () => null,
    asignar: async (id) => {
      pedidas += 1;
      if (!sinLlegar.includes(id)) await camas.asignar(id);
      return new Promise(() => {});
    },
  });
  await ingresar(servicio, ...personas);
  control.programar(...personas.map(() => BIEN));
  const cortadas = [];
  for (const [i] of personas.entries()) {
    cortadas.push(pedirBox(servicio).catch(() => 'cortada'));
    while (pedidas <= i) await esperar(5);
  }
  while (control.asignaciones().length < personas.length - sinLlegar.length) await esperar(5);
  assert.ok((await cola(servicio)).every((p) => p.situacion_box === 'solicitando'));
  await entorno.detener(servicio);
  assert.ok((await Promise.all(cortadas)).every((c) => c === 'cortada'));
}

async function alertas({ obtener }: Servicio): Promise<string[]> {
  const { alertas } = (await obtener('/alertas')).cuerpo;
  return alertas
    .filter((a: any) => a.tipo !== 'tiempo_excedido')
    .map((a: any) => `${a.hora.slice(11)} ${a.paciente_id} ${a.tipo}: ${a.detalle}`);
}

const situaciones = async (servicio: Servicio) =>
  (await cola(servicio)).map((p) => `${p.paciente_id} ${p.situacion_box} ${p.box ?? p.motivo_pendiente}`);

describe('4.5: el servicio se reinicia mientras camas está caído', EN_PARALELO, () => {
  for (const semilla of SEMILLAS) {
    pruebaConBase(`semilla ${semilla}: nadie se pierde ni recibe un segundo box`, async (t) => {
      const escena = await preparar(t);
      const { control, pedidos, poner } = escena;
      // Camas reservó BOX-1 para ANA y BOX-2 para EVA, y nadie lo oyó. Lo de LUIS nunca llegó.
      await pedirYDetener(escena, ['ANA', 'LUIS', 'EVA'], ['LUIS']);

      control.caer('cortada');
      poner('03:10');
      const servicio = await escena.iniciar();
      await servicio.urgencia.revisar();
      assert.deepEqual(await situaciones(servicio), [
        'ANA pendiente camas_no_responde',
        'LUIS pendiente camas_no_responde',
        'EVA pendiente camas_no_responde',
      ]);
      poner('03:20');
      await enviar(servicio, 'EVA', [noche('03:20'), 'inicio_atencion', 'BOX-3']);

      poner('05:00');
      control.volver();
      control.programar(...guionDeCamas(semilla));
      const esperado = ['ANA asignado BOX-1', 'LUIS pendiente box_ocupado'];
      for (let i = 0; i < 30 && (await situaciones(servicio)).join() !== esperado.join(); i += 1) {
        await servicio.urgencia.revisar();
      }
      // Camas ofrece BOX-3 a LUIS sin saber que EVA está ahí (D11).
      assert.deepEqual(await situaciones(servicio), esperado);

      poner('05:10');
      await enviar(servicio, 'EVA', [noche('05:10'), 'alta']);
      await revisarHastaResolver(servicio, noche('05:10'));
      assert.deepEqual(await situaciones(servicio), ['ANA asignado BOX-1', 'LUIS asignado BOX-3']);
      assert.deepEqual([...new Set(pedidos)], ['LUIS'], 'solo se pide box para quien no tenía reserva');
      assert.deepEqual(
        control.asignaciones().map((a) => `${a.paciente_id} ${a.box}`),
        ['ANA BOX-1', 'EVA BOX-2', 'LUIS BOX-3'],
      );
      const interrumpida = 'pendiente_de_box: camas_no_responde: la solicitud se interrumpió';
      assert.deepEqual((await alertas(servicio)).sort(), [
        `03:10 ANA ${interrumpida}`,
        `03:10 EVA ${interrumpida}`,
        `03:10 LUIS ${interrumpida}`,
        '05:00 EVA reserva_sin_uso: camas mantiene reservado BOX-2, pero se atendió en BOX-3',
        '05:00 LUIS pendiente_de_box: box_ocupado: camas entregó BOX-3, ocupado por EVA',
      ]);
    });
  }
});

pruebaConBase('4.5: tras un reinicio, un box ya reservado se asigna sin alertar', async (t) => {
  const escena = await preparar(t);
  await pedirYDetener(escena, ['ANA', 'LUIS'], ['LUIS']);
  const servicio = await escena.iniciar();
  escena.control.programar(BIEN, BIEN);
  await servicio.urgencia.revisar();
  assert.deepEqual(await situaciones(servicio), ['ANA asignado BOX-1', 'LUIS asignado BOX-2']);
  assert.deepEqual(escena.pedidos, ['LUIS']);
  assert.deepEqual(await alertas(servicio), []);
});

pruebaConBase('4.5: un inicio de atención tardío en otro box libera el asignado', async (t) => {
  const { control, pedidos, poner, iniciar } = await preparar(t);
  const servicio = await iniciar();
  await ingresar(servicio, 'ANA');
  control.programar(BIEN, BIEN, BIEN);
  await pedirBox(servicio);
  poner('03:10');
  // Ocurrió a las 02:45, antes de pedir el box, y se recibe después.
  await enviar(servicio, 'ANA', [noche('02:45'), 'inicio_atencion', 'BOX-3']);
  assert.deepEqual(await cola(servicio), []);
  const { ocupados, advertencias } = (await servicio.obtener('/boxes')).cuerpo;
  assert.deepEqual(ocupados, [{ box: 'BOX-3', paciente_id: 'ANA', por: 'atencion' }]);
  assert.deepEqual(advertencias.map((a: any) => a.tipo), ['box_distinto']);
  await servicio.urgencia.revisar();
  await servicio.urgencia.revisar();
  assert.deepEqual(await alertas(servicio), [
    '03:10 ANA reserva_sin_uso: camas mantiene reservado BOX-1, pero se atendió en BOX-3',
  ]);
  assert.deepEqual(pedidos, ['ANA']);
});

pruebaConBase('4.5: quien perdió su box lo recupera tras el alta, sin alertar ni pedir otro', async (t) => {
  const { control, pedidos, poner, iniciar } = await preparar(t);
  const servicio = await iniciar();
  await ingresar(servicio, 'ANA', 'LUIS');
  control.programar(BIEN, BIEN, BIEN);
  await pedirBox(servicio);
  poner('03:10');
  await enviar(servicio, 'LUIS', [noche('03:10'), 'inicio_atencion', 'BOX-1']);
  await servicio.urgencia.revisar();
  assert.deepEqual(await situaciones(servicio), ['ANA pendiente box_ocupado']);
  const antes = await alertas(servicio);
  assert.deepEqual(antes, ['03:10 ANA pendiente_de_box: box_ocupado: LUIS inició atención en BOX-1']);
  poner('03:20');
  await enviar(servicio, 'LUIS', [noche('03:20'), 'alta']);
  await servicio.urgencia.revisar();
  assert.deepEqual(await situaciones(servicio), ['ANA asignado BOX-1']);
  assert.deepEqual(await alertas(servicio), antes);
  assert.deepEqual(pedidos, ['ANA']);
});
