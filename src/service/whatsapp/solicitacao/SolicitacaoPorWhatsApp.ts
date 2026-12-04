import { AppDataSource } from "../../../data-source";
import { Passageiro } from "../../../models/Passageiro";
import { SolicitacaoCorrida } from "../../../models/SolicitaçãoCorrida";
import { CanaisEventos, eventBus } from "../../../infra/eventos/EventBus";
import { lidPuro } from "../../../utils/whatsapp/IdentificadoresWhatsApp";
import { anoMesDoDiaFuturo, dataIso, diaMes, hojeEmSaoPaulo } from "../calendario/CalendarioOperacional";
import { avisos } from "../../corridas/AvisosDeCorrida";
import { push } from "../../corridas/PushDosMotoristas";
import { corridaService } from "../../corridas/CorridaService";
import { horarioParaTexto, PedidoDeCorrida } from "../../corridas/LeituraDoPedido";

/**
 * Pedido de corrida do passageiro pelo WhatsApp (@solicitação / @cancelar).
 * Grava a corrida, responde ao passageiro e avisa o motorista que atende a rota no dia.
 */
export class PassageiroNaoEncontrado extends Error {
  constructor() {
    super("Seu perfil não foi localizado ou não possui uma rota ativa vinculada. Peça para o administrador cadastrar seu número.");
  }
}

/** Dia digitado pelo passageiro: se já passou neste mês, é do mês seguinte. */
export function dataDaViagem(dia: number, hoje: Date = hojeEmSaoPaulo()): Date {
  const { ano, mes } = anoMesDoDiaFuturo(dia, hoje);
  return new Date(ano, mes, dia);
}

/** Resposta para o grupo do passageiro (começa com *SOLICITAÇÃO* para o bot não reprocessar). */
export async function atenderPedido(pedido: PedidoDeCorrida, autorLid: string, grupo: string): Promise<string> {
  const passageiro = await buscarPassageiroAtivo(autorLid);
  if (!passageiro || !passageiro.rota) throw new PassageiroNaoEncontrado();
  await vincularLidSeAusente(passageiro, lidPuro(autorLid).trim());

  const data = dataDaViagem(pedido.dia);
  return pedido.operacao === "CONFIRMAR"
    ? confirmar(passageiro, pedido, data, grupo)
    : cancelar(passageiro, pedido, data);
}

async function confirmar(passageiro: Passageiro, pedido: PedidoDeCorrida, data: Date, grupo: string): Promise<string> {
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const chave = { passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno };
  const existente = await repositorio.findOneBy(chave);
  const pedidoAtual = { horarioDesejado: pedido.horario, grupoWhatsApp: grupo, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, naoCompareceu: false };
  let id: number;
  if (existente) {
    // Pedido refeito: mantém a situação (disponível/assumida) e pede nova confirmação.
    await repositorio.update({ id: existente.id }, pedidoAtual);
    id = existente.id;
  } else {
    // Rota liberada: o pedido fica disponível; rota assumida: já vai para quem assumiu.
    const inicial = await corridaService.situacaoDoPedidoNovo(passageiro.rota?.id, data, pedido.tipoTurno);
    id = (await repositorio.insert({ ...chave, ...pedidoAtual, ...inicial })).identifiers[0].id;
  }
  const corrida = await corridaService.buscar(id);

  const atual = await corridaService.motoristaDaCorrida(corrida);
  const chegada = pedido.horario ? ` (chegada às ${horarioParaTexto(pedido.horario)})` : "";
  if (atual) {
    avisos.paraPessoa(atual.motorista, avisoAoMotorista(atual.motorista.nome, corrida, "NOVA"));
    await push.paraMotorista(atual.motorista.id, { titulo: "🚐 Nova solicitação", corpo: `${passageiro.nome} · ${pedido.tipoTurno} ${diaMes(data)}${chegada}`, tela: "dia" });
  } else if (corrida.situacao === "DISPONIVEL" && existente) {
    avisos.paraOGrupoDosMotoristas(`ℹ️ A corrida disponível *#${corrida.id}* (${passageiro.nome}) foi atualizada: ${diaMes(data)}${chegada}.`);
  } else if (corrida.situacao === "DISPONIVEL") {
    await corridaService.anunciarDisponiveis([corrida], "pedido novo numa rota liberada");
  }
  await eventBus.publicar(CanaisEventos.SOLICITACAO_CRIADA, {
    corridaId: corrida.id, passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno, horario: pedido.horario,
  });

  const motorista = atual ? `\n🚐 Motorista: *${atual.motorista.nome}*` : "\n🚐 Motorista: a definir";
  return `*SOLICITAÇÃO*\n\n✅ Olá *${passageiro.nome}*, sua viagem de *${pedido.tipoTurno}* no dia *${diaMes(data)}*${chegada} foi *confirmada*!${motorista}`;
}

