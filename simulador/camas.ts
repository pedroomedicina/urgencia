import { createServer, type Server } from 'node:http';
import { setTimeout as esperar } from 'node:timers/promises';

/** Sistema de camas ficticio, según `datos/sistema_camas_simulado.md`. */

const LATENCIA_MAXIMA_MS = 6000;
const PROBABILIDAD_DE_FALLA = 1 / 5;

/** S3: el error 503 puede ocurrir antes o después de asignar el box. */
type Falla = 'antes' | 'despues';
type Comportamiento = { latencia_ms: number; falla: Falla | null };
export type Asignacion = { paciente_id: string; clave: string; box: string };

export type Opciones = {
  boxes: string[];
  /** La misma semilla repite la misma secuencia de esperas y fallas. */
  semilla: number;
  /** Divide las esperas por 10. */
  rapido?: boolean;
};

/** Números al azar entre 0 y 1 que se repiten con la misma semilla (mulberry32). */
export function crearAzar(semilla: number): () => number {
  let estado = semilla;
  return () => {
    estado = (estado + 0x6d2b79f5) | 0;
    let t = Math.imul(estado ^ (estado >>> 15), 1 | estado);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function crearCamas({ boxes, semilla, rapido = false }: Opciones) {
  const azar = crearAzar(semilla);
  const libres = new Set(boxes);
  const porClave = new Map<string, Asignacion>();
  const guion: Partial<Comportamiento>[] = [];
  let caida: 'muda' | 'cortada' | null = null;
  let solicitudes = 0;

  function siguienteComportamiento(): Comportamiento {
    // Siempre se sacan tres números, para que un guion no altere la secuencia.
    const latencia = (azar() * LATENCIA_MAXIMA_MS) / (rapido ? 10 : 1);
    const falla = azar() < PROBABILIDAD_DE_FALLA;
    const momento: Falla = azar() < 0.5 ? 'antes' : 'despues';
    return { latencia_ms: latencia, falla: falla ? momento : null, ...guion.shift() };
  }

  /** Con una clave ya vista devuelve el mismo box. Sin boxes libres devuelve `null`. */
  function asignar(paciente_id: string, clave: string): Asignacion | null {
    const anterior = porClave.get(clave);
    if (anterior) return anterior;
    const [box] = libres;
    if (box === undefined) return null;
    libres.delete(box);
    const asignacion = { paciente_id, clave, box };
    porClave.set(clave, asignacion);
    return asignacion;
  }

  async function atender(metodo: string, camino: string, texto: string) {
    const esAsignar = metodo === 'POST' && camino === '/asignar';
    if (!esAsignar && !(metodo === 'GET' && camino === '/estado')) {
      return { estado: 404, cuerpo: { error: 'ruta_no_encontrada' } };
    }
    const { latencia_ms, falla } = siguienteComportamiento();
    await esperar(latencia_ms);
    const error = { estado: 503, cuerpo: { error: 'no_disponible' } };
    if (falla === 'antes') return error;
    if (!esAsignar) {
      return falla ? error : { estado: 200, cuerpo: { asignaciones: [...porClave.values()] } };
    }
    const { paciente_id, clave } = JSON.parse(texto) as Record<string, unknown>;
    if (typeof paciente_id !== 'string' || typeof clave !== 'string') {
      return { estado: 400, cuerpo: { error: 'faltan paciente_id o clave' } };
    }
    // Se asigna al final de la espera, aunque quien preguntó ya no esté escuchando.
    const asignacion = asignar(paciente_id, clave);
    if (falla) return error;
    // S2: el contrato no define esta respuesta.
    if (!asignacion) return { estado: 409, cuerpo: { error: 'sin_boxes' } };
    return { estado: 200, cuerpo: { paciente_id: asignacion.paciente_id, box: asignacion.box } };
  }

  const servidor: Server = createServer(async (req, res) => {
    solicitudes += 1;
    if (caida === 'cortada') req.socket.destroy();
    if (caida) return;
    let texto = '';
    let respuesta;
    try {
      for await (const parte of req) texto += parte;
      respuesta = await atender(req.method ?? '', req.url ?? '', texto);
    } catch {
      respuesta = { estado: 400, cuerpo: { error: 'solicitud_invalida' } };
    }
    res.writeHead(respuesta.estado, { 'content-type': 'application/json' });
    res.end(JSON.stringify(respuesta.cuerpo));
  });

  return {
    servidor,
    /** S1: control interno para las pruebas. No forma parte de la API de camas. */
    control: {
      /** Fija el comportamiento de las próximas solicitudes, en orden. */
      programar: (...pasos: Partial<Comportamiento>[]) => void guion.push(...pasos),
      /** `muda`: recibe la solicitud y nunca contesta. `cortada`: cierra la conexión. */
      caer: (modo: 'muda' | 'cortada' = 'muda') => void (caida = modo),
      volver: () => void (caida = null),
      /**
       * Deja el box disponible. La clave que lo recibió lo sigue recordando, como pide
       * el contrato: se debe usar solo después del egreso de quien lo ocupó.
       */
      liberar: (box: string) => void libres.add(box),
      asignaciones: (): Asignacion[] => [...porClave.values()],
      solicitudes: () => solicitudes,
    },
  };
}
