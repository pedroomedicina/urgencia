import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularCola, escalar } from '../src/reglas/cola.ts';
import { procesar, type Persona } from '../src/reglas/estados.ts';
import type { Categoria } from '../src/reglas/eventos.ts';
import { OBJETIVO } from '../src/reglas/tiempo.ts';
import { ejemplos, hasta, leerJson } from './apoyo.ts';

const DIA = '2026-12-16';

function enEspera(paciente_id: string, categoria: Categoria, triage: string, llegada = '06:00'): Persona {
  return {
    paciente_id,
    estado: 'en_espera',
    llegada: `${DIA}T${llegada}`,
    triage: { hora: `${DIA}T${triage}`, categoria },
  };
}

const orden = (personas: Persona[], hora: string) =>
  calcularCola(personas, `${DIA}T${hora}`).map((p) => p.paciente_id);

test('CA1 y CA2: cola de las 11:05, con el escalamiento de PAC-104 y su motivo', () => {
  const { corte, cola_esperada } = ejemplos.criterios_1_y_2;
  const ids = cola_esperada.map((p) => p.paciente_id);
  const eventos = hasta(corte).filter((evento) => ids.includes(evento.paciente_id));
  const cola = calcularCola(procesar(eventos).personas.values(), corte);
  assert.deepEqual(
    cola.map(({ paciente_id, categoria_efectiva, escalada, motivo }) => ({
      paciente_id,
      categoria_efectiva,
      escalada,
      motivo,
    })),
    cola_esperada,
  );
});

test('a las 12:00 la cola tiene las 25 personas esperadas, en orden', () => {
  const { corte, cola_esperada } = ejemplos.dia_completo;
  const cola = calcularCola(procesar(hasta(corte)).personas.values(), corte);
  assert.equal(cola.length, 25);
  assert.deepEqual(
    cola.map(({ paciente_id, categoria_efectiva, escalada }) => ({
      paciente_id,
      categoria_efectiva,
      escalada,
    })),
    cola_esperada,
  );
});

test('D2: la cola cambia con la hora de corte, aunque no lleguen eventos', () => {
  const personas = [enEspera('A', 3, '10:00'), enEspera('B', 4, '07:00')];
  assert.deepEqual(orden(personas, '11:00'), ['A', 'B']);
  assert.deepEqual(orden(personas, '11:01'), ['B', 'A']);
});

test('R4: sube al superar el doble del objetivo, no al alcanzarlo', () => {
  for (const original of [3, 4, 5] as const) {
    const doble = 2 * OBJETIVO[original];
    assert.deepEqual(escalar(original, doble), { categoria: original, motivo: null });
    assert.equal(escalar(original, doble + 1).categoria, original - 1);
  }
});

test('R4: sube una sola vez y C1 y C2 no suben', () => {
  assert.equal(escalar(5, 10_000).categoria, 4);
  assert.equal(escalar(2, 10_000).categoria, 2);
  assert.equal(escalar(1, 10_000).categoria, 1);
});

test('R3: un empate se resuelve por llegada y después por código', () => {
  const personas = [
    enEspera('C', 3, '08:00', '07:10'),
    enEspera('B', 3, '08:00', '07:10'),
    enEspera('D', 3, '08:00', '07:00'),
  ];
  assert.deepEqual(orden(personas, '08:30'), ['D', 'B', 'C']);
});

test('R2: los objetivos coinciden con los del archivo entregado', () => {
  const { objetivo } = leerJson<{ objetivo: Record<string, number> }>('tiempos_objetivo.json');
  const propios = Object.entries(OBJETIVO).map(([c, minutos]) => [`C${c}`, minutos]);
  assert.deepEqual(Object.fromEntries(propios), objetivo);
});
