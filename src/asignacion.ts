import type pg from 'pg';
import { enTransaccion } from './base.ts';
import type { Camas, Reserva, RespuestaCamas } from './camas.ts';
import { leerPanorama, type Panorama } from './lectura.ts';
import { calcularBoxes, SIN_SOLICITAR, type MotivoPendiente, type SituacionBox } from './reglas/boxes.ts';
import type { EnCola } from './reglas/cola.ts';

export type Asignacion = { paciente_id: string } & SituacionBox;

type Nueva = Partial<SituacionBox> & Pick<SituacionBox, 'situacion_box'>;

/** Agrega un cambio de situación al historial. La situación vigente es la última. */
async function anotar(
  conexion: pg.PoolClient,
  hora: string,
  id: string,
  anterior: SituacionBox,
  nueva: Nueva,
  motivo: string,
): Promise<Asignacion> {
  await conexion.query(
    `INSERT INTO cambios (tipo, paciente_id, hora, anterior, nuevo, motivo, box)
     VALUES ('box', $1, $2, $3, $4, $5, $6)`,
    [id, hora, anterior.situacion_box, nueva.situacion_box, motivo, nueva.box ?? null],
  );
  return { paciente_id: id, ...SIN_SOLICITAR, ...nueva };
}

/** Deja a la persona pendiente y alerta, salvo que ya lo estuviera por el mismo motivo (D9). */
async function dejarPendiente(
  conexion: pg.PoolClient,
  hora: string,
  id: string,
  anterior: SituacionBox,
  motivo: MotivoPendiente,
  detalle: string,
): Promise<Asignacion> {
  if (anterior.motivo_pendiente === motivo) return { paciente_id: id, ...anterior };
  await conexion.query(
    `INSERT INTO alertas (tipo, paciente_id, hora, detalle) VALUES ('pendiente_de_box', $1, $2, $3)`,
    [id, hora, `${motivo}: ${detalle}`],
  );
  const nueva = { situacion_box: 'pendiente', motivo_pendiente: motivo } as const;
  return anotar(conexion, hora, id, anterior, nueva, motivo);
}

/** D13: camas mantiene un box para alguien que ya fue atendido en otro. Alerta una vez. */
async function avisarReservaSinUso(
  conexion: pg.PoolClient,
  { personas }: Panorama,
  hora: string,
  { paciente_id, box }: Reserva,
): Promise<void> {
  const persona = personas.get(paciente_id);
  if (!persona || !('inicio' in persona) || persona.box === box) return;
  await conexion.query(
    `INSERT INTO alertas (tipo, paciente_id, hora, detalle)
     VALUES ('reserva_sin_uso', $1, $2, $3) ON CONFLICT DO NOTHING`,
    [paciente_id, hora, `camas mantiene reservado ${box}, pero se atendió en ${persona.box}`],
  );
}

/**
 * Guarda lo que respondió camas. Mientras se esperaba la respuesta pudieron llegar
 * eventos, así que antes se revisa de nuevo a la persona y al box.
 */
async function resolver(
  conexion: pg.PoolClient,
  hora: string,
  id: string,
  respuesta: RespuestaCamas,
): Promise<Asignacion> {
  const panorama = await leerPanorama(conexion, hora);
  const anterior = panorama.situaciones.get(id) ?? SIN_SOLICITAR;
  if (anterior.situacion_box === 'asignado') return { paciente_id: id, ...anterior };

  if (panorama.personas.get(id)?.estado !== 'en_espera') {
    if (respuesta.tipo === 'box') {
      await avisarReservaSinUso(conexion, panorama, hora, { paciente_id: id, box: respuesta.box });
    }
    const motivo = 'dejó de esperar antes de tener box';
    return anotar(conexion, hora, id, anterior, SIN_SOLICITAR, motivo);
  }

  switch (respuesta.tipo) {
    case 'box': {
      const { box } = respuesta;
      const ocupante = calcularBoxes(panorama.personas, panorama.situaciones).ocupados.get(box);
      if (ocupante) {
        // D11: camas no sabe qué boxes están ocupados (S1).
        const detalle = `camas entregó ${box}, ocupado por ${ocupante.paciente_id}`;
        return dejarPendiente(conexion, hora, id, anterior, 'box_ocupado', detalle);
      }
      const nueva = { situacion_box: 'asignado', box } as const;
      return anotar(conexion, hora, id, anterior, nueva, `camas entregó ${box}`);
    }
    case 'sin_boxes':
      return dejarPendiente(conexion, hora, id, anterior, 'sin_boxes', 'camas no tiene boxes libres');
    case 'no_responde':
      // D9: una falla no desmiente el motivo que camas ya había confirmado.
      if (anterior.situacion_box === 'pendiente') return { paciente_id: id, ...anterior };
      return dejarPendiente(conexion, hora, id, anterior, 'camas_no_responde', 'se agotaron los intentos');
  }
}

