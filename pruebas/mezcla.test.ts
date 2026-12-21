import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularCola } from '../src/reglas/cola.ts';
import { procesar } from '../src/reglas/estados.ts';
import { compararTexto, type Evento } from '../src/reglas/eventos.ts';
import { eventosDelDia } from './apoyo.ts';
import { mezclar, SEMILLAS } from './apoyo_semillas.ts';

const HORAS = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:14'].map((h) => `2026-12-16T${h}`);

/** Todo lo que se calcula desde los eventos, sin depender del orden en que se recibieron. */
function resumir(eventos: Evento[]) {
  const { personas, rechazos, transiciones, duplicados } = procesar(eventos);
  return {
    personas: [...personas.values()].sort((a, b) => compararTexto(a.paciente_id, b.paciente_id)),
    colas: HORAS.map((hora) => {
      const hastaEntonces = eventos.filter((e) => e.fecha_hora <= hora);
      return calcularCola(procesar(hastaEntonces).personas.values(), hora);
    }),
    rechazos,
    transiciones,
    duplicados: duplicados.length,
  };
}

test('4.1: con los eventos mezclados al azar, mismo estado final y misma cola (20 semillas)', () => {
  const enOrden = resumir(eventosDelDia);
  for (const semilla of SEMILLAS) {
    const mezclados = mezclar(eventosDelDia, semilla);
    assert.notDeepEqual(mezclados, eventosDelDia);
    assert.deepEqual(resumir(mezclados), enOrden, `semilla ${semilla}`);
  }
});