async function cancelar(passageiro: Passageiro, pedido: PedidoDeCorrida, data: Date): Promise<string> {
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const existente = await repositorio.findOneBy({ passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno });
  if (!existente) {
    return `*SOLICITAÇÃO*\n\nℹ️ Olá *${passageiro.nome}*, não há viagem de *${pedido.tipoTurno}* no dia *${diaMes(data)}* para cancelar.`;
  }

  const corrida = await corridaService.buscar(existente.id);
  const atual = await corridaService.motoristaDaCorrida(corrida);
  await repositorio.delete({ id: corrida.id });

  if (atual) {
    avisos.paraPessoa(atual.motorista, avisoAoMotorista(atual.motorista.nome, corrida, "CANCELADA"));
    await push.paraMotorista(atual.motorista.id, { titulo: "🗑️ Solicitação cancelada", corpo: `${passageiro.nome} · ${pedido.tipoTurno} ${diaMes(data)}`, tela: "dia" });
  }
  if (corrida.situacao === "DISPONIVEL") avisos.paraOGrupoDosMotoristas(`🗑️ A corrida disponível *#${corrida.id}* (${passageiro.nome}) foi cancelada pelo passageiro.`);
  await eventBus.publicar(CanaisEventos.SOLICITACAO_CANCELADA, {
    corridaId: corrida.id, passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno,
  });

  return `*SOLICITAÇÃO*\n\n🗑️ Olá *${passageiro.nome}*, sua viagem de *${pedido.tipoTurno}* no dia *${diaMes(data)}* foi *cancelada*.`;
}

/** Aviso no privado do motorista que atende a corrida. */
function avisoAoMotorista(nome: string, corrida: SolicitacaoCorrida, tipo: "NOVA" | "CANCELADA"): string {
  const rota = corrida.passageiro.rota;
  const [ano, mes, dia] = String(corrida.dataViagem).slice(0, 10).split("-").map(Number);
  const linhas = [
    `👋 *Olá ${nome}!*`,
    "",
    tipo === "NOVA" ? `Nova solicitação na sua rota *${(rota?.ordem || "").trim()}*:` : `Solicitação *cancelada* na sua rota *${(rota?.ordem || "").trim()}*:`,
    "",
    `👤 *Passageiro:* ${corrida.passageiro.nome}`,
    `🧭 *Turno:* ${corrida.tipoTurno}`,
    `📅 *Data:* ${diaMes(new Date(ano, mes - 1, dia))}`,
  ];
  if (corrida.horarioDesejado) linhas.push(`⏰ *Chegada no trabalho:* ${horarioParaTexto(corrida.horarioDesejado)}`);
  linhas.push(`🆔 *Corrida:* #${corrida.id}`);
  if (tipo === "NOVA") linhas.push("", "📲 Confirme ou libere pelo *app dos motoristas*.");
  return linhas.join("\n");
}

/** Busca pelo LID; se não achar, tenta pelo telefone (dígitos do identificador). */
async function buscarPassageiroAtivo(autorLid: string): Promise<Passageiro | null> {
  const lid = lidPuro(autorLid).trim();
  const telefone = autorLid.replace(/\D/g, "");
  return AppDataSource.getRepository(Passageiro).createQueryBuilder("p")
    .leftJoinAndSelect("p.rota", "rota")
    .leftJoinAndSelect("p.endereco", "endereco")
    .where("p.whatsAppLid = :lid AND p.ativo = true", { lid })
    .orWhere("p.telefoneWhatsApp = :telefone AND p.ativo = true", { telefone })
    .getOne();
}

/** Passageiro achado pelo telefone ganha o LID (só se ainda não tiver). */
async function vincularLidSeAusente(passageiro: Passageiro, lid: string): Promise<void> {
  if (passageiro.whatsAppLid) return;
  try {
    await AppDataSource.getRepository(Passageiro).createQueryBuilder()
      .update(Passageiro).set({ whatsAppLid: lid })
      .where("id = :id AND whatsAppLid IS NULL", { id: passageiro.id })
      .execute();
  } catch {
    console.warn("[LID PASSAGEIRO] Ignorado update automático por concorrência ou duplicidade.");
  }
}
