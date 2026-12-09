import { AppDataSource } from "../../../data-source";
import { mencionar } from "../../../utils/whatsapp/Mencoes";
import { Passageiro } from "../../../models/Passageiro";
import { ehDesfechoDoAdmin, SolicitacaoCorrida } from "../../../models/SolicitaçãoCorrida";
import { CanaisEventos, eventBus } from "../../../infra/eventos/EventBus";
import { lidPuro } from "../../../utils/whatsapp/IdentificadoresWhatsApp";
import { anoMesDoDiaFuturo, dataIso, diaMes, hojeEmSaoPaulo } from "../calendario/CalendarioOperacional";
import { avisos } from "../../corridas/AvisosDeCorrida";
import { push } from "../../corridas/PushDosMotoristas";
import { tirarDasViagens } from "../../corridas/Viagens";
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
/** Resposta ao passageiro no grupo, com as menções. */
export interface RespostaAoPassageiro {
  texto: string;
  mencoes: string[];
}

export async function atenderPedido(pedido: PedidoDeCorrida, autorLid: string, grupo: string): Promise<RespostaAoPassageiro> {
  const passageiro = await buscarPassageiroAtivo(autorLid);
  if (!passageiro || !passageiro.rota) throw new PassageiroNaoEncontrado();
  await vincularLidSeAusente(passageiro, lidPuro(autorLid).trim());

  const data = dataDaViagem(pedido.dia);
  return pedido.operacao === "CONFIRMAR"
    ? confirmar(passageiro, pedido, data, grupo)
    : cancelar(passageiro, pedido, data);
}

async function confirmar(passageiro: Passageiro, pedido: PedidoDeCorrida, data: Date, grupo: string): Promise<RespostaAoPassageiro> {
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const chave = { passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno };
  const existente = await repositorio.findOneBy(chave);
  const pedidoAtual = { horarioDesejado: pedido.horario, grupoWhatsApp: grupo, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, naoCompareceu: false, criadaPeloAdmin: false };
  let id: number;
  if (existente) {
    // Pedido refeito: mantém a situação (disponível/assumida) e pede nova confirmação.
    // Se o admin tinha encerrado (Central / não atendida), o pedido novo volta a valer.
    await tirarDasViagens([existente.id]);
    const reaberto = ehDesfechoDoAdmin(existente.situacao)
      ? await corridaService.situacaoDoPedidoNovo(passageiro.rota?.id, data, pedido.tipoTurno, passageiro.id)
      : {};
    await repositorio.update({ id: existente.id }, { ...pedidoAtual, ...reaberto });
    id = existente.id;
  } else {
    // Rota liberada: o pedido fica disponível; rota assumida: já vai para quem assumiu.
    const inicial = await corridaService.situacaoDoPedidoNovo(passageiro.rota?.id, data, pedido.tipoTurno, passageiro.id);
    try {
      id = (await repositorio.insert({ ...chave, ...pedidoAtual, ...inicial })).identifiers[0].id;
    } catch (erro: any) {
      // Dois pedidos iguais chegando juntos: o segundo vira atualização do primeiro (chave única).
      const duplicado = erro?.code === "ER_DUP_ENTRY" || erro?.driverError?.code === "ER_DUP_ENTRY";
      const gravado = duplicado ? await repositorio.findOneBy(chave) : null;
      if (!gravado) throw erro;
      await repositorio.update({ id: gravado.id }, pedidoAtual);
      id = gravado.id;
    }
  }
  const corrida = await corridaService.buscar(id);

  const atual = await corridaService.motoristaDaCorrida(corrida);
  const chegada = pedido.horario ? ` (chegada às ${horarioParaTexto(pedido.horario)})` : "";
  if (atual) {
    avisos.paraPessoa(atual.motorista, avisoAoMotorista(atual.motorista.nome, corrida, "NOVA"));
    await push.paraMotorista(atual.motorista.id, { titulo: "🚐 Nova solicitação", corpo: `${passageiro.nome} · ${pedido.tipoTurno} ${diaMes(data)}${chegada}`, tela: "dia" });
  } else if (corrida.situacao === "DISPONIVEL") {
    // Pedido de passageiro não publica nada no grupo dos motoristas (a lista geral sai só
    // pelo horário agendado ou pelo admin): os motoristas são avisados só pelo push do app.
    await push.paraTodos({
      titulo: existente ? "ℹ️ Corrida disponível atualizada" : "🆓 Corrida disponível",
      corpo: `${passageiro.nome} · ${pedido.tipoTurno} ${diaMes(data)}${chegada}`,
      tela: "disponiveis",
    });
  }
  await eventBus.publicar(CanaisEventos.SOLICITACAO_CRIADA, {
    corridaId: corrida.id, passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno, horario: pedido.horario,
  });

  // Ainda não está confirmada: a confirmação sai no grupo quando o motorista confirma no app.
  const mencoes: string[] = [];
  return {
    texto: `*SOLICITAÇÃO*\n\nOlá ${mencionar(passageiro, mencoes)}, sua solicitação de *${pedido.tipoTurno}*, dia *${diaMes(data)}*, foi recebida! A confirmação sai aqui quando o motorista confirmar.`,
    mencoes,
  };
}

