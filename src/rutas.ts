import { FormatoInvalido, leerEvento } from './reglas/formato.ts';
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

export function crearRutas(urgencia: Urgencia): Ruta[] {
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
  ];
}
