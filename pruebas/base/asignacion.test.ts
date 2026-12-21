import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Camas, Reserva, RespuestaCamas } from '../../src/camas.ts';
import { BIEN, FALLA_ANTES, FALLA_DESPUES, iniciarCamas, TARDE } from '../apoyo_camas.ts';
import { crearEntorno, iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';

const DIA = '2026-12-16';

type Servicio = Awaited<ReturnType<typeof iniciarConBaseNueva>>;

/** Hora del servicio, que cada prueba adelanta cuando lo necesita. */
function crearReloj(inicial: string) {
  let hora = inicial;
  return { ahora: () => `${DIA}T${hora}`, poner: (nueva: string) => void (hora = nueva) };
}

/** Camas que responde lo que indique la prueba y anota a quién se le pidió. */
function camasFalsa(responder: (id: string) => RespuestaCamas | Promise<RespuestaCamas>) {
  const pedidos: string[] = [];
  const reservas: Reserva[] = [];
  const camas: Camas = {
    asignar: async (id) => {
      pedidos.push(id);
      return responder(id);
    },
    reservas: async () => reservas,
  };
  return { camas, pedidos, reservas };
}

async function iniciar(t: TestContext, camas: Camas, hora = '08:00') {
  const reloj = crearReloj(hora);
  const servicio = await (await crearEntorno(t)).iniciar(reloj.ahora, camas);
  return { ...servicio, reloj };
}

/** Llegada y triage. Por omisión en C3, donde a las 08:00 nadie excede su tiempo. */
async function ingresar({ enviar }: Pick<Servicio, 'enviar'>, id: string, triage = '07:30') {
  const comun = { paciente_id: id };
  await enviar('/eventos', { ...comun, event_id: `${id}-1`, tipo: 'llegada', fecha_hora: `${DIA}T07:00` });
  await enviar('/eventos', {
    ...comun,
    event_id: `${id}-2`,
    tipo: 'triage',
    fecha_hora: `${DIA}T${triage}`,
    categoria: 3,
  });
}

function inicio(id: string, box: string, hora = '08:00') {
  return { event_id: `${id}-3`, paciente_id: id, tipo: 'inicio_atencion', fecha_hora: `${DIA}T${hora}`, box };
}

function alta(id: string, hora: string) {
  return { event_id: `${id}-4`, paciente_id: id, tipo: 'alta', fecha_hora: `${DIA}T${hora}` };
}

const pedirBox = ({ enviar }: Pick<Servicio, 'enviar'>) => enviar('/asignaciones', '');

/** Situación de box de cada persona de la cola, en orden. */
async function situaciones({ obtener }: Pick<Servicio, 'obtener'>, consulta = '') {
  const { personas } = (await obtener(`/cola${consulta}`)).cuerpo;
  return personas.map((p: any) =>
    [p.paciente_id, p.situacion_box, p.box ?? p.motivo_pendiente].filter(Boolean).join(' '),
  );
}

async function alertas({ obtener }: Pick<Servicio, 'obtener'>, tipo: string) {
  const todas = (await obtener('/alertas')).cuerpo.alertas;
  return todas.filter((a: any) => a.tipo === tipo).map((a: any) => `${a.paciente_id} ${a.detalle}`);
}

/** Promesa que la prueba resuelve cuando quiere: representa una respuesta lenta. */
function respuestaLenta() {
  let responder: (r: RespuestaCamas) => void = () => {};
  let avisar: () => void = () => {};
  const llamada = new Promise<void>((listo) => (avisar = listo));
  const respuesta = new Promise<RespuestaCamas>((listo) => (responder = listo));
  return {
    esperar: () => {
      avisar();
      return respuesta;
    },
    llamada,
    responder: (r: RespuestaCamas) => responder(r),
  };
}

pruebaConBase('CA5: camas falla dos veces y luego funciona; un solo box, visible en todo el servicio', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  control.programar(FALLA_DESPUES, FALLA_ANTES, BIEN);
  assert.deepEqual(await pedirBox(servicio), {
    estado: 201,
    cuerpo: { paciente_id: 'A', situacion_box: 'asignado', box: 'BOX-1', motivo_pendiente: null },
  });
  assert.equal(control.solicitudes(), 3);
  assert.equal(control.asignaciones().length, 1);
  // D6: sigue en la cola hasta su inicio de atención.
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-1']);
  assert.deepEqual((await servicio.obtener('/boxes')).cuerpo, {
    hora: `${DIA}T08:00`,
    ocupados: [{ box: 'BOX-1', paciente_id: 'A', por: 'asignacion' }],
    advertencias: [],
  });
  const { historial } = (await servicio.obtener('/personas/A')).cuerpo;
  assert.deepEqual(
    historial.filter((c: any) => c.tipo === 'box').map((c: any) => [c.anterior, c.nuevo, c.motivo]),
    [
      ['sin_solicitar', 'solicitando', 'solicitud del jefe de turno'],
      ['solicitando', 'asignado', 'camas entregó BOX-1'],
    ],
  );
});

