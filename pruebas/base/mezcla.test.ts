import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { archivoDelDia } from '../apoyo.ts';
import { EN_PARALELO, mezclar, SEMILLAS } from '../apoyo_semillas.ts';
import { iniciarConBaseNueva, pruebaConBase } from './apoyo.ts';

type Servicio = Awaited<ReturnType<typeof iniciarConBaseNueva>>;

describe('4.1: el archivo mezclado, recibido por la API', EN_PARALELO, () => {
  const consultar = async ({ obtener }: Servicio) => {
    const horas = ['08:00', '12:00', '18:14'].map((h) => `?hora=2026-12-16T${h}`);
    const caminos = ['/rechazos', ...horas.flatMap((h) => [`/cola${h}`, `/boxes${h}`])];
    const respuestas: unknown[] = [];
    for (const camino of caminos) respuestas.push((await obtener(camino)).cuerpo);
    return respuestas;
  };
  const lineas = archivoDelDia.trim().split('\n');
  let enOrden: Promise<unknown> | undefined;

  for (const semilla of SEMILLAS) {
    pruebaConBase(`semilla ${semilla}: misma cola, boxes y rechazos que en orden`, async (t) => {
      const recibir = async (orden: string[]) => {
        const servicio = await iniciarConBaseNueva(t);
        await servicio.enviar('/eventos/lote', orden.join('\n'));
        return consultar(servicio);
      };
      enOrden ??= recibir(lineas);
      assert.deepEqual(await recibir(mezclar(lineas, semilla)), await enOrden);
    });
  }
});
