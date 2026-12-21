import { esHora, FormatoInvalido, leerEvento } from './reglas/formato.ts';
import { horaDeChile } from './reloj.ts';
import type { Ruta } from './servidor.ts';
import type { Recepcion, Urgencia } from './urgencia.ts';

const ESTADO_HTTP: Record<Recepcion['resultado'], number> = {
  aceptado: 201,
  duplicado: 200,
  rechazado: 409,
};

function leerJson(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    throw new FormatoInvalido('no es JSON válido');
  }
}

type LineaRecibida = { linea: number } & (Recepcion | { resultado: 'invalido'; motivo: string });

/** Un evento por línea. Una línea inválida se informa y no detiene a las demás. */
async function recibirLote(urgencia: Urgencia, cuerpo: string) {
  const resultados: LineaRecibida[] = [];
  for (const [i, texto] of cuerpo.split('\n').entries()) {
    if (texto.trim() === '') continue;
    const linea = i + 1;
    try {
      resultados.push({ linea, ...(await urgencia.recibir(leerEvento(leerJson(texto)))) });
    } catch (error) {
      if (!(error instanceof FormatoInvalido)) throw error;
      resultados.push({ linea, resultado: 'invalido', motivo: error.message });
    }
  }
  if (resultados.length === 0) throw new FormatoInvalido('el archivo no tiene eventos');
  const contar = (resultado: LineaRecibida['resultado']) =>
    resultados.filter((r) => r.resultado === resultado).length;
  return {
    recibidos: resultados.length,
    aceptados: contar('aceptado'),
    duplicados: contar('duplicado'),
    rechazados: contar('rechazado'),
    invalidos: contar('invalido'),
    resultados,
  };
}

export function crearRutas(urgencia: Urgencia, ahora: () => string = horaDeChile): Ruta[] {
  /** Hora de la consulta; si no se indica, la actual (D2). */
  const horaDe = (consulta: URLSearchParams): string => {
    const hora = consulta.get('hora') ?? ahora();
    if (!esHora(hora)) throw new FormatoInvalido('hora: se espera AAAA-MM-DDTHH:MM');
    return hora;
  };
  return [
    {
      metodo: 'POST',
      ruta: /^\/eventos$/,
      atender: async ({ cuerpo }) => {
        const recepcion = await urgencia.recibir(leerEvento(leerJson(cuerpo)));
        return { estado: ESTADO_HTTP[recepcion.resultado], cuerpo: recepcion };
      },
    },
    {
      metodo: 'POST',
      ruta: /^\/eventos\/lote$/,
      atender: async ({ cuerpo }) => ({ estado: 200, cuerpo: await recibirLote(urgencia, cuerpo) }),
    },
    {
      metodo: 'GET',
      ruta: /^\/cola$/,
      atender: async ({ consulta }) => {
        const hora = horaDe(consulta);
        const personas = await urgencia.cola(hora);
        return { estado: 200, cuerpo: { hora, total: personas.length, personas } };
      },
    },
    {
      metodo: 'GET',
      ruta: /^\/boxes$/,
      atender: async ({ consulta }) => {
        const hora = horaDe(consulta);
        return { estado: 200, cuerpo: { hora, ...(await urgencia.boxes(hora)) } };
      },
    },
    {
      metodo: 'GET',
      ruta: /^\/metricas$/,
      atender: async ({ consulta }) => {
        const hora = horaDe(consulta);
        return { estado: 200, cuerpo: { hora, ...(await urgencia.metricas(hora)) } };
      },
    },
    {
      metodo: 'POST',
      ruta: /^\/asignaciones$/,
      atender: async () => {
        const asignacion = await urgencia.asignarSiguiente();
        if (!asignacion) return { estado: 404, cuerpo: { error: 'nadie_por_asignar' } };
        // 202: la solicitud quedó registrada y el box llegará después.
        const estado = { asignado: 201, pendiente: 202, solicitando: 202, sin_solicitar: 200 };
        return { estado: estado[asignacion.situacion_box], cuerpo: asignacion };
      },
    },
    {
      metodo: 'GET',
      ruta: /^\/alertas$/,
      atender: async () => ({ estado: 200, cuerpo: { alertas: await urgencia.alertas() } }),
    },
    {
      metodo: 'GET',
      ruta: /^\/rechazos$/,
      atender: async () => ({ estado: 200, cuerpo: { rechazos: await urgencia.rechazos() } }),
    },
    {
      metodo: 'GET',
      ruta: /^\/personas\/([A-Za-z0-9_-]+)$/,
      atender: async ({ parametro = '' }) => {
        const encontrada = await urgencia.persona(parametro);
        return encontrada
          ? { estado: 200, cuerpo: encontrada }
          : { estado: 404, cuerpo: { error: 'persona_no_encontrada' } };
      },
    },
  ];
}
