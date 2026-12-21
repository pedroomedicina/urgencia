import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { iniciarCamas } from '../apoyo_camas.ts';
import { EN_PARALELO, guionDeCamas, SEMILLAS } from '../apoyo_semillas.ts';
import { crearEntorno, pruebaConBase } from './apoyo.ts';
import { cola, enviar, pedirBox, revisarHastaResolver } from './apoyo_turno.ts';

describe('4.2: dos solicitudes simultáneas', EN_PARALELO, () => {
  const HORA = '2026-12-16T08:00';
  for (const semilla of SEMILLAS) {
    pruebaConBase(`semilla ${semilla}: personas distintas y boxes distintos`, async (t) => {
      const { camas, control } = await iniciarCamas(t);
      const servicio = await (await crearEntorno(t)).iniciar(() => HORA, camas);
      for (const [i, id] of ['A', 'B', 'C'].entries()) {
        await enviar(servicio, id, ['2026-12-16T07:00', 'llegada'], [`2026-12-16T07:3${i}`, 'triage', 3]);
      }
      control.programar(...guionDeCamas(semilla));
      const respuestas = await Promise.all([pedirBox(servicio), pedirBox(servicio)]);
      assert.deepEqual(respuestas.map((r) => r.cuerpo.paciente_id).sort(), ['A', 'B']);

      await revisarHastaResolver(servicio, HORA);
      const [a, b, c] = await cola(servicio);
      assert.deepEqual([a.box, b.box].sort(), ['BOX-1', 'BOX-2']);
      assert.equal(c.situacion_box, 'sin_solicitar');
      assert.equal(control.asignaciones().length, 2, 'camas entregó un box por persona');
    });
  }
});
