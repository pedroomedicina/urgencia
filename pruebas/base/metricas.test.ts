import assert from 'node:assert/strict';
import { procesar } from '../../src/reglas/estados.ts';
import { medirTiempos } from '../../src/reglas/metricas.ts';
import { archivoDelDia, eventosDelDia } from '../apoyo.ts';
import { BIEN, FALLA_ANTES, FALLA_DESPUES, iniciarCamas } from '../apoyo_camas.ts';
import { crearEntorno, iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';
import { enviar, pedirBox } from './apoyo_turno.ts';

const DIA = '2026-12-16';

pruebaConBase('4.4: GET /metricas entrega los tiempos excedidos calculados desde los eventos', async (t) => {
  const servicio = await iniciarConBaseNueva(t);
  await servicio.enviar('/eventos/lote', archivoDelDia);
  const hora = `${DIA}T18:14`;
  assert.deepEqual((await servicio.obtener(`/metricas?hora=${hora}`)).cuerpo, {
    hora,
    tiempos: medirTiempos(procesar(eventosDelDia).personas.values(), hora),
    camas: { solicitudes: 0, al_primer_intento: 0, reintentos: 0, sin_respuesta: 0 },
  });
  assert.equal((await servicio.obtener('/metricas?hora=ayer')).estado, 400);
});

pruebaConBase('4.4: cuenta los reintentos de cada solicitud, también los de la revisión', async (t) => {
  const { camas, control } = await iniciarCamas(t);
  let ahora = `${DIA}T08:00`;
  const servicio = await (await crearEntorno(t)).iniciar(() => ahora, camas);
  for (const id of ['A', 'B', 'C']) {
    await enviar(servicio, id, [`${DIA}T07:00`, 'llegada'], [`${DIA}T07:30`, 'triage', 3]);
  }
  const metricas = async (consulta = '') => (await servicio.obtener(`/metricas${consulta}`)).cuerpo.camas;

  // A responde al primer intento, B al tercero y C agota los tres.
  control.programar(BIEN, FALLA_DESPUES, FALLA_ANTES, BIEN, FALLA_ANTES, FALLA_ANTES, FALLA_ANTES);
  for (let i = 0; i < 3; i += 1) await pedirBox(servicio);
  const tresSolicitudes = { solicitudes: 3, al_primer_intento: 1, reintentos: 4, sin_respuesta: 1 };
  assert.deepEqual(await metricas(), tresSolicitudes);

  // La revisión consulta /estado con un reintento, que no cuenta, y pide de nuevo para C.
  ahora = `${DIA}T08:05`;
  control.programar(FALLA_ANTES, BIEN, FALLA_ANTES, BIEN);
  await servicio.urgencia.revisar();
  assert.deepEqual(await metricas(), { solicitudes: 4, al_primer_intento: 1, reintentos: 5, sin_respuesta: 1 });
  assert.deepEqual(await metricas(`?hora=${DIA}T08:04`), tresSolicitudes);
});