async function cancelar(passageiro: Passageiro, pedido: PedidoDeCorrida, data: Date): Promise<RespostaAoPassageiro> {
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const existente = await repositorio.findOneBy({ passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno });
  if (!existente) {
    const mencoes: string[] = [];
    return { texto: `*SOLICITAÇÃO*\n\nOlá ${mencionar(passageiro, mencoes)}, não há solicitação de *${pedido.tipoTurno}*, dia *${diaMes(data)}*, para cancelar.`, mencoes };
  }

  const corrida = await corridaService.buscar(existente.id);
  const atual = await corridaService.motoristaDaCorrida(corrida);
  await tirarDasViagens([corrida.id]);
  await repositorio.delete({ id: corrida.id });

  if (atual) {
    avisos.paraPessoa(atual.motorista, avisoAoMotorista(atual.motorista.nome, corrida, "CANCELADA"));
    await push.paraMotorista(atual.motorista.id, { titulo: "🗑️ Solicitação cancelada", corpo: `${passageiro.nome} · ${pedido.tipoTurno} ${diaMes(data)}`, tela: "dia" });
  }
  await eventBus.publicar(CanaisEventos.SOLICITACAO_CANCELADA, {
    corridaId: corrida.id, passageiroId: passageiro.id, dataViagem: dataIso(data), tipoTurno: pedido.tipoTurno,
  });

  const mencoes: string[] = [];
  return { texto: `*SOLICITAÇÃO*\n\nOlá ${mencionar(passageiro, mencoes)}, sua solicitação de *${pedido.tipoTurno}*, dia *${diaMes(data)}*, foi cancelada.`, mencoes };
}

/** Aviso no privado do motorista que atende a corrida. */
function avisoAoMotorista(nome: string, corrida: SolicitacaoCorrida, tipo: "NOVA" | "CANCELADA"): string {
  const rota = corrida.passageiro.rota;
  const [ano, mes, dia] = String(corrida.dataViagem).slice(0, 10).split("-").map(Number);
  const linhas = [
    ` *Olá ${nome}!*`,
    "",
    tipo === "NOVA" ? `Nova solicitação na sua rota *${(rota?.ordem || "").trim()}*:` : `Solicitação *cancelada* na sua rota *${(rota?.ordem || "").trim()}*:`,
    "",
    `*Passageiro:* ${corrida.passageiro.nome}`,
    `*Tipo de Corrida:* ${corrida.tipoTurno}`,
    `*Data:* ${diaMes(new Date(ano, mes - 1, dia))}`,
  ];
  if (corrida.horarioDesejado) {
    // Ida: o horário é a chegada ao trabalho; volta: a saída do trabalho.
    const rotulo = corrida.tipoTurno === "IDA" ? "Chegada ao Trabalho" : "Saída do Trabalho";
    linhas.push(`*${rotulo}:* ${horarioParaTexto(corrida.horarioDesejado)}`);
  }
  if (tipo === "NOVA") linhas.push("", "Confirme ou libere pelo *app dos motoristas*.");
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
