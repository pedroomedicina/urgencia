/** Conector con el sistema de camas (R5). */

const ESPERA_MAXIMA_MS = 3000;
/** El primer intento más 2 reintentos. */
const INTENTOS = 3;

export type RespuestaCamas =
  | { tipo: 'box'; box: string }
  | { tipo: 'sin_boxes' }
  | { tipo: 'no_responde' };

export type Reserva = { paciente_id: string; box: string };

export type Camas = {
  /** Avisa cada intento, para poder contar los reintentos. */
  asignar: (paciente_id: string, alIntentar?: () => void) => Promise<RespuestaCamas>;
  /** Reservas hechas por camas; `null` si no responde. */
  reservas: () => Promise<Reserva[] | null>;
};

/** D7: una clave por persona, igual en todos los intentos. */
function claveDe(paciente_id: string): string {
  return `urgencia-${paciente_id}`;
}

function esReserva(dato: unknown): dato is Reserva {
  const { paciente_id, box } = (dato ?? {}) as Record<string, unknown>;
  return typeof paciente_id === 'string' && typeof box === 'string' && box !== '';
}

export function conectarCamas(url: string, esperaMaximaMs = ESPERA_MAXIMA_MS): Camas {
  /**
   * Repite la solicitud hasta que `leer` entienda la respuesta. Un error de red,
   * una espera agotada o una respuesta inesperada cuentan como intento fallido.
   */
  async function intentar<T>(
    camino: string,
    opciones: RequestInit,
    leer: (estado: number, texto: string) => T | null,
    alIntentar?: () => void,
  ): Promise<T | null> {
    for (let intento = 1; intento <= INTENTOS; intento += 1) {
      alIntentar?.();
      let falla: string;
      try {
        // El límite cubre la respuesta completa, no solo su inicio.
        const signal = AbortSignal.timeout(esperaMaximaMs);
        const respuesta = await fetch(url + camino, { ...opciones, signal });
        const leida = leer(respuesta.status, await respuesta.text());
        if (leida !== null) return leida;
        falla = `respuesta HTTP ${respuesta.status}`;
      } catch (error) {
        falla = error instanceof Error ? error.message : String(error);
      }
      console.warn(`Camas ${camino}: falló el intento ${intento} de ${INTENTOS} (${falla})`);
    }
    return null;
  }

  return {
    async asignar(paciente_id, alIntentar) {
      const respuesta = await intentar<RespuestaCamas>(
        '/asignar',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ paciente_id, clave: claveDe(paciente_id) }),
        },
        (estado, texto) => {
          // S2: no quedan boxes. Es una respuesta válida: repetirla no ayuda.
          if (estado === 409) return { tipo: 'sin_boxes' };
          if (estado !== 200) return null;
          const dato: unknown = JSON.parse(texto);
          // Un box para otra persona no se acepta.
          if (!esReserva(dato) || dato.paciente_id !== paciente_id) return null;
          return { tipo: 'box', box: dato.box };
        },
        alIntentar,
      );
      return respuesta ?? { tipo: 'no_responde' };
    },

    reservas() {
      return intentar('/estado', {}, (estado, texto) => {
        if (estado !== 200) return null;
        const { asignaciones } = JSON.parse(texto) as { asignaciones?: unknown };
        return Array.isArray(asignaciones) && asignaciones.every(esReserva) ? asignaciones : null;
      });
    },
  };
}