pruebaConBase('CA6: si camas no responde, queda pendiente de box, con alerta y en la cola', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  control.caer();
  const { estado, cuerpo } = await pedirBox(servicio);
  assert.equal(estado, 202);
  assert.equal(cuerpo.situacion_box, 'pendiente');
  assert.equal(control.solicitudes(), 3);
  assert.deepEqual(await situaciones(servicio), ['A pendiente camas_no_responde']);
  assert.deepEqual(await alertas(servicio, 'pendiente_de_box'), [
    'A camas_no_responde: se agotaron los intentos',
  ]);
});

pruebaConBase('Cierre: camas asigna después de la espera máxima y queda un solo box', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  control.programar(TARDE, TARDE, TARDE);
  assert.equal((await pedirBox(servicio)).cuerpo.situacion_box, 'pendiente');
  assert.equal(control.asignaciones().length, 1, 'camas asignó aunque nadie escuchó la respuesta');
  control.programar(BIEN);
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-1']);
  assert.deepEqual(control.asignaciones().map((a) => [a.paciente_id, a.box]), [['A', 'BOX-1']]);
});

pruebaConBase('D5: pide box para la primera persona sin solicitud, y 404 si no queda ninguna', async (t) => {
  const { camas, pedidos } = camasFalsa((id) =>
    id === 'A' ? { tipo: 'no_responde' } : { tipo: 'box', box: `BOX-${id}` },
  );
  const servicio = await iniciar(t, camas);
  assert.equal((await pedirBox(servicio)).estado, 404);
  await ingresar(servicio, 'B', '07:31');
  await ingresar(servicio, 'A', '07:30');
  await pedirBox(servicio);
  await pedirBox(servicio);
  assert.deepEqual(await pedirBox(servicio), { estado: 404, cuerpo: { error: 'nadie_por_asignar' } });
  assert.deepEqual(pedidos, ['A', 'B']);
  assert.deepEqual(await situaciones(servicio), ['A pendiente camas_no_responde', 'B asignado BOX-B']);
});

pruebaConBase('D5: dos solicitudes simultáneas eligen a personas distintas', async (t) => {
  const { camas } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  for (const id of ['A', 'B', 'C']) await ingresar(servicio, id);
  await Promise.all([pedirBox(servicio), pedirBox(servicio), pedirBox(servicio)]);
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  const { ocupados } = (await servicio.obtener('/boxes')).cuerpo;
  assert.equal(new Set(ocupados.map((o: any) => o.box)).size, ocupados.length);
  assert.ok((await situaciones(servicio)).every((s: string) => !/solicit/.test(s)));
});

pruebaConBase('la llamada a camas no detiene la recepción de eventos', async (t) => {
  const lenta = respuestaLenta();
  const servicio = await iniciar(t, camasFalsa(lenta.esperar).camas);
  await ingresar(servicio, 'A');
  const solicitud = pedirBox(servicio);
  await lenta.llamada;
  await ingresar(servicio, 'B', '07:31');
  assert.deepEqual(await situaciones(servicio), ['A solicitando', 'B sin_solicitar']);
  lenta.responder({ tipo: 'box', box: 'BOX-1' });
  assert.equal((await solicitud).estado, 201);
});

