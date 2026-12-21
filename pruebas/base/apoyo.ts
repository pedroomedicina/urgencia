import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import pg from 'pg';
import { abrirBase, prepararBase } from '../../src/base.ts';
import type { Camas } from '../../src/camas.ts';
import { horaDeChile } from '../../src/reloj.ts';
import { crearRutas } from '../../src/rutas.ts';
import { crearServidor } from '../../src/servidor.ts';
import { crearUrgencia } from '../../src/urgencia.ts';

const urlBase = process.env['DATABASE_URL'];

/** Prueba que necesita Postgres. Sin `DATABASE_URL` se omite y queda informada. */
export function pruebaConBase(nombre: string, tarea: (t: TestContext) => Promise<void>): void {
  test(nombre, { skip: urlBase ? false : 'requiere Postgres' }, tarea);
}

async function administrar(orden: string): Promise<void> {
  const cliente = new pg.Client({ connectionString: urlBase });
  await cliente.connect();
  try {
    await cliente.query(orden);
  } finally {
    await cliente.end();
  }
}

/** Para las pruebas que no usan camas: responde, pero no tiene boxes. */
const CAMAS_SIN_BOXES: Camas = {
  asignar: async () => ({ tipo: 'sin_boxes' }),
  reservas: async () => [],
};

/** Inicia el servicio completo sobre esa base, como lo hace `principal.ts`. */
async function iniciar(url: string, ahora: () => string, camas: Camas) {
  const base = abrirBase(url);
  await prepararBase(base);
  const urgencia = crearUrgencia(base, camas, ahora);
  const servidor = crearServidor({ comprobarBase: async () => {}, rutas: crearRutas(urgencia, ahora) });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const origen = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;

  const pedir = async (camino: string, opciones?: RequestInit) => {
    const respuesta = await fetch(origen + camino, opciones);
    // El contenido se revisa en cada prueba.
    return { estado: respuesta.status, cuerpo: (await respuesta.json()) as any };
  };
  return {
    base,
    urgencia,
    obtener: (camino: string) => pedir(camino),
    enviar: (camino: string, cuerpo: unknown) =>
      pedir(camino, {
        method: 'POST',
        body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
      }),
    detener: async () => {
      servidor.closeAllConnections();
      servidor.close();
      await base.end();
    },
  };
}

/**
 * Crea una base vacía solo para esta prueba. Al terminar detiene los servicios
 * iniciados y después la elimina.
 */
export async function crearEntorno(t: TestContext) {
  const nombre = `prueba_${randomBytes(6).toString('hex')}`;
  const url = new URL(urlBase ?? '');
  url.pathname = `/${nombre}`;
  await administrar(`CREATE DATABASE ${nombre}`);
  const activos = new Set<Awaited<ReturnType<typeof iniciar>>>();
  const detener = async (servicio: Awaited<ReturnType<typeof iniciar>>) => {
    activos.delete(servicio);
    await servicio.detener();
  };
  t.after(async () => {
    for (const servicio of activos) await detener(servicio);
    await administrar(`DROP DATABASE ${nombre}`);
  });
  return {
    iniciar: async (ahora: () => string = horaDeChile, camas: Camas = CAMAS_SIN_BOXES) => {
      const servicio = await iniciar(url.href, ahora, camas);
      activos.add(servicio);
      return servicio;
    },
    detener,
  };
}

export async function iniciarConBaseNueva(t: TestContext, ahora?: () => string) {
  return (await crearEntorno(t)).iniciar(ahora);
}
