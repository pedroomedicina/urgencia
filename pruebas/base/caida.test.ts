import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { iniciarCamas } from '../apoyo_camas.ts';
import { guionDeCamas, SEMILLAS } from '../apoyo_semillas.ts';
import { crearEntorno, pruebaConBase } from './apoyo.ts';
import { cola, enviar, pedirBox, revisarHastaResolver } from './apoyo_turno.ts';

// Más pruebas a la vez que en los otros archivos: casi todo su tiempo es esperar a camas.
describe('4.3: camas caído de 03:00 a 05:00', { concurrency: 10 }, () => {
  const noche = (hora: string) => `2026-12-17T${hora}`;
  for (const semilla of SEMILLAS) {
    pruebaConBase(`semilla ${semilla}: nadie se pierde, y al volver cada uno recibe un box`, async (t) => {
      const { camas, control } = await iniciarCamas(t);
      let ahora = noche('03:00');
      const servicio = await (await crearEntorno(t)).iniciar(() => ahora, camas);
      await enviar(servicio, 'ANA', [noche('02:50'), 'llegada'], [noche('02:58'), 'triage', 2]);
      await enviar(servicio, 'LUIS', [noche('02:40'), 'llegada'], [noche('02:50'), 'triage', 3]);
      await enviar(servicio, 'EVA', [noche('00:00'), 'llegada'], [noche('00:10'), 'triage', 4]);
      await enviar(servicio, 'LEO', [noche('02:00'), 'llegada'], [noche('02:10'), 'triage', 5]);

      control.caer();
      assert.equal((await pedirBox(servicio)).cuerpo.motivo_pendiente, 'camas_no_responde');
      // El resto de la caída corta la conexión: falla igual y la prueba no espera.
      control.caer('cortada');
      await pedirBox(servicio);
      await pedirBox(servicio);

      // Durante la caída siguen entrando eventos y la revisión periódica sigue activa.
      const durante: Record<string, () => Promise<void>> = {
        '03:30': () => enviar(servicio, 'LEO', [noche('03:30'), 'inicio_atencion', 'BOX-9']),
        '04:20': async () => {
          for (const id of ['N1', 'N2', 'N3']) {
            await enviar(servicio, id, [noche('04:20'), 'llegada'], [noche('04:20'), 'triage', 3]);
          }
        },
      };
      for (let minuto = 0; minuto < 120; minuto += 5) {
        const hora = `0${3 + Math.floor(minuto / 60)}:${String(minuto % 60).padStart(2, '0')}`;
        ahora = noche(hora);
        await durante[hora]?.();
        await servicio.urgencia.revisar(ahora);
      }
      const situacion = (p: any) => `${p.paciente_id} C${p.categoria_efectiva} ${p.situacion_box}`;
      assert.deepEqual((await cola(servicio)).map(situacion), [
        // LUIS y EVA escalaron durante la caída, y LUIS quedó delante de ANA.
        'LUIS C2 pendiente',
        'ANA C2 pendiente',
        'EVA C3 pendiente',
        'N1 C3 sin_solicitar',
        'N2 C3 sin_solicitar',
        'N3 C3 sin_solicitar',
      ]);

      for (const [id, hora] of [['LUIS', '04:55'], ['EVA', '04:15']]) {
        const { historial } = (await servicio.obtener(`/personas/${id}`)).cuerpo;
        const escalamientos = historial.filter((c: any) => c.tipo === 'escalamiento');
        assert.deepEqual(escalamientos.map((c: any) => c.hora), [noche(hora ?? '')]);
      }

      ahora = noche('05:00');
      control.volver();
      control.programar(...guionDeCamas(semilla));
      await revisarHastaResolver(servicio, ahora);
      // Los boxes se entregan en el orden de la cola a esa hora, no en el de las solicitudes.
      const esperado = [['LUIS', 'BOX-1'], ['ANA', 'BOX-2'], ['EVA', 'BOX-3']];
      const asignadas = (await cola(servicio)).filter((p) => p.box);
      assert.deepEqual(asignadas.map((p) => [p.paciente_id, p.box]), esperado);
      assert.deepEqual(control.asignaciones().map((a) => [a.paciente_id, a.box]), esperado);

      const { alertas } = (await servicio.obtener('/alertas')).cuerpo;
      assert.deepEqual(
        alertas.map((a: any) => `${a.hora.slice(11)} ${a.tipo} ${a.paciente_id ?? ''}`.trim()),
        [
          '03:00 pendiente_de_box ANA',
          '03:00 pendiente_de_box LUIS',
          '03:00 pendiente_de_box EVA',
          '03:00 tiempo_excedido EVA',
          '03:10 tiempo_excedido ANA',
          '03:55 tiempo_excedido LUIS',
          '04:20 saturacion',
        ],
      );
    });
  }
});