pruebaConBase('si la persona inicia atención durante la llamada, no se le asigna el box', async (t) => {
  const lenta = respuestaLenta();
  const servicio = await iniciar(t, camasFalsa(lenta.esperar).camas);
  await ingresar(servicio, 'A');
  const solicitud = pedirBox(servicio);
  await lenta.llamada;
  await servicio.enviar('/eventos', inicio('A', 'BOX-2'));
  lenta.responder({ tipo: 'box', box: 'BOX-1' });
  assert.equal((await solicitud).cuerpo.situacion_box, 'sin_solicitar');
  assert.deepEqual((await servicio.obtener('/boxes')).cuerpo.ocupados, [
    { box: 'BOX-2', paciente_id: 'A', por: 'atencion' },
  ]);
  assert.deepEqual(await alertas(servicio, 'reserva_sin_uso'), [
    'A camas mantiene reservado BOX-1, pero se atendió en BOX-2',
  ]);
});

pruebaConBase('D8: reintenta por orden de la cola y se detiene cuando camas no responde', async (t) => {
  let respuesta: (id: string) => RespuestaCamas = () => ({ tipo: 'sin_boxes' });
  const { camas, pedidos } = camasFalsa((id) => respuesta(id));
  const servicio = await iniciar(t, camas);
  for (const [i, id] of ['C', 'B', 'A'].entries()) await ingresar(servicio, id, `07:3${i}`);
  for (let i = 0; i < 3; i += 1) await pedirBox(servicio);
  pedidos.length = 0;
  respuesta = (id) => (id === 'B' ? { tipo: 'no_responde' } : { tipo: 'box', box: `BOX-${id}` });
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(pedidos, ['C', 'B']);
  assert.deepEqual(await situaciones(servicio), [
    'C asignado BOX-C',
    'B pendiente sin_boxes',
    'A pendiente sin_boxes',
  ]);
});

pruebaConBase('D9: alerta si cambia el motivo; una falla no reemplaza un motivo confirmado', async (t) => {
  let respuesta: RespuestaCamas = { tipo: 'no_responde' };
  const { camas } = camasFalsa(() => respuesta);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  await pedirBox(servicio);
  for (const tipo of ['no_responde', 'sin_boxes', 'no_responde', 'sin_boxes'] as const) {
    respuesta = { tipo };
    await servicio.urgencia.revisar(`${DIA}T08:00`);
  }
  assert.deepEqual(await situaciones(servicio), ['A pendiente sin_boxes']);
  assert.deepEqual(await alertas(servicio, 'pendiente_de_box'), [
    'A camas_no_responde: se agotaron los intentos',
    'A sin_boxes: camas no tiene boxes libres',
  ]);
});

pruebaConBase('dos reintentos simultáneos de la misma persona la dejan con un box', async (t) => {
  const lenta = respuestaLenta();
  let respuesta: () => RespuestaCamas | Promise<RespuestaCamas> = () => ({ tipo: 'sin_boxes' });
  const { camas, pedidos } = camasFalsa(() => respuesta());
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  await pedirBox(servicio);
  // Camas contesta solo cuando ya recibió los dos reintentos.
  respuesta = () => {
    if (pedidos.length === 3) lenta.responder({ tipo: 'box', box: 'BOX-1' });
    return lenta.esperar();
  };
  await Promise.all([1, 2].map(() => servicio.urgencia.revisar(`${DIA}T08:00`)));
  assert.equal(pedidos.length, 3);
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-1']);
});

pruebaConBase('un reintento ve los eventos recibidos mientras esperaba a camas', async (t) => {
  const lenta = respuestaLenta();
  let respuesta: () => RespuestaCamas | Promise<RespuestaCamas> = () => ({ tipo: 'sin_boxes' });
  const servicio = await iniciar(t, camasFalsa(() => respuesta()).camas);
  await ingresar(servicio, 'A');
  await ingresar(servicio, 'B');
  await pedirBox(servicio);
  respuesta = lenta.esperar;
  const revision = servicio.urgencia.revisar(`${DIA}T08:00`);
  await lenta.llamada;
  servicio.reloj.poner('08:05');
  await servicio.enviar('/eventos', inicio('B', 'BOX-1', '08:04'));
  lenta.responder({ tipo: 'box', box: 'BOX-1' });
  await revision;
  assert.deepEqual(await situaciones(servicio), ['A pendiente box_ocupado']);
});

