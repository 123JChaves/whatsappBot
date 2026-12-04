/**
 * Renumeração da fila de joinhas depois de inserir ou remover um motorista,
 * mantendo congelado quem está na vaga do apoio. Função pura (altera os itens recebidos).
 */

export interface ItemDaFila {
  posicao: number;
  posicaoEfetiva: number | null;
}

/** Sem vaga de apoio congelada (dia livre). */
export const SEM_APOIO_FIXO = -1;

/**
 * @param posicaoApoioFixa vaga do apoio (ou SEM_APOIO_FIXO)
 * @param moverOApoio      true quando a operação é justamente mover alguém para a vaga do apoio
 */
export function renumerarPreservandoApoio<T extends ItemDaFila>(
  fila: T[],
  posicaoApoioFixa: number,
  moverOApoio = false,
): T[] {
  let proximaPosicao = 1;

  for (const item of fila) {
    if (proximaPosicao === posicaoApoioFixa) proximaPosicao++;
    if (item.posicaoEfetiva === posicaoApoioFixa && !moverOApoio) continue;

    item.posicaoEfetiva = proximaPosicao;
    item.posicao = proximaPosicao;
    proximaPosicao++;
  }
  return fila;
}

/** Renumeração simples 1..N, sem apoio congelado. */
export function renumerarSequencialmente<T extends ItemDaFila>(fila: T[]): T[] {
  fila.forEach((item, i) => {
    item.posicaoEfetiva = i + 1;
    item.posicao = i + 1;
  });
  return fila;
}

/** Vaga do apoio congelada na fila: só existe em dia comum. */
export function posicaoApoioCongelada(tipoDia: string, qtdMaxRotasValidas: number): number {
  return tipoDia === "DIA_COMUM" ? qtdMaxRotasValidas + 1 : SEM_APOIO_FIXO;
}