/**
 * D12: si alguien inició atención en un box asignado a una persona que espera, vale
 * el inicio de atención y esa persona queda pendiente.
 */
export async function retirarBoxesOcupados(conexion: pg.PoolClient, hora: string): Promise<void> {
  const { rowCount } = await conexion.query(
    `SELECT 1 FROM cambios WHERE tipo = 'box' AND nuevo = 'asignado' LIMIT 1`,
  );
  if (rowCount === 0) return;
  const { personas, situaciones, cola } = await leerPanorama(conexion, hora);
  const { ocupados } = calcularBoxes(personas, situaciones);
  for (const persona of cola) {
    const ocupante = persona.box ? ocupados.get(persona.box) : undefined;
    if (!ocupante || ocupante.paciente_id === persona.paciente_id) continue;
    const detalle = `${ocupante.paciente_id} inició atención en ${ocupante.box}`;
    await dejarPendiente(conexion, hora, persona.paciente_id, persona, 'box_ocupado', detalle);
  }
}

/**
 * Solicitudes de box. La llamada a camas puede tardar 9 segundos y siempre ocurre
 * fuera de la transacción, para no detener la recepción de eventos.
 */
export function crearAsignacion(base: pg.Pool, camas: Camas, ahora: () => string) {
  /** Personas cuya solicitud está en curso en este proceso. */
  const enCurso = new Set<string>();

  /** Pide box a camas y guarda juntos el resultado y su número de intentos. */
  async function solicitar(id: string): Promise<{ respuesta: RespuestaCamas; asignacion: Asignacion }> {
    let intentos = 0;
    const respuesta = await camas.asignar(id, () => (intentos += 1));
    const asignacion = await enTransaccion(base, async (conexion) => {
      const hora = ahora();
      await conexion.query(
        `INSERT INTO solicitudes_camas (paciente_id, hora, intentos, resultado) VALUES ($1, $2, $3, $4)`,
        [id, hora, intentos, respuesta.tipo],
      );
      return resolver(conexion, hora, id, respuesta);
    });
    return { respuesta, asignacion };
  }

  /** Una solicitud que nadie espera: quedó a medias al detenerse el servicio. */
  const interrumpida = (p: EnCola) =>
    p.situacion_box === 'solicitando' && !enCurso.has(p.paciente_id);

  /** Asigna las reservas que camas ya tenía (D13) y pide box para los demás (D8). */
  async function reintentar(reservas: Reserva[]): Promise<void> {
    const sinReserva = await enTransaccion(base, async (conexion) => {
      const hora = ahora();
      const panorama = await leerPanorama(conexion, hora);
      const porOrden = panorama.cola
        .filter((p) => p.situacion_box === 'pendiente' || interrumpida(p))
        .map((p) => p.paciente_id);
      for (const id of porOrden) {
        const reserva = reservas.find((r) => r.paciente_id === id);
        if (reserva) await resolver(conexion, hora, id, { tipo: 'box', box: reserva.box });
      }
      for (const reserva of reservas) {
        await avisarReservaSinUso(conexion, panorama, hora, reserva);
      }
      return porOrden.filter((id) => !reservas.some((r) => r.paciente_id === id));
    });

    for (const id of sinReserva) {
      const { respuesta } = await solicitar(id);
      if (respuesta.tipo === 'no_responde') return;
    }
  }

  return {
    /** Pide un box para la primera persona de la cola sin solicitud (D5). */
    async asignarSiguiente(): Promise<Asignacion | null> {
      let id: string | undefined;
      try {
        await enTransaccion(base, async (conexion) => {
          const hora = ahora();
          const { cola } = await leerPanorama(conexion, hora);
          const persona = cola.find((p) => p.situacion_box === 'sin_solicitar');
          if (!persona) return;
          id = persona.paciente_id;
          enCurso.add(id);
          const nueva = { situacion_box: 'solicitando' } as const;
          await anotar(conexion, hora, id, persona, nueva, 'solicitud del jefe de turno');
        });
        return id === undefined ? null : (await solicitar(id)).asignacion;
      } finally {
        if (id !== undefined) enCurso.delete(id);
      }
    },

    /**
     * Compara las reservas de camas con lo guardado (D13) y reintenta a los
     * pendientes por orden de la cola, hasta que camas deje de responder (D8). Puede
     * tardar minutos: cada paso usa la hora de ese momento, para ver los eventos nuevos.
     */
    async atenderPendientes(): Promise<void> {
      const reservas = await camas.reservas();
      if (reservas) await reintentar(reservas);

      // Al final, para no alertar por quien ya tenía box o lo acaba de recibir.
      await enTransaccion(base, async (conexion) => {
        const hora = ahora();
        for (const p of (await leerPanorama(conexion, hora)).cola.filter(interrumpida)) {
          const detalle = 'la solicitud se interrumpió';
          await dejarPendiente(conexion, hora, p.paciente_id, p, 'camas_no_responde', detalle);
        }
      });
    },
  };
}