pruebaConBase('una solicitud interrumpida por un reinicio se retoma en la revisión', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const entorno = await crearEntorno(t);
  const { ahora } = crearReloj('08:00');
  const lenta = respuestaLenta();
  const primero = await entorno.iniciar(ahora, camasFalsa(lenta.esperar).camas);
  await ingresar(primero, 'A');
  const solicitud = pedirBox(primero).catch(() => 'cortada');
  await lenta.llamada;
  // Mientras la solicitud está en curso, la revisión no la toca.
  await primero.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await situaciones(primero), ['A solicitando']);
  await entorno.detener(primero);
  assert.equal(await solicitud, 'cortada');

  const segundo = await entorno.iniciar(ahora, camas);
  control.programar(BIEN, BIEN);
  await segundo.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await situaciones(segundo), ['A asignado BOX-1']);
});

pruebaConBase('D11: un box ocupado no se asigna, y se entrega cuando queda libre', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'B');
  await servicio.enviar('/eventos', inicio('B', 'BOX-1', '07:40'));
  await ingresar(servicio, 'A');
  control.programar(BIEN, BIEN, BIEN);
  assert.equal((await pedirBox(servicio)).cuerpo.motivo_pendiente, 'box_ocupado');
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await alertas(servicio, 'pendiente_de_box'), [
    'A box_ocupado: camas entregó BOX-1, ocupado por B',
  ]);
  await servicio.enviar('/eventos', alta('B', '08:00'));
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-1']);
});

pruebaConBase('D12: si otra persona inicia atención en el box asignado, queda pendiente', async (t) => {
  const { camas } = camasFalsa(() => ({ tipo: 'box', box: 'BOX-1' }));
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  await ingresar(servicio, 'B', '07:31');
  await pedirBox(servicio);
  servicio.reloj.poner('08:10');
  await servicio.enviar('/eventos', inicio('B', 'BOX-1', '08:10'));
  assert.deepEqual(await situaciones(servicio), ['A pendiente box_ocupado']);
  assert.deepEqual(await alertas(servicio, 'pendiente_de_box'), [
    'A box_ocupado: B inició atención en BOX-1',
  ]);
  // D2: a una hora anterior se ve lo que se sabía entonces.
  assert.deepEqual(await situaciones(servicio, `?hora=${DIA}T08:05`), [
    'A asignado BOX-1',
    'B sin_solicitar',
  ]);
});

pruebaConBase('D12: un inicio de atención con hora futura retira el box cuando llega esa hora', async (t) => {
  const { camas } = camasFalsa(() => ({ tipo: 'box', box: 'BOX-1' }));
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  await ingresar(servicio, 'B', '07:31');
  await pedirBox(servicio);
  await servicio.enviar('/eventos', inicio('B', 'BOX-1', '08:10'));
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-1', 'B sin_solicitar']);
  servicio.reloj.poner('08:10');
  await servicio.urgencia.revisar(`${DIA}T08:10`);
  assert.deepEqual(await situaciones(servicio), ['A pendiente box_ocupado']);
});

pruebaConBase('D12 y D13: atenderse en otro box libera el asignado, advierte y alerta una vez', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  control.programar(BIEN, BIEN, BIEN);
  await pedirBox(servicio);
  await servicio.enviar('/eventos', inicio('A', 'BOX-3'));
  assert.deepEqual((await servicio.obtener('/boxes')).cuerpo, {
    hora: `${DIA}T08:00`,
    ocupados: [{ box: 'BOX-3', paciente_id: 'A', por: 'atencion' }],
    advertencias: [
      {
        hora: `${DIA}T08:00`,
        paciente_id: 'A',
        box: 'BOX-3',
        tipo: 'box_distinto',
        detalle: 'tenía asignado BOX-1',
      },
    ],
  });
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await alertas(servicio, 'reserva_sin_uso'), [
    'A camas mantiene reservado BOX-1, pero se atendió en BOX-3',
  ]);
});

pruebaConBase('D13: la reserva de un pendiente se le asigna sin pedir otro box', async (t) => {
  const { camas, pedidos, reservas } = camasFalsa(() => ({ tipo: 'no_responde' }));
  const servicio = await iniciar(t, camas);
  await ingresar(servicio, 'A');
  await pedirBox(servicio);
  reservas.push({ paciente_id: 'A', box: 'BOX-2' }, { paciente_id: 'DESCONOCIDA', box: 'BOX-3' });
  await servicio.urgencia.revisar(`${DIA}T08:00`);
  assert.deepEqual(await situaciones(servicio), ['A asignado BOX-2']);
  assert.deepEqual(pedidos, ['A']);
});
