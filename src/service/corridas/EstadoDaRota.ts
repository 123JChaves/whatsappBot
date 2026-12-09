import { In } from "typeorm";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { ehDesfechoDoAdmin, SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { CanaisEventos, eventBus } from "../../infra/eventos/EventBus";
import { juntarNomes, plural } from "../../utils/texto/Plural";
import { dataIso, diaMes } from "../whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../whatsapp/responsavel/ResponsavelDoDiaService";
import { agruparParaOGrupo, corridaService, ErroDeCorrida, textoDeNovoMotorista } from "./CorridaService";
import { avisos, avisosNosGrupos } from "./AvisosDeCorrida";
import { push } from "./PushDosMotoristas";
import { tirarDasViagens } from "./Viagens";
import { rotaComPassageiros } from "../appMotorista/Bloquinho";

/**
 * Admin, em Responsáveis do dia → Estado da rota: vê com quem está cada passageiro da rota
 * (e quem foi compilado nela vindo de outra rota) e pode
 *  - DESFAZER a atribuição (um passageiro ou todas da rota): a corrida volta para a rota dele;
 *  - TIRAR o passageiro do motorista: a corrida fica disponível (ou some, se o admin a criou sem pedido).
 */

/** Com quem está o passageiro agora. */
export type SituacaoNoDia =
  | "SEM_PEDIDO"     // não pediu corrida no dia
  | "RESPONSAVEL"    // segue o responsável da rota
  | "ATRIBUIDA"      // o admin entregou a outro motorista (avulsa ou compilada)
  | "ASSUMIDA"       // outro motorista assumiu pelo app (split)
  | "DISPONIVEL"     // liberada, esperando motorista
  | "ENCERRADA";     // Central / não atendida

export interface PassageiroNoEstado {
  passageiroId: number;
  nome: string;
  endereco: string;
  rota: string;
  situacao: SituacaoNoDia;
  pediuIda: boolean;
  pediuVolta: boolean;
  criadaPeloAdmin: boolean;
  motorista: { id: number; nome: string } | null;
  /** Atribuída pelo admin: compilada na rota (ordem) ou avulsa. */
  compiladaNa: string | null;
  avulsa: boolean;
}

export interface EstadoDaRota {
  rota: { id: number; ordem: string; nome: string; tipo: string };
  responsavel: { id: number; nome: string } | null;
  passageiros: PassageiroNoEstado[];
  /** Passageiros de outras rotas que o admin compilou nesta rota. */
  compiladosNela: PassageiroNoEstado[];
}

const RELACOES = ["passageiro", "passageiro.rota", "passageiro.endereco", "motorista", "viagem"];
const enderecoDe = (p: { endereco?: { nome?: string; numero?: string | number | null } | null }) =>
  p.endereco?.nome ? `${p.endereco.nome}${p.endereco.numero ? `, ${p.endereco.numero}` : ""}` : "Endereço não cadastrado";

/** Situação do passageiro a partir das corridas do dia. Puro, para os testes. */
export function situacaoNoDia(corridas: Pick<SolicitacaoCorrida, "situacao" | "atribuidaPeloAdmin">[]): SituacaoNoDia {
  const validas = corridas.filter(c => !ehDesfechoDoAdmin(c.situacao));
  if (corridas.length === 0) return "SEM_PEDIDO";
  if (validas.length === 0) return "ENCERRADA";
  if (validas.some(c => c.atribuidaPeloAdmin)) return "ATRIBUIDA";
  if (validas.some(c => c.situacao === "ASSUMIDA")) return "ASSUMIDA";
  if (validas.every(c => c.situacao === "DISPONIVEL")) return "DISPONIVEL";
  return "RESPONSAVEL";
}

async function descrever(passageiro: SolicitacaoCorrida["passageiro"], corridas: SolicitacaoCorrida[], ordens: Map<number, string>): Promise<PassageiroNoEstado> {
  const validas = corridas.filter(c => !ehDesfechoDoAdmin(c.situacao));
  const principal = validas.find(c => c.tipoTurno === "IDA") || validas[0];
  const atual = principal ? await corridaService.motoristaDaCorrida(principal) : null;
  const pediu = (turno: "IDA" | "VOLTA") => validas.some(c => c.tipoTurno === turno && !c.criadaPeloAdmin);
  return {
    passageiroId: passageiro.id,
    nome: passageiro.nome,
    endereco: enderecoDe(passageiro),
    rota: (passageiro.rota?.ordem || "").trim(),
    situacao: situacaoNoDia(corridas),
    pediuIda: pediu("IDA"),
    pediuVolta: pediu("VOLTA"),
    criadaPeloAdmin: validas.some(c => c.criadaPeloAdmin),
    motorista: atual ? { id: atual.motorista.id, nome: atual.motorista.nome } : null,
    compiladaNa: principal?.compiladaNaRotaId ? ordens.get(principal.compiladaNaRotaId) ?? `rota ${principal.compiladaNaRotaId}` : null,
    avulsa: !!principal?.atribuidaPeloAdmin && !principal.compiladaNaRotaId,
  };
}

export async function estadoDaRota(rotaId: number, dataViagem: Date): Promise<EstadoDaRota> {
  const rota = await rotaComPassageiros(rotaId);
  const iso = dataIso(dataViagem);
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const ids = (rota.passageiros || []).map(p => p.id);
  const [daRota, compiladas, responsavel] = await Promise.all([
    ids.length ? repositorio.find({ where: { passageiroId: In(ids), dataViagem: iso }, relations: RELACOES }) : Promise.resolve([]),
    repositorio.find({ where: { compiladaNaRotaId: rotaId, dataViagem: iso }, relations: RELACOES }),
    responsavelDoDiaService.daRota(rotaId, dataViagem),
  ]);
  const ordens = new Map<number, string>([[rota.id, (rota.ordem || "").trim()]]);
  for (const c of daRota) if (c.compiladaNaRotaId && !ordens.has(c.compiladaNaRotaId)) {
    const destino = await rotaComPassageiros(c.compiladaNaRotaId).catch(() => null);
    if (destino) ordens.set(destino.id, (destino.ordem || "").trim());
  }

  const passageiros: PassageiroNoEstado[] = [];
  for (const p of [...(rota.passageiros || [])].sort((a, b) => (a.ordem_na_rota || 0) - (b.ordem_na_rota || 0))) {
    const corridas = daRota.filter(c => c.passageiroId === p.id);
    passageiros.push(await descrever(Object.assign(p, { rota }), corridas, ordens));
  }
  const compiladosNela: PassageiroNoEstado[] = [];
  for (const passageiroId of [...new Set(compiladas.filter(c => !ids.includes(c.passageiroId)).map(c => c.passageiroId))]) {
    const corridas = compiladas.filter(c => c.passageiroId === passageiroId);
    compiladosNela.push(await descrever(corridas[0].passageiro, corridas, ordens));
  }
  return {
    rota: { id: rota.id, ordem: rota.ordem, nome: rota.nome, tipo: rota.tipo_rota },
    responsavel: responsavel ? { id: responsavel.motorista.id, nome: responsavel.motorista.nome } : null,
    passageiros,
    compiladosNela,
  };
}

/** Avisa no privado quem perdeu os passageiros (e um push). */
async function avisarQuemPerdeu(perdas: Map<number, { motorista: Motorista; nomes: string[] }>, dataViagem: Date, acao: string): Promise<void> {
  for (const { motorista, nomes } of perdas.values()) {
    avisos.paraPessoa(motorista, `*Olá ${motorista.nome}!*\n\nO administrador ${acao} ${juntarNomes(nomes.map(n => `*${n}*`))} (${diaMes(dataViagem)}). ${plural(nomes.length, "Essa corrida não é", "Essas corridas não são")} mais sua.`);
    await push.paraMotorista(motorista.id, { titulo: plural(nomes.length, "Corrida retirada de você", "Corridas retiradas de você"), corpo: `${juntarNomes(nomes)} · ${diaMes(dataViagem)}`, tela: "dia" });
  }
}

async function quemEstaCom(corridas: SolicitacaoCorrida[]): Promise<Map<number, { motorista: Motorista; nomes: string[] }>> {
  const mapa = new Map<number, { motorista: Motorista; nomes: string[] }>();
  for (const c of corridas) {
    const atual = await corridaService.motoristaDaCorrida(c);
    if (!atual) continue;
    const item = mapa.get(atual.motorista.id) ?? { motorista: atual.motorista, nomes: [] };
    if (!item.nomes.includes(c.passageiro.nome)) item.nomes.push(c.passageiro.nome);
    mapa.set(atual.motorista.id, item);
  }
  return mapa;
}

/**
 * Desfaz a atribuição do admin: sem `passageiroIds`, todas as atribuições dos passageiros da
 * rota (e dos compilados nela). A corrida volta para a rota do passageiro (responsável do dia,
 * ou disponível/assumida se a rota foi liberada). Corrida que o admin criou sem pedido é apagada.
 */
export async function desfazerAtribuicoes(rotaId: number, dataViagem: Date, passageiroIds?: number[]): Promise<number> {
  const iso = dataIso(dataViagem);
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  let alvo = passageiroIds;
  if (!alvo || alvo.length === 0) {
    const estado = await estadoDaRota(rotaId, dataViagem);
    alvo = [...estado.passageiros, ...estado.compiladosNela].filter(p => p.situacao === "ATRIBUIDA").map(p => p.passageiroId);
  }
  if (alvo.length === 0) throw new ErroDeCorrida("Não há atribuição do administrador para desfazer nesta rota.");
  const corridas = (await repositorio.find({ where: { passageiroId: In(alvo), dataViagem: iso }, relations: RELACOES }))
    .filter(c => c.atribuidaPeloAdmin && !ehDesfechoDoAdmin(c.situacao));
  if (corridas.length === 0) throw new ErroDeCorrida("Esse passageiro não foi atribuído pelo administrador.");

  const perdas = await quemEstaCom(corridas);
  await tirarDasViagens(corridas.map(c => c.id));
  const apagar = corridas.filter(c => c.criadaPeloAdmin);
  if (apagar.length) await repositorio.delete({ id: In(apagar.map(c => c.id)) });
  const voltam = corridas.filter(c => !c.criadaPeloAdmin);
  for (const c of voltam) {
    const deVolta = await corridaService.situacaoDoPedidoNovo(c.passageiro?.rota?.id, dataViagem, c.tipoTurno);
    await repositorio.update({ id: c.id }, {
      ...deVolta, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null,
      compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false,
    });
  }
  await avisarQuemPerdeu(perdas, dataViagem, "desfez a atribuição de");

  // Passageiros: quem passa a fazer a corrida (o responsável da rota dele), no grupo em que pediram.
  const atualizadas = voltam.length ? await repositorio.find({ where: { id: In(voltam.map(c => c.id)) }, relations: RELACOES }) : [];
  const nosGrupos = avisosNosGrupos(false);
  for (const grupo of agruparParaOGrupo(atualizadas)) {
    const atual = await corridaService.motoristaDaCorrida(grupo[0]);
    if (atual) nosGrupos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeNovoMotorista(grupo, atual.motorista.nome));
  }
  console.log(`↩️ [ATRIBUIÇÃO DESFEITA] ${juntarNomes([...new Set(corridas.map(c => c.passageiro.nome))])} (${iso})`);
  await eventBus.publicar(CanaisEventos.CORRIDA_ASSUMIDA, { corridas: voltam.map(c => c.id), motoristaId: null });
  return new Set(corridas.map(c => c.passageiroId)).size;
}

