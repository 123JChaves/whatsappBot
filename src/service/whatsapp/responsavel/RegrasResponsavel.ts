import { PeriodoRota } from "../../../interfaces/ITipos";
import { adicionarDias } from "../calendario/CalendarioOperacional";

/**
 * Regras puras para descobrir de qual escala sai o motorista de uma rota num dia de execução.
 *
 * Ordem de prioridade:
 *  1. troca manual do admin para a rota naquele dia;
 *  2. escala rotativa (se ligada);
 *  3. escala por joinhas (se ligada).
 */
export type OrigemDoResponsavel = "MANUAL" | "ROTATIVA" | "JOINHA";

export function ordemDeConsulta(sistemas: { JOINHA: boolean; ROTATIVA: boolean }): OrigemDoResponsavel[] {
  const ordem: OrigemDoResponsavel[] = ["MANUAL"];
  if (sistemas.ROTATIVA) ordem.push("ROTATIVA");
  if (sistemas.JOINHA) ordem.push("JOINHA");
  return ordem;
}

/** Rotativa: a escala publicada no dia D cobre a tarde de D e a madrugada de D+1. */
export function publicacaoDaRotativa(periodo: PeriodoRota, execucao: Date): Date {
  return adicionarDias(execucao, periodo === "ROTA_MADRUGADA" ? -1 : 0);
}

/** Joinha: a lista do dia X cobre a tarde de X+1 e a madrugada de X+2. */
export function listaDoJoinha(periodo: PeriodoRota, execucao: Date): Date {
  return adicionarDias(execucao, periodo === "ROTA_MADRUGADA" ? -2 : -1);
}
