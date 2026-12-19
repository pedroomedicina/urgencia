import { createServer, type Server, type ServerResponse } from 'node:http';

export type Dependencias = {
  /** Falla si la base de datos no responde. */
  comprobarBase: () => Promise<void>;
};

function responder(res: ServerResponse, estado: number, cuerpo: unknown): void {
  res.writeHead(estado, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(cuerpo));
}

export function crearServidor({ comprobarBase }: Dependencias): Server {
  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/salud') {
      try {
        await comprobarBase();
        responder(res, 200, { servicio: 'ok', base: 'ok' });
      } catch (error) {
        console.error('La base de datos no responde:', error);
        responder(res, 503, { servicio: 'ok', base: 'no_responde' });
      }
      return;
    }
    responder(res, 404, { error: 'ruta_no_encontrada' });
  });
}