/**
 * Tira o passageiro do motorista que está com ele (seja da rota, assumida ou atribuída):
 * a corrida fica disponível para os outros motoristas. Corrida criada pelo admin sem pedido é apagada.
 */
export async function tirarPassageiro(passageiroId: number, dataViagem: Date, admin?: string): Promise<void> {
  const iso = dataIso(dataViagem);
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const corridas = (await repositorio.find({ where: { passageiroId, dataViagem: iso }, relations: RELACOES }))
    .filter(c => !ehDesfechoDoAdmin(c.situacao) && c.situacao !== "DISPONIVEL");
  if (corridas.length === 0) throw new ErroDeCorrida("O passageiro não está com nenhum motorista neste dia.");
  const perdas = await quemEstaCom(corridas);
  const criadas = corridas.filter(c => c.criadaPeloAdmin);
  if (criadas.length) {
    await tirarDasViagens(criadas.map(c => c.id));
    await repositorio.delete({ id: In(criadas.map(c => c.id)) });
  }
  const pedidas = corridas.filter(c => !c.criadaPeloAdmin);
  if (pedidas.length) await corridaService.liberar(pedidas.map(c => c.id), { tipo: "ADMIN", nome: admin });
  await avisarQuemPerdeu(perdas, dataViagem, "tirou de você");
}
