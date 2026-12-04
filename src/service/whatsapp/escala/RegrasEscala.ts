import { TipoDia } from "../../../interfaces/ITipos";
import { Rota } from "../../../models/Rota";
import { ehFimDeSemana } from "../calendario/CalendarioOperacional";

/** Vagas de plantão quando a madrugada cai num dia comum qualquer. */
export const LIMITE_PLANTAO_PADRAO = 4;
/** Vagas de plantão quando a madrugada cai numa segunda-feira comum. */
export const LIMITE_PLANTAO_SEGUNDA = 5;
const SEGUNDA_FEIRA = 1;

export type CategoriaEscala = "PLANTAO" | "ROTA" | "APOIO" | "BACKUP" | "LIVRE";

export function ehSegundaComum(dataMadrugada: Date, tipoDia: TipoDia): boolean {
  return dataMadrugada.getDay() === SEGUNDA_FEIRA && tipoDia === "DIA_COMUM";
}

export function limiteDePlantao(dataMadrugada: Date, tipoDia: TipoDia): number {
  return ehSegundaComum(dataMadrugada, tipoDia) ? LIMITE_PLANTAO_SEGUNDA : LIMITE_PLANTAO_PADRAO;
}

/** Tipo do dia quando não há marcação manual: fim de semana é dia livre. */
export function tipoDiaPadrao(data: Date): TipoDia {
  return ehFimDeSemana(data) ? "DIA_LIVRE" : "DIA_COMUM";
}

const numeroDaOrdem = (ordem?: string | null) => (ordem || "").replace(/[^0-9]/g, "");

/**
 * Ordenação usada na GERAÇÃO da escala: rotas com número primeiro (crescente),
 * depois as sem número em ordem alfabética.
 */
export function compararRotasParaEscala(a: Rota, b: Rota): number {
  const textoA = numeroDaOrdem(a.ordem);
  const textoB = numeroDaOrdem(b.ordem);
  const numA = textoA ? parseInt(textoA, 10) : NaN;
  const numB = textoB ? parseInt(textoB, 10) : NaN;

  if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
  if (!isNaN(numA)) return -1;
  if (!isNaN(numB)) return 1;
  return (a.ordem || "").localeCompare(b.ordem || "");
}

/** Ordenação usada nos ESPELHOS dos turnos: rota sem número conta como 0. */
export function compararRotasParaEspelho(a: Rota, b: Rota): number {
  const numA = parseInt(numeroDaOrdem(a.ordem), 10) || 0;
  const numB = parseInt(numeroDaOrdem(b.ordem), 10) || 0;
  return numA - numB;
}

/**
 * Em dia comum, o motorista que caiu na vaga do apoio vai para o fim das rotas,
 * e a fila anda uma posição a partir dali.
 */
export function moverApoioParaFimDasRotas<T>(fila: T[], indiceApoio: number, qtdMaxRotas: number): T[] {
  const resultado = [...fila];
  if (resultado.length <= indiceApoio) return resultado;
  const [apoio] = resultado.splice(indiceApoio, 1);
  const novaPosicao = Math.min(qtdMaxRotas, resultado.length);
  resultado.splice(novaPosicao, 0, apoio);
  return resultado;
}

export interface MetaEscalaMae {
  tipoDia: TipoDia;
  limitePlantao: number;
  posicaoDoApoio: number;
  qtdMaxRotasValidas: number;
}

/** Categoria de uma posição (1-based) da fila da escala mãe. */
export function categoriaNaEscalaMae(posicao: number, meta: MetaEscalaMae): CategoriaEscala {
  if (meta.tipoDia !== "DIA_COMUM") {
    return posicao <= meta.limitePlantao ? "PLANTAO" : "LIVRE";
  }
  if (posicao <= meta.limitePlantao) return "PLANTAO";
  if (posicao === meta.posicaoDoApoio) return "APOIO";
  if (posicao <= meta.qtdMaxRotasValidas) return "ROTA";
  return "BACKUP";
}
