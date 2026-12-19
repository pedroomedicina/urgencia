import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { FormatoInvalido } from './reglas/formato.ts';

export type Peticion = {
  /** Texto capturado por la ruta, por ejemplo el código de la persona. */
  parametro: string | undefined;
  consulta: URLSearchParams;
  cuerpo: string;
};

export type Ruta = {
  metodo: 'GET' | 'POST';
  ruta: RegExp;
  atender: (peticion: Peticion) => Promise<{ estado: number; cuerpo: unknown }>;
};

export type Dependencias = {
  /** Falla si la base de datos no responde. */
  comprobarBase: () => Promise<void>;
  rutas?: Ruta[];
};

const CUERPO_MAXIMO = 10 * 1024 * 1024;

class CuerpoExcesivo extends Error {}

async function leerCuerpo(req: IncomingMessage): Promise<string> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const parte of req as AsyncIterable<Buffer>) {
    total += parte.length;
    if (total > CUERPO_MAXIMO) throw new CuerpoExcesivo();
    partes.push(parte);
  }
  return Buffer.concat(partes).toString('utf8');
}

function responder(res: ServerResponse, estado: number, cuerpo: unknown): void {
  res.writeHead(estado, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(cuerpo));
}

function responderError(res: ServerResponse, error: unknown): void {
  if (error instanceof FormatoInvalido) {
    responder(res, 400, { error: 'formato_invalido', detalle: error.message });
  } else if (error instanceof CuerpoExcesivo) {
    responder(res, 413, { error: 'cuerpo_excesivo' });
  } else {
    console.error('Error al atender la solicitud:', error);
    responder(res, 500, { error: 'error_interno' });
  }
}

export function crearServidor({ comprobarBase, rutas = [] }: Dependencias): Server {
  return createServer(async (req, res) => {
    const [camino = '', consulta] = (req.url ?? '').split('?', 2);
    if (req.method === 'GET' && camino === '/salud') {
      try {
        await comprobarBase();
        responder(res, 200, { servicio: 'ok', base: 'ok' });
      } catch (error) {
        console.error('La base de datos no responde:', error);
        responder(res, 503, { servicio: 'ok', base: 'no_responde' });
      }
      return;
    }
    const ruta = rutas.find((r) => r.metodo === req.method && r.ruta.test(camino));
    if (!ruta) {
      responder(res, 404, { error: 'ruta_no_encontrada' });
      return;
    }
    try {
      const { estado, cuerpo } = await ruta.atender({
        parametro: ruta.ruta.exec(camino)?.[1],
        consulta: new URLSearchParams(consulta),
        cuerpo: await leerCuerpo(req),
      });
      responder(res, estado, cuerpo);
    } catch (error) {
      responderError(res, error);
    }
  });
}
