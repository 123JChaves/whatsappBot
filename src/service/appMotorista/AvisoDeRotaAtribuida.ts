import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { Rota } from "../../models/Rota";
import { avisos } from "../corridas/AvisosDeCorrida";
import { dataIso, diaMes } from "../whatsapp/calendario/CalendarioOperacional";
import { textoDaRotaNoDia } from "./Bloquinho";

/**
 * Quando o ADMIN troca o responsável do dia (ou atribui uma rota liberada), o motorista
 * recebe no privado a lista da IDA da rota no dia: quem pediu (✅) e quem não pediu (❌).
 * Reorganizar/reatribuir a escala NÃO dispara: para mandar a todos, o admin usa
 * "Enviar blocos" (dispararBlocosDoDia). Fila de 5 s (devolutivas).
 */
export async function avisarRotaAtribuida(motoristaId: number, rotaId: number, dataViagem: Date, motivo: "ATRIBUIDA" | "DISPARO" = "ATRIBUIDA"): Promise<void> {
  const [motorista, rota] = await Promise.all([
    AppDataSource.getRepository(Motorista).findOneBy({ id: motoristaId }),
    AppDataSource.getRepository(Rota).findOneBy({ id: rotaId }),
  ]);
  if (!motorista || !rota) return;
  const mencoes: string[] = [];
  const lista = await textoDaRotaNoDia(motorista, rotaId, dataViagem, "IDA", mencoes);
  const turno = rota.tipo_rota === "ROTA_MADRUGADA" ? "madrugada" : "tarde";
  const texto = [
    `*Olá ${motorista.nome}!*`,
    "",
    motivo === "DISPARO"
      ? `Bloco atualizado da sua *${(rota.ordem || "").trim()}* (${turno} de ${diaMes(dataViagem)}). Solicitações da ida:`
      : `O administrador atribuiu a você a *${(rota.ordem || "").trim()}* (${turno} de ${diaMes(dataViagem)}). Solicitações da ida:`,
    "",
    lista,
  ].join("\n");
  avisos.paraPessoa(motorista, texto, mencoes);
  console.log(`📋 [${motivo === "DISPARO" ? "BLOCO ENVIADO" : "ROTA ATRIBUÍDA"}] ${motorista.nome} ← ${(rota.ordem || "").trim()} ${dataIso(dataViagem)}`);
}

/** Vários avisos (ex.: "Reatribuir rotas"): um por motorista e rota; falha de um não para os outros. */
export async function avisarRotasAtribuidas(
  atribuicoes: { motoristaId: number; rotaId: number; dataViagem: Date }[], motivo: "ATRIBUIDA" | "DISPARO" = "ATRIBUIDA",
): Promise<number> {
  let enviados = 0;
  for (const a of atribuicoes) {
    try { await avisarRotaAtribuida(a.motoristaId, a.rotaId, a.dataViagem, motivo); enviados++; }
    catch (erro) { console.error("❌ [ROTA ATRIBUÍDA] Falha ao avisar:", (erro as Error).message); }
  }
  return enviados;
}

export interface ResultadoDoDisparo {
  /** Blocos enfileirados (um por rota com responsável). */
  enviados: number;
  /** Rotas sem motorista no dia (nada enviado). */
  semResponsavel: string[];
}

/**
 * "Enviar blocos" (admin, Responsáveis do dia): manda para o privado de cada responsável o
 * bloco atualizado da ida de cada rota no dia de execução; com `tipo`, só da tarde ou só da
 * madrugada. Fila de 5 s entre um envio e outro.
 */
export async function dispararBlocosDoDia(dataExecucao: Date, tipo?: "ROTA_TARDE" | "ROTA_MADRUGADA"): Promise<ResultadoDoDisparo> {
  const { responsavelDoDiaService } = await import("../whatsapp/responsavel/ResponsavelDoDiaService");
  const rotas = (await responsavelDoDiaService.doDia(dataExecucao)).filter(r => !tipo || r.rota.tipo === tipo);
  const comMotorista = rotas.filter(r => r.responsavel);
  const enviados = await avisarRotasAtribuidas(
    comMotorista.map(r => ({ motoristaId: r.responsavel!.id, rotaId: r.rota.id, dataViagem: dataExecucao })), "DISPARO");
  return { enviados, semResponsavel: rotas.filter(r => !r.responsavel).map(r => (r.rota.ordem || "").trim()) };
}
