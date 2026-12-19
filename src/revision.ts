/**
 * Repite una tarea cada cierto tiempo (D3). La siguiente se programa cuando la
 * anterior termina, así nunca se superponen. Una falla se informa y no detiene
 * las siguientes. Con intervalo 0 no se ejecuta.
 */
export function repetir(tarea: () => Promise<void>, intervaloMs: number): { detener: () => void } {
  let temporizador: NodeJS.Timeout | undefined;
  let activa = intervaloMs > 0;

  const programar = () => {
    if (activa) temporizador = setTimeout(ejecutar, intervaloMs);
  };
  const ejecutar = async () => {
    try {
      await tarea();
    } catch (error) {
      console.error('Falló la revisión periódica:', error);
    }
    programar();
  };

  programar();
  return {
    detener: () => {
      activa = false;
      clearTimeout(temporizador);
    },
  };
}
