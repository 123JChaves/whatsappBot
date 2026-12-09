import { In } from "typeorm";
import { AppDataSource } from "../../../data-source";
import { Motorista } from "../../../models/Motorista";
import { Rota } from "../../../models/Rota";
import { RotaLiberadaDia } from "../../../models/RotaLiberadaDia";
import { SolicitacaoCorrida } from "../../../models/SolicitaçãoCorrida";
import { dataIso, diaMesAno, nomeDoDiaDaSemana } from "../calendario/CalendarioOperacional";
import { buscarRotasComPassageiros } from "../escala/ConsultasEscala";
import { iconeDaRota, iconesDasEmpresas, identificacaoDoMotorista, linhaDaRota, ordenarPorEmbarque, SEM_MOTORISTA } from "../escala/EspelhoTurno";
import { compararRotasParaEspelho } from "../escala/RegrasEscala";
import { responsavelDoDiaService } from "../responsavel/ResponsavelDoDiaService";

/**
 * Lista geral das rotas de um turno (tarde ou madrugada) para o dia de execução.
 * Uma mensagem só, que reage aos pedidos de IDA: todo passageiro começa ❌ e vira ✅ quando pede a ida.
 * Publicada no grupo dos motoristas (10h00 tarde, 16h00 madrugada, ou pelo admin).
 */
export type PeriodoDaLista = "ROTA_TARDE" | "ROTA_MADRUGADA";
export type Turno = "IDA" | "VOLTA";

export interface ListaGeral {
  texto: string;
  mencoes: string[];
}

/** Corrida do passageiro no dia e turno: situação no split e quem atende. */
export interface MarcaDoPassageiro {
  pediu: boolean;
  /** Corrida que saiu da rota: disponível ou com outro motorista. */
  observacao: string;
}

export interface RotaDaLista {
  rota: Rota;
  motorista: Motorista | null;
  /** Rota toda liberada e ainda sem quem assuma. */
  liberada: boolean;
}

const HORARIO_PADRAO: Record<PeriodoDaLista, string> = { ROTA_TARDE: "18h00", ROTA_MADRUGADA: "04h00" };

export function cabecalhoDaLista(periodo: PeriodoDaLista, execucao: Date): string {
  const madrugada = periodo === "ROTA_MADRUGADA";
  return [
    `${madrugada ? "🌌" : "🌅"} *Atendimento do turno da ${madrugada ? "madrugada" : "tarde"}:*`,
    `📅 *Execução:* ${nomeDoDiaDaSemana(execucao)} (${diaMesAno(execucao)})`,
  ].join("\n");
}

/** Texto de uma lista (ida ou volta). Puro, para os testes. */
export function textoDaLista(
  periodo: PeriodoDaLista,
  execucao: Date,
  rotas: RotaDaLista[],
  marcas: Map<number, MarcaDoPassageiro>,
  mencoes: string[],
): string {
  const icones = iconesDasEmpresas(rotas.map(r => r.rota));
  const blocos = rotas.map(({ rota, motorista, liberada }) => {
    const quem = liberada ? "🆓 _(rota liberada)_" : motorista ? identificacaoDoMotorista(motorista, mencoes) : SEM_MOTORISTA;
    const linha = linhaDaRota(rota, rota.horario || HORARIO_PADRAO[periodo], quem, "", iconeDaRota(rota, icones)); // 🔸/🔹 por empresa, sem o 📌
    const passageiros = ordenarPorEmbarque(rota.passageiros || []);
    const linhas = passageiros.length === 0
      ? ["_(Sem passageiros vinculados)_"]
      : passageiros.map((p, i) => {
          const endereco = `${p.endereco?.nome || "Endereço não cadastrado"}${p.endereco?.numero ? `, ${p.endereco.numero}` : ""}`;
          const marca = marcas.get(p.id);
          return `${i + 1}️⃣ ${p.nome} - ${endereco}${marca?.pediu ? "✅" : "❌"}${marca?.observacao ? ` ${marca.observacao}` : ""}`;
        });
    return `${linha}\n\n${linhas.join("\n")}`;
  });
  return `${cabecalhoDaLista(periodo, execucao)}\n\n${blocos.join("\n\n")}`;
}

