import assert from 'node:assert/strict';
import { archivoDelDia } from '../apoyo.ts';
import { iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';

const DIA = '2026-12-16';

function visita(id: string, categoria: number, triage: string, inicio: string) {
  return [
    { event_id: `${id}-1`, paciente_id: id, tipo: 'llegada', fecha_hora: `${DIA}T07:00` },
    { event_id: `${id}-2`, paciente_id: id, tipo: 'triage', fecha_hora: `${DIA}T${triage}`, categoria },
    { event_id: `${id}-3`, paciente_id: id, tipo: 'inicio_atencion', fecha_hora: `${DIA}T${inicio}`, box: 'BOX-1' },
  ];
}

pruebaConBase('GET /personas/{id}: estado e historial, con el escalamiento y su motivo', async (t) => {
  const { enviar, obtener } = await iniciarConBaseNueva(t);
  for (const evento of visita('PAC-1', 4, '07:10', '11:11')) await enviar('/eventos', evento);
  const { estado, cuerpo } = await obtener('/personas/PAC-1');
  assert.equal(estado, 200);
  assert.equal(cuerpo.persona.estado, 'en_atencion');
  assert.deepEqual(
    cuerpo.historial.map((c: any) => [c.hora.slice(11), c.tipo, c.anterior, c.nuevo, c.motivo, c.event_id]),
    [
      ['07:00', 'estado', null, 'esperando_triage', 'llegada', 'PAC-1-1'],
      ['07:10', 'estado', 'esperando_triage', 'en_espera', 'triage en C4', 'PAC-1-2'],
      ['11:11', 'escalamiento', 'C4', 'C3', 'escalada de C4 a C3: espera 241 min > 2 x 120 min', null],
      ['11:11', 'estado', 'en_espera', 'en_atencion', 'inicio de atención en BOX-1', 'PAC-1-3'],
    ],
  );
});

pruebaConBase('GET /personas/{id}: 404 si no hay una persona con ese código', async (t) => {
  const { obtener } = await iniciarConBaseNueva(t);
  assert.equal((await obtener('/personas/PAC-1')).estado, 404);
});

pruebaConBase('D3: al iniciar atención se registra el atraso, una vez y solo si lo hubo', async (t) => {
  const { enviar, obtener } = await iniciarConBaseNueva(t);
  const eventos = [...visita('A', 3, '08:00', '09:00'), ...visita('B', 3, '08:00', '09:01')];
  for (const evento of [...eventos, ...eventos]) await enviar('/eventos', evento);
  const { alertas } = (await obtener('/alertas')).cuerpo;
  assert.deepEqual(
    alertas.map(({ tipo, paciente_id, hora, detalle }: any) => ({ tipo, paciente_id, hora, detalle })),
    [
      {
        tipo: 'tiempo_excedido',
        paciente_id: 'B',
        hora: `${DIA}T09:01`,
        detalle: 'espera 61 min > 60 min (C3)',
      },
    ],
  );
});

pruebaConBase('D3: también se registra si el triage se recibe después del inicio', async (t) => {
  const { enviar, obtener } = await iniciarConBaseNueva(t);
  const [llegada, triage, inicio] = visita('A', 3, '08:00', '09:01');
  for (const evento of [llegada, inicio, triage]) await enviar('/eventos', evento);
  assert.equal((await obtener('/alertas')).cuerpo.alertas.length, 1);
});

pruebaConBase('D3: en el día completo, 31 personas atendidas habían excedido su tiempo', async (t) => {
  const { enviar, obtener, base } = await iniciarConBaseNueva(t);
  await enviar('/eventos/lote', archivoDelDia);
  const { alertas } = (await obtener('/alertas')).cuerpo;
  assert.equal(alertas.filter((a: any) => a.tipo === 'tiempo_excedido').length, 31);
  assert.equal((await base.query('SELECT 1 FROM cambios')).rowCount, 1);
});

pruebaConBase('D3: la revisión registra atrasos y escalamientos una vez por persona', async (t) => {
  const { enviar, obtener, urgencia } = await iniciarConBaseNueva(t);
  const [llegada, triage] = visita('A', 4, '08:00', '23:00');
  await enviar('/eventos', llegada);
  await enviar('/eventos', triage);
  const registrado = async () => ({
    alertas: (await obtener('/alertas')).cuerpo.alertas.map((a: any) => [a.tipo, a.hora.slice(11)]),
    escalamientos: (await obtener('/personas/A')).cuerpo.historial
      .filter((c: any) => c.tipo === 'escalamiento')
      .map((c: any) => [c.hora.slice(11), c.motivo]),
  });

  await urgencia.revisar(`${DIA}T10:00`);
  assert.deepEqual(await registrado(), { alertas: [], escalamientos: [] });
  await urgencia.revisar(`${DIA}T10:01`);
  await urgencia.revisar(`${DIA}T12:00`);
  assert.deepEqual(await registrado(), { alertas: [['tiempo_excedido', '10:01']], escalamientos: [] });
  await urgencia.revisar(`${DIA}T12:01`);
  await Promise.all(['12:02', '12:03', '13:00'].map((h) => urgencia.revisar(`${DIA}T${h}`)));
  assert.deepEqual(await registrado(), {
    alertas: [['tiempo_excedido', '10:01']],
    escalamientos: [['12:01', 'escalada de C4 a C3: espera 241 min > 2 x 120 min']],
  });
});

pruebaConBase('D3: la revisión no considera eventos posteriores a su hora', async (t) => {
  const { enviar, obtener, urgencia } = await iniciarConBaseNueva(t);
  for (const evento of visita('A', 2, '08:00', '08:05')) await enviar('/eventos', evento);
  await urgencia.revisar(`${DIA}T07:30`);
  await urgencia.revisar(`${DIA}T20:00`);
  assert.deepEqual((await obtener('/alertas')).cuerpo.alertas, []);
});
