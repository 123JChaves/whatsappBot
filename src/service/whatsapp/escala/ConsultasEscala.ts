import { AppDataSource } from "../../../data-source";
import { ListaJoia } from "../../../models/ListaJoia";
import { OrdemJoinha } from "../../../models/OrdemJoinha";
import { Rota } from "../../../models/Rota";
import { DiasTipo } from "../../../models/DiasTipo";
import { SolicitacaoCorrida } from "../../../models/SolicitaçãoCorrida";
import { PeriodoRota, TipoDia } from "../../../interfaces/ITipos";
import { dataIso, intervaloDoDia } from "../calendario/CalendarioOperacional";
import { tipoDiaPadrao } from "./RegrasEscala";

/**
 * Consultas ao banco compartilhadas pela escala, pela fila e pelo bot.
 * Cada função mantém o mesmo filtro SQL usado antes da refatoração.
 */

/** Ordem oficial da fila: não penalizados primeiro, depois posição e hora do joinha. */
export const ORDEM_DA_FILA = { isPenalizado: "ASC", posicaoEfetiva: "ASC", horaDoJoinha: "ASC" } as const;

/** Lista de joinhas do dia, filtrando por intervalo (00:00–23:59). */
export async function buscarListaPorIntervaloDoDia(data: Date, maisRecente = false): Promise<ListaJoia | null> {
  const { inicio, fim } = intervaloDoDia(data);
  const consulta = AppDataSource.getRepository(ListaJoia).createQueryBuilder("lista")
    .where("lista.dia BETWEEN :inicio AND :fim", { inicio, fim });
  if (maisRecente) consulta.orderBy("lista.dia", "DESC");
  return consulta.getOne();
}

/** Lista de joinhas do dia, filtrando por DATE(dia) = "AAAA-MM-DD". */
export async function buscarListaPorDataIso(data: Date): Promise<ListaJoia | null> {
  return AppDataSource.getRepository(ListaJoia).createQueryBuilder("lista")
    .where("DATE(lista.dia) = :dataIso", { dataIso: dataIso(data) })
    .getOne();
}

export async function buscarFilaDaLista(listaId: number): Promise<OrdemJoinha[]> {
  return AppDataSource.getRepository(OrdemJoinha).find({
    where: { listaJoia: { id: listaId } },
    relations: ["motorista"],
    order: ORDEM_DA_FILA,
  });
}

/** Tipo do dia: marcação manual do admin ou, sem marcação, fim de semana = livre. */
export async function identificarTipoDia(data: Date): Promise<TipoDia> {
  const registroManual = await AppDataSource.getRepository(DiasTipo).createQueryBuilder("diasTipo")
    .where("DATE(diasTipo.data) = :dataIso", { dataIso: dataIso(data) })
    .getOne();
  return registroManual ? registroManual.tipo : tipoDiaPadrao(data);
}

/** Mesma regra, consultando a marcação manual por intervalo do dia. */
export async function identificarTipoDiaPorIntervalo(data: Date): Promise<TipoDia> {
  const { inicio, fim } = intervaloDoDia(data);
  const registroManual = await AppDataSource.getRepository(DiasTipo).createQueryBuilder("diasTipo")
    .where("diasTipo.data BETWEEN :inicio AND :fim", { inicio, fim })
    .getOne();
  return registroManual ? registroManual.tipo : tipoDiaPadrao(data);
}

/** Rotas do turno com passageiros, endereços e empresas, para os espelhos. */
export async function buscarRotasComPassageiros(periodo: PeriodoRota): Promise<Rota[]> {
  return AppDataSource.getRepository(Rota).find({
    where: { tipo_rota: periodo },
    relations: ["passageiros", "passageiros.endereco", "passageiros.endereco.bairro", "empresas"],
    order: { ordem: "ASC" },
  });
}

/** Rotas do turno ordenadas pelo número da ordem direto no MySQL. */
export async function buscarRotasOrdenadasNoBanco(periodo: PeriodoRota): Promise<Rota[]> {
  return AppDataSource.getRepository(Rota).createQueryBuilder("rota")
    .where("rota.tipo_rota = :periodo", { periodo })
    .orderBy("CAST(REGEXP_REPLACE(rota.ordem, '[^0-9]', '') AS UNSIGNED)", "ASC")
    .getMany();
}

/** IDs dos passageiros que pediram a viagem na data e no turno (corrida criada pelo admin sem pedido não conta). */
export async function passageirosQueConfirmaram(
  passageiroIds: number[],
  dataViagemIso: string,
  tipoTurno: "IDA" | "VOLTA",
): Promise<Set<number>> {
  if (passageiroIds.length === 0) return new Set();
  const solicitacoes = await AppDataSource.getRepository(SolicitacaoCorrida).createQueryBuilder("s")
    .select("s.passageiroId", "passageiroId")
    .where("s.passageiroId IN (:...ids)", { ids: passageiroIds })
    .andWhere("s.dataViagem = :dataViagemIso", { dataViagemIso })
    .andWhere("s.tipoTurno = :tipoTurno", { tipoTurno })
    .andWhere("s.criadaPeloAdmin = :criada", { criada: false })
    .getRawMany<{ passageiroId: number }>();
  return new Set(solicitacoes.map(s => Number(s.passageiroId)));
}