async function rotasDoPeriodo(periodo: PeriodoDaLista): Promise<Rota[]> {
  const rotas = (await buscarRotasComPassageiros(periodo)).sort(compararRotasParaEspelho);
  for (const rota of rotas) rota.passageiros = (rota.passageiros || []).filter(p => p.ativo !== false);
  return rotas;
}

/** Motorista de cada rota no dia e turno: rota liberada/assumida tem prioridade sobre o responsável do dia. */
async function motoristasDasRotas(rotas: Rota[], execucao: Date, tipoTurno: Turno): Promise<RotaDaLista[]> {
  const liberadas = await AppDataSource.getRepository(RotaLiberadaDia).find({
    where: { dataViagem: dataIso(execucao), tipoTurno }, relations: ["assumidaPor"],
  });
  const resultado: RotaDaLista[] = [];
  for (const rota of rotas) {
    const liberada = liberadas.find(l => l.rotaId === rota.id);
    if (liberada?.situacao === "ASSUMIDA" && liberada.assumidaPor) resultado.push({ rota, motorista: liberada.assumidaPor, liberada: false });
    else if (liberada?.situacao === "LIBERADA") resultado.push({ rota, motorista: null, liberada: true });
    else resultado.push({ rota, motorista: (await responsavelDoDiaService.daRota(rota.id, execucao))?.motorista ?? null, liberada: false });
  }
  return resultado;
}

async function marcasDoDia(rotas: Rota[], execucao: Date, tipoTurno: Turno): Promise<Map<number, MarcaDoPassageiro>> {
  const ids = rotas.flatMap(r => (r.passageiros || []).map(p => p.id));
  const marcas = new Map<number, MarcaDoPassageiro>();
  if (ids.length === 0) return marcas;
  const corridas = await AppDataSource.getRepository(SolicitacaoCorrida).find({
    where: { passageiroId: In(ids), dataViagem: dataIso(execucao), tipoTurno }, relations: ["motorista"],
  });
  for (const c of corridas) marcas.set(c.passageiroId, marcaDaCorrida(c));
  return marcas;
}

/**
 * ✅ só para quem PEDIU: corrida criada pelo admin para quem não pediu (atribuição sem
 * solicitação) e quem não estava no local ficam ❌. Puro, para os testes.
 */
export function marcaDaCorrida(
  c: Pick<SolicitacaoCorrida, "situacao" | "naoCompareceu" | "criadaPeloAdmin"> & { motorista?: { nome: string } | null },
): MarcaDoPassageiro {
  if (c.situacao === "NAO_ATENDIDA") return { pediu: false, observacao: "🚫 não atendida" };
  const observacao = c.situacao === "DISPONIVEL" ? "🆓"
    : c.situacao === "ASSUMIDA" && c.motorista ? `🔁 ${c.motorista.nome}`
    : c.situacao === "ATENDIDA_CENTRAL" ? "🏢 Central" : "";
  return { pediu: !c.naoCompareceu && !c.criadaPeloAdmin, observacao };
}

/** Dia de execução padrão: tarde = hoje; madrugada = amanhã (publicada na véspera). */
export function execucaoPadrao(periodo: PeriodoDaLista, hoje: Date): Date {
  const dia = new Date(hoje);
  if (periodo === "ROTA_MADRUGADA") dia.setDate(dia.getDate() + 1);
  return dia;
}

/** A lista do turno (uma mensagem, ✅ = pediu a ida); vazio quando não há rotas cadastradas no turno. */
export async function listasGerais(periodo: PeriodoDaLista, execucao: Date): Promise<ListaGeral[]> {
  const rotas = await rotasDoPeriodo(periodo);
  if (rotas.length === 0) return [];
  const mencoes: string[] = [];
  const [comMotoristas, marcas] = await Promise.all([motoristasDasRotas(rotas, execucao, "IDA"), marcasDoDia(rotas, execucao, "IDA")]);
  const texto = textoDaLista(periodo, execucao, comMotoristas, marcas, mencoes);
  return [{ texto, mencoes: [...new Set(mencoes)] }];
}
