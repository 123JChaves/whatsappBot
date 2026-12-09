import { AppDataSource } from "../../data-source";
import { BloquinhoEnviado } from "../../models/BloquinhoEnviado";
import { Motorista } from "../../models/Motorista";
import { Passageiro } from "../../models/Passageiro";
import { Rota } from "../../models/Rota";
import { ehDesfechoDoAdmin, SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { avisos } from "../corridas/AvisosDeCorrida";
import { ErroDeCorrida, Turno } from "../corridas/CorridaService";
import { viagensDaRota } from "../corridas/Viagens";
import { Viagem } from "../../models/Viagem";
import { horarioParaTexto } from "../corridas/LeituraDoPedido";
import { dataIso, diaMesAno, hojeEmSaoPaulo, nomeDoDiaDaSemana } from "../whatsapp/calendario/CalendarioOperacional";
import { blocoDaRota, iconeDaRota, identificacaoDoMotorista, linhaDaRota, ordenarPorEmbarque } from "../whatsapp/escala/EspelhoTurno";

/**
 * Bloquinho de atendimento de uma rota (ida ou volta), no formato do espelho do turno.
 *  - Rota numa viagem só: todos os passageiros da rota; ✅ pediu, ❌ não pediu ou não estava no local.
 *  - Rota dividida em viagens: um bloquinho por viagem, só com os passageiros dela.
 *  - Viagem compilada (corridas de rotas diferentes): passageiros separados por horário, com a rota de cada um.
 * O motorista pede o envio no privado dele, no máximo ENVIOS_POR_DIA vezes por viagem e por dia.
 */
export const ENVIOS_POR_DIA = 2;

export interface PassageiroDoBloquinho {
  passageiroId: number;
  nome: string;
  endereco: string;
  /** Corrida pedida (null = não pediu). */
  corridaId: number | null;
  /** Pediu, mas o motorista marcou que não estava no local. */
  naoCompareceu: boolean;
  /** ✅ no bloquinho. */
  marcado: boolean;
  /** Viagem compilada: rota de origem e horário (embarque ou chegada) do passageiro. */
  rota?: string | null;
  horario?: string | null;
}

export interface Bloquinho {
  rota: { id: number; ordem: string; nome: string; horario: string; tipo: string };
  dataViagem: string;
  tipoTurno: Turno;
  /** Viagem deste bloquinho (1 quando a rota não foi dividida). */
  numeroViagem: number;
  /** Viagens da rota no dia e turno (mais de uma = rota dividida). */
  viagens: { numero: number; passageiros: number }[];
  passageiros: PassageiroDoBloquinho[];
  enviosHoje: number;
  enviosPorDia: number;
  /** Viagem com corridas de mais de uma rota. */
  compilada?: boolean;
  viagemId?: number;
}

export async function rotaComPassageiros(rotaId: number): Promise<Rota> {
  const rota = await AppDataSource.getRepository(Rota).findOne({
    where: { id: rotaId },
    relations: ["passageiros", "passageiros.endereco", "empresas"],
  });
  if (!rota) throw new ErroDeCorrida("Rota não encontrada.");
  rota.passageiros = (rota.passageiros || []).filter(p => p.ativo !== false);
  return rota;
}

async function enviosDeHoje(motoristaId: number, rotaId: number, dataViagem: string, tipoTurno: Turno, numeroViagem: number): Promise<number> {
  return AppDataSource.getRepository(BloquinhoEnviado).count({
    where: { motoristaId, diaDoEnvio: dataIso(hojeEmSaoPaulo()), rotaId, dataViagem, tipoTurno, numeroViagem },
  });
}

function enderecoDe(p: Passageiro): string {
  const nome = p.endereco?.nome || "Endereço não cadastrado";
  return p.endereco?.numero ? `${nome}, ${p.endereco.numero}` : nome;
}

/** Passageiros da rota com a marcação do dia e do turno. */
export function montarPassageiros(passageiros: Passageiro[], corridas: (Pick<SolicitacaoCorrida, "id" | "passageiroId" | "naoCompareceu"> & { criadaPeloAdmin?: boolean })[]): PassageiroDoBloquinho[] {
  return ordenarPorEmbarque(passageiros).map(p => {
    const corrida = corridas.find(c => c.passageiroId === p.id) || null;
    const naoCompareceu = !!corrida?.naoCompareceu;
    // Corrida criada pelo admin (o passageiro não pediu) sai sem ✅.
    return { passageiroId: p.id, nome: p.nome, endereco: enderecoDe(p), corridaId: corrida?.id ?? null, naoCompareceu, marcado: !!corrida && !naoCompareceu && !corrida.criadaPeloAdmin };
  });
}

/** Texto do bloquinho (formato do atendimento do turno; a viagem aparece quando a rota foi dividida). */
export function textoDoBloquinho(
  rota: Rota, dataViagem: Date, tipoTurno: Turno, motorista: Motorista, marcados: Set<number>, mencoes: string[], viagem?: number,
): string {
  const madrugada = rota.tipo_rota === "ROTA_MADRUGADA";
  const daViagem = viagem ? ` · Viagem ${viagem}` : "";
  const cabecalho = `${madrugada ? "🌌" : "🌅"} *Atendimento do turno da ${madrugada ? "madrugada" : "tarde"} — ${tipoTurno === "IDA" ? "Ida" : "Volta"}${daViagem}:*`;
  const execucao = `📅 *Execução:* ${nomeDoDiaDaSemana(dataViagem)} (${diaMesAno(dataViagem)})`;
  const linha = linhaDaRota(rota, rota.horario || (madrugada ? "04h00" : "18h00"), identificacaoDoMotorista(motorista, mencoes), "", iconeDaRota(rota));
  return `${cabecalho}\n${execucao}\n\n${blocoDaRota(linha, rota.passageiros || [], marcados)}`.trim();
}

/** Monta o bloquinho; com a rota dividida, só os passageiros da viagem escolhida. */
async function montar(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno, numeroViagem = 1): Promise<{ dados: Bloquinho; rota: Rota; dividida: boolean }> {
  const rota = await rotaComPassageiros(rotaId);
  const iso = dataIso(dataViagem);
  // Corridas que o admin encerrou (Central / não atendida) não contam para o motorista.
  const corridas = (await AppDataSource.getRepository(SolicitacaoCorrida).find({ where: { dataViagem: iso, tipoTurno } }))
    .filter(c => !ehDesfechoDoAdmin(c.situacao));
  const viagens = await viagensDaRota(motorista.id, rotaId, iso, tipoTurno);
  const dividida = viagens.length > 1;

  // Bloco da rota para ele: sem quem foi para outro motorista, com os compilados pelo admin na posição.
  let passageirosDaLista = (await blocoDaRotaNoDia(motorista, rotaId, dataViagem, tipoTurno)).passageiros;
  rota.passageiros = passageirosDaLista;
  let corridasDaLista = corridas;
  if (dividida) {
    const viagem = viagens.find(v => v.numero === numeroViagem);
    if (!viagem) throw new ErroDeCorrida(`A rota não tem a viagem ${numeroViagem} neste dia.`);
    corridasDaLista = corridas.filter(c => c.viagemId === viagem.id);
    const ids = new Set(corridasDaLista.map(c => c.passageiroId));
    passageirosDaLista = passageirosDaLista.filter(p => ids.has(p.id));
    rota.passageiros = passageirosDaLista;
  }
  const numero = dividida ? numeroViagem : 1;
  const dados: Bloquinho = {
    rota: { id: rota.id, ordem: rota.ordem, nome: rota.nome, horario: rota.horario, tipo: rota.tipo_rota },
    dataViagem: iso,
    tipoTurno,
    numeroViagem: numero,
    viagens: viagens.map(v => ({ numero: v.numero, passageiros: corridas.filter(c => c.viagemId === v.id).length })),
    passageiros: montarPassageiros(passageirosDaLista, corridasDaLista),
    enviosHoje: await enviosDeHoje(motorista.id, rotaId, iso, tipoTurno, numero),
    enviosPorDia: ENVIOS_POR_DIA,
  };
  return { dados, rota, dividida };
}

/**
 * Passageiros do bloco da rota para o motorista: os da rota (menos os que estão com outro
 * motorista ou disponíveis) e, nas posições escolhidas pelo admin, os passageiros de outras
 * rotas compilados nela. Puro, para os testes; o resultado sai com ordem_na_rota 1, 2, 3...
 */
export function passageirosDoBloco(
  daRota: Passageiro[],
  compilados: { passageiro: Passageiro; posicao: number | null }[],
  foraDoBloco: Set<number> = new Set(),
): Passageiro[] {
  const lista = ordenarPorEmbarque(daRota).filter(p => !foraDoBloco.has(p.id));
  const emOrdem = [...compilados].sort((a, b) => (a.posicao ?? Number.MAX_SAFE_INTEGER) - (b.posicao ?? Number.MAX_SAFE_INTEGER));
  for (const { passageiro, posicao } of emOrdem) {
    if (lista.some(p => p.id === passageiro.id)) continue;
    const indice = Math.min(Math.max((posicao ?? lista.length + 1) - 1, 0), lista.length);
    lista.splice(indice, 0, passageiro);
  }
  return lista.map((p, i) => Object.assign(Object.create(Object.getPrototypeOf(p)), p, { ordem_na_rota: i + 1 }));
}

/** Corridas do dia/turno que valem para o bloco (sem as encerradas pelo admin). */
async function corridasDoTurno(dataViagem: Date, tipoTurno: Turno): Promise<SolicitacaoCorrida[]> {
  return (await AppDataSource.getRepository(SolicitacaoCorrida).find({
    where: { dataViagem: dataIso(dataViagem), tipoTurno }, relations: ["passageiro", "passageiro.endereco", "passageiro.rota"],
  })).filter(c => !ehDesfechoDoAdmin(c.situacao));
}

/** Bloco da rota para o motorista, com os compilados nas posições (e a rota de origem no nome). */
export async function blocoDaRotaNoDia(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno): Promise<{ rota: Rota; passageiros: Passageiro[]; marcados: Set<number> }> {
  const rota = await rotaComPassageiros(rotaId);
  const corridas = await corridasDoTurno(dataViagem, tipoTurno);
  const daRota = new Set((rota.passageiros || []).map(p => p.id));
  // Passageiro da rota que foi para outro motorista (ou está disponível) sai do bloco dele.
  const foraDoBloco = new Set(corridas
    .filter(c => daRota.has(c.passageiroId) && (c.situacao === "DISPONIVEL" || (c.situacao === "ASSUMIDA" && c.motoristaId !== motorista.id)))
    .map(c => c.passageiroId));
  const compilados = corridas
    .filter(c => c.compiladaNaRotaId === rotaId && c.motoristaId === motorista.id && !daRota.has(c.passageiroId) && c.passageiro)
    .map(c => ({
      passageiro: Object.assign(Object.create(Object.getPrototypeOf(c.passageiro)), c.passageiro, { nome: `${c.passageiro.nome} (${(c.passageiro.rota?.ordem || "outra rota").trim()})` }) as Passageiro,
      posicao: c.posicaoNaRota,
    }));
  const passageiros = passageirosDoBloco(rota.passageiros || [], compilados, foraDoBloco);
  const pediram = new Set(corridas.filter(c => !c.naoCompareceu && !c.criadaPeloAdmin).map(c => c.passageiroId));
  return { rota, passageiros, marcados: new Set(passageiros.filter(p => pediram.has(p.id)).map(p => p.id)) };
}

/**
 * Lista da rota inteira no dia e turno, no formato do bloquinho (✅ pediu, ❌ não pediu),
 * com os passageiros compilados pelo admin, sem dividir por viagem e sem gastar os envios
 * do dia. Usada no aviso de rota atribuída e nos comandos @ida_tarde / @volta_madrugada...
 */
export async function textoDaRotaNoDia(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno, mencoes: string[]): Promise<string> {
  const { rota, passageiros, marcados } = await blocoDaRotaNoDia(motorista, rotaId, dataViagem, tipoTurno);
  rota.passageiros = passageiros;
  return textoDoBloquinho(rota, dataViagem, tipoTurno, motorista, marcados, mencoes);
}

/** Bloco só com as corridas avulsas (destacadas da rota de origem e atribuídas ao motorista). */
export async function textoDasCorridasAvulsas(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno, passageiroIds: number[], mencoes: string[]): Promise<string> {
  const rota = await rotaComPassageiros(rotaId);
  const ids = new Set(passageiroIds);
  rota.passageiros = (rota.passageiros || []).filter(p => ids.has(p.id));
  const corridas = await corridasDoTurno(dataViagem, tipoTurno);
  const marcados = new Set(corridas.filter(c => ids.has(c.passageiroId) && !c.naoCompareceu && !c.criadaPeloAdmin).map(c => c.passageiroId));
  return `*Corrida avulsa*\n${textoDoBloquinho(rota, dataViagem, tipoTurno, motorista, marcados, mencoes)}`;
}

export async function bloquinho(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno, numeroViagem = 1): Promise<Bloquinho> {
  return (await montar(motorista, rotaId, dataViagem, tipoTurno, numeroViagem)).dados;
}

/** Manda o bloquinho no privado do motorista (pela fila de 20 s). */
export async function enviarBloquinho(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno, numeroViagem = 1): Promise<Bloquinho> {
  const { dados, rota, dividida } = await montar(motorista, rotaId, dataViagem, tipoTurno, numeroViagem);
  if (dados.enviosHoje >= ENVIOS_POR_DIA) {
    throw new ErroDeCorrida(`Você já usou os ${ENVIOS_POR_DIA} envios de hoje deste bloquinho${dividida ? ` (viagem ${dados.numeroViagem})` : ""}.`);
  }
  const mencoes: string[] = [];
  const marcados = new Set(dados.passageiros.filter(p => p.marcado).map(p => p.passageiroId));
  const texto = textoDoBloquinho(rota, dataViagem, tipoTurno, motorista, marcados, mencoes, dividida ? dados.numeroViagem : undefined);
  avisos.paraPessoa(motorista, texto, mencoes);
  await AppDataSource.getRepository(BloquinhoEnviado).insert({
    motoristaId: motorista.id, diaDoEnvio: dataIso(hojeEmSaoPaulo()), rotaId, dataViagem: dados.dataViagem, tipoTurno, numeroViagem: dados.numeroViagem,
  });
  return { ...dados, enviosHoje: dados.enviosHoje + 1 };
}

// ---------------- viagem compilada (corridas de rotas diferentes) ----------------

type CorridaDaViagem = SolicitacaoCorrida;

/** Horário que separa as corridas no bloquinho compilado: o embarque, ou a chegada pedida. */
function horarioDaCorrida(c: Pick<SolicitacaoCorrida, "horarioEmbarque" | "horarioDesejado">): string {
  if (c.horarioEmbarque) return horarioParaTexto(c.horarioEmbarque);
  if (c.horarioDesejado) return `chegada ${horarioParaTexto(c.horarioDesejado)}`;
  return "sem horário";
}

/** Texto do bloquinho compilado: passageiros separados por horário, com a rota de cada um. Puro, para os testes. */
export function textoDoBloquinhoCompilado(
  madrugada: boolean, dataViagem: Date, tipoTurno: Turno, numero: number, motorista: Motorista,
  corridas: CorridaDaViagem[], mencoes: string[],
): string {
  const linhas = [
    `${madrugada ? "🌌" : "🌅"} *Atendimento do turno da ${madrugada ? "madrugada" : "tarde"} — ${tipoTurno === "IDA" ? "Ida" : "Volta"} · Viagem ${numero} (compilada):*`,
    `📅 *Execução:* ${nomeDoDiaDaSemana(dataViagem)} (${diaMesAno(dataViagem)})`,
    `🚐 *Motorista:* ${identificacaoDoMotorista(motorista, mencoes)}`,
  ];
  const ordenadas = [...corridas].sort((a, b) =>
    (a.horarioEmbarque || a.horarioDesejado || "99").localeCompare(b.horarioEmbarque || b.horarioDesejado || "99")
    || (a.passageiro?.rota?.ordem || "").localeCompare(b.passageiro?.rota?.ordem || ""));
  let atual = "";
  ordenadas.forEach((c, i) => {
    const horario = horarioDaCorrida(c);
    if (horario !== atual) { linhas.push("", `⏰ *${horario}*`); atual = horario; }
    const rota = c.passageiro?.rota ? ` · ${(c.passageiro.rota.ordem || "").trim()}` : "";
    linhas.push(`${i + 1}️⃣ ${c.passageiro.nome} - ${enderecoDe(c.passageiro)}${c.naoCompareceu || c.criadaPeloAdmin ? "❌" : "✅"}${rota}`);
  });
  return linhas.join("\n");
}

async function carregarViagem(motorista: Motorista, viagemId: number): Promise<{ viagem: Viagem; corridas: CorridaDaViagem[] }> {
  const viagem = await AppDataSource.getRepository(Viagem).findOneBy({ id: viagemId });
  if (!viagem || viagem.motoristaId !== motorista.id) throw new ErroDeCorrida("Essa viagem não é sua.");
  const corridas = await AppDataSource.getRepository(SolicitacaoCorrida).find({
    where: { viagemId }, relations: ["passageiro", "passageiro.rota", "passageiro.endereco"],
  });
  return { viagem, corridas };
}

// Corrida compilada pelo admin conta como da rota em que foi compilada (sai no bloco dela, na posição escolhida).
const ehCompilada = (corridas: CorridaDaViagem[]) => new Set(corridas.map(c => c.compiladaNaRotaId ?? c.passageiro?.rota?.id ?? 0)).size > 1;

function dataLocalDe(iso: string): Date {
  const [ano, mes, dia] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

/** Bloquinho de uma viagem: compilada → por horário; senão, o bloquinho da rota (com a viagem). */
export async function bloquinhoDaViagem(motorista: Motorista, viagemId: number): Promise<Bloquinho> {
  const { viagem, corridas } = await carregarViagem(motorista, viagemId);
  const dataViagem = dataLocalDe(String(viagem.dataViagem));
  if (!ehCompilada(corridas) && viagem.rotaId) {
    return { ...(await bloquinho(motorista, viagem.rotaId, dataViagem, viagem.tipoTurno, viagem.numero)), viagemId };
  }
  const base = corridas[0]?.passageiro?.rota;
  const iso = dataIso(dataViagem);
  return {
    rota: { id: base?.id ?? 0, ordem: base?.ordem ?? "", nome: base?.nome ?? "", horario: base?.horario ?? "", tipo: base?.tipo_rota ?? "" },
    dataViagem: iso,
    tipoTurno: viagem.tipoTurno,
    numeroViagem: viagem.numero,
    viagens: [],
    compilada: true,
    viagemId,
    passageiros: [...corridas]
      .sort((a, b) => (a.horarioEmbarque || a.horarioDesejado || "99").localeCompare(b.horarioEmbarque || b.horarioDesejado || "99"))
      .map(c => ({
        passageiroId: c.passageiroId, nome: c.passageiro.nome, endereco: enderecoDe(c.passageiro), corridaId: c.id,
        naoCompareceu: !!c.naoCompareceu, marcado: !c.naoCompareceu && !c.criadaPeloAdmin,
        rota: c.passageiro?.rota ? (c.passageiro.rota.ordem || "").trim() : null, horario: horarioDaCorrida(c),
      })),
    enviosHoje: await enviosDeHoje(motorista.id, viagem.rotaId ?? 0, iso, viagem.tipoTurno, viagem.numero),
    enviosPorDia: ENVIOS_POR_DIA,
  };
}

/** Envia o bloquinho de uma viagem no privado (até 2 por viagem por dia). */
export async function enviarBloquinhoDaViagem(motorista: Motorista, viagemId: number): Promise<Bloquinho> {
  const { viagem, corridas } = await carregarViagem(motorista, viagemId);
  const dataViagem = dataLocalDe(String(viagem.dataViagem));
  if (!ehCompilada(corridas) && viagem.rotaId) {
    return { ...(await enviarBloquinho(motorista, viagem.rotaId, dataViagem, viagem.tipoTurno, viagem.numero)), viagemId };
  }
  const dados = await bloquinhoDaViagem(motorista, viagemId);
  if (dados.enviosHoje >= ENVIOS_POR_DIA) throw new ErroDeCorrida(`Você já usou os ${ENVIOS_POR_DIA} envios de hoje desta viagem.`);
  const madrugada = corridas.some(c => c.passageiro?.rota?.tipo_rota === "ROTA_MADRUGADA");
  const mencoes: string[] = [];
  avisos.paraPessoa(motorista, textoDoBloquinhoCompilado(madrugada, dataViagem, viagem.tipoTurno, viagem.numero, motorista, corridas, mencoes), mencoes);
  await AppDataSource.getRepository(BloquinhoEnviado).insert({
    motoristaId: motorista.id, diaDoEnvio: dataIso(hojeEmSaoPaulo()), rotaId: viagem.rotaId ?? 0,
    dataViagem: dados.dataViagem, tipoTurno: viagem.tipoTurno, numeroViagem: viagem.numero,
  });
  return { ...dados, enviosHoje: dados.enviosHoje + 1 };
}
