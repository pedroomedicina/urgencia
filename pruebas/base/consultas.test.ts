import assert from 'node:assert/strict';
import { calcularCola } from '../../src/reglas/cola.ts';
import { procesar } from '../../src/reglas/estados.ts';
import { archivoDelDia, ejemplos, eventosDelDia, hasta } from '../apoyo.ts';
import { crearEntorno, iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';

const DIA = '2026-12-16';

type Servicio = Awaited<ReturnType<typeof iniciarConBaseNueva>>;

/** Todo lo que responde la API sobre el día completo. */
async function consultar({ obtener }: Servicio) {
  return {
    cola0800: (await obtener(`/cola?hora=${DIA}T08:00`)).cuerpo,
    cola1200: (await obtener(`/cola?hora=${DIA}T12:00`)).cuerpo,
    cola1814: (await obtener(`/cola?hora=${DIA}T18:14`)).cuerpo,
    alertas: (await obtener('/alertas')).cuerpo.alertas,
    rechazos: (await obtener('/rechazos')).cuerpo.rechazos,
  };
}

/** Llegada y triage en C3 de una persona, en el mismo minuto. */
async function ingresarEnC3({ enviar }: Servicio, id: string, hora: string): Promise<void> {
  const comun = { paciente_id: id, fecha_hora: `${DIA}T${hora}` };
  await enviar('/eventos', { ...comun, event_id: `${id}-L`, tipo: 'llegada' });
  await enviar('/eventos', { ...comun, event_id: `${id}-T`, tipo: 'triage', categoria: 3 });
}

async function horasDeAlertas({ obtener }: Servicio): Promise<string[]> {
  return (await obtener('/alertas')).cuerpo.alertas.map((a: any) => a.hora);
}

pruebaConBase('la API reproduce la cola, los rechazos y las 11 alertas esperadas', async (t) => {
  const servicio = await iniciarConBaseNueva(t);
  await servicio.enviar('/eventos/lote', archivoDelDia);
  const { cola1200, cola1814, alertas, rechazos } = await consultar(servicio);

  const esperado = ejemplos.dia_completo;
  assert.equal(cola1200.total, 25);
  const reglas = calcularCola(procesar(hasta(esperado.corte)).personas.values(), esperado.corte);
  assert.deepEqual(cola1200.personas, reglas);
  assert.deepEqual(
    cola1200.personas.map(({ paciente_id, categoria_efectiva, escalada }: any) => ({
      paciente_id,
      categoria_efectiva,
      escalada,
    })),
    esperado.cola_esperada,
  );
  assert.equal(cola1814.hora, `${DIA}T18:14`);
  assert.deepEqual(rechazos, procesar(eventosDelDia).rechazos);
  assert.deepEqual(rechazos.map((r: any) => r.event_id), esperado.rechazados);
  const saturacion = alertas.filter((a: any) => a.tipo === 'saturacion');
  assert.deepEqual(
    saturacion.map((a: any) => a.hora),
    esperado.alertas_saturacion_a_lo_largo_del_dia,
  );
});

pruebaConBase('CA1 y CA2: la API entrega la cola de las 11:05 con el motivo', async (t) => {
  const { enviar, obtener } = await iniciarConBaseNueva(t);
  const { corte, cola_esperada } = ejemplos.criterios_1_y_2;
  const ids = cola_esperada.map((p) => p.paciente_id);
  for (const evento of eventosDelDia.filter((e) => ids.includes(e.paciente_id))) {
    await enviar('/eventos', evento);
  }
  const { personas } = (await obtener(`/cola?hora=${corte}`)).cuerpo;
  assert.deepEqual(
    personas.map(({ paciente_id, categoria_efectiva, escalada, motivo }: any) => ({
      paciente_id,
      categoria_efectiva,
      escalada,
      motivo,
    })),
    cola_esperada,
  );
});

pruebaConBase('CA3: reenviar el archivo completo y reiniciar no cambia el resultado', async (t) => {
  const entorno = await crearEntorno(t);
  const primero = await entorno.iniciar();
  await primero.enviar('/eventos/lote', archivoDelDia);
  const antes = await consultar(primero);
  await primero.enviar('/eventos/lote', archivoDelDia);
  assert.deepEqual(await consultar(primero), antes);
  await entorno.detener(primero);
  assert.deepEqual(await consultar(await entorno.iniciar()), antes);
});

pruebaConBase('D1: un rechazo desaparece cuando llega el evento que faltaba', async (t) => {
  const { enviar, obtener } = await iniciarConBaseNueva(t);
  const comun = { paciente_id: 'PAC-1' };
  await enviar('/eventos', { ...comun, event_id: 'E2', tipo: 'triage', fecha_hora: `${DIA}T08:10`, categoria: 3 });
  assert.equal((await obtener('/rechazos')).cuerpo.rechazos.length, 1);
  await enviar('/eventos', { ...comun, event_id: 'E1', tipo: 'llegada', fecha_hora: `${DIA}T08:00` });
  assert.deepEqual((await obtener('/rechazos')).cuerpo.rechazos, []);
  assert.equal((await obtener(`/cola?hora=${DIA}T08:10`)).cuerpo.total, 1);
});

pruebaConBase('D2: sin hora se usa la actual, y una hora inválida responde 400', async (t) => {
  const { obtener } = await iniciarConBaseNueva(t, () => `${DIA}T09:00`);
  assert.deepEqual((await obtener('/cola')).cuerpo, { hora: `${DIA}T09:00`, total: 0, personas: [] });
  assert.equal((await obtener('/cola?hora=ayer')).estado, 400);
});

pruebaConBase('D4: un evento anterior a la última alerta no emite otra', async (t) => {
  const servicio = await iniciarConBaseNueva(t);
  const ingresar = (id: string, hora: string) => ingresarEnC3(servicio, id, hora);
  const horas = () => horasDeAlertas(servicio);
  for (const id of ['A', 'B', 'C', 'D', 'E']) await ingresar(id, '11:08');
  assert.deepEqual(await horas(), [`${DIA}T11:08`]);
  for (const id of ['F', 'G', 'H', 'I', 'J']) await ingresar(id, '08:18');
  assert.deepEqual(await horas(), [`${DIA}T11:08`]);
});

pruebaConBase('D4: un evento tardío se evalúa con el estado que había a su hora', async (t) => {
  const servicio = await iniciarConBaseNueva(t);
  for (const id of ['A', 'B', 'C', 'D']) {
    await ingresarEnC3(servicio, id, '08:00');
    const inicio = { event_id: `${id}-I`, paciente_id: id, tipo: 'inicio_atencion' };
    await servicio.enviar('/eventos', { ...inicio, fecha_hora: `${DIA}T09:00`, box: 'BOX-1' });
  }
  assert.deepEqual(await horasDeAlertas(servicio), []);
  // A las 08:30 las otras cuatro personas todavía esperaban.
  await ingresarEnC3(servicio, 'E', '08:30');
  assert.deepEqual(await horasDeAlertas(servicio), [`${DIA}T08:30`]);
});

pruebaConBase('R7: 20 ingresos simultáneos emiten una sola alerta', async (t) => {
  const servicio = await iniciarConBaseNueva(t);
  await Promise.all(Array.from({ length: 20 }, (_, i) => ingresarEnC3(servicio, `P${i}`, '08:00')));
  assert.deepEqual(await horasDeAlertas(servicio), [`${DIA}T08:00`]);
});
