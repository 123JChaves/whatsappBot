import { AppDataSource } from "../../data-source";
import { BloquinhoEnviado } from "../../models/BloquinhoEnviado";
import { Motorista } from "../../models/Motorista";
import { Passageiro } from "../../models/Passageiro";
import { Rota } from "../../models/Rota";
import { SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { avisos } from "../corridas/AvisosDeCorrida";
import { ErroDeCorrida, Turno } from "../corridas/CorridaService";
import { dataIso, diaMesAno, hojeEmSaoPaulo, nomeDoDiaDaSemana } from "../whatsapp/calendario/CalendarioOperacional";
import { blocoDaRota, identificacaoDoMotorista, linhaDaRota, ordenarPorEmbarque } from "../whatsapp/escala/EspelhoTurno";

/**
 * Bloquinho de atendimento de uma rota (ida ou volta), no formato do espelho do turno:
 * ✅ = passageiro pediu a corrida; ❌ = não pediu, ou pediu e não estava no local.
 * O motorista pede o envio no privado dele, no máximo ENVIOS_POR_DIA vezes por dia.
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
}

export interface Bloquinho {
  rota: { id: number; ordem: string; nome: string; horario: string; tipo: string };
  dataViagem: string;
  tipoTurno: Turno;
  passageiros: PassageiroDoBloquinho[];
  enviosHoje: number;
  enviosPorDia: number;
}

async function rotaComPassageiros(rotaId: number): Promise<Rota> {
  const rota = await AppDataSource.getRepository(Rota).findOne({
    where: { id: rotaId },
    relations: ["passageiros", "passageiros.endereco", "empresas"],
  });
  if (!rota) throw new ErroDeCorrida("Rota não encontrada.");
  rota.passageiros = (rota.passageiros || []).filter(p => p.ativo !== false);
  return rota;
}

async function enviosDeHoje(motoristaId: number): Promise<number> {
  return AppDataSource.getRepository(BloquinhoEnviado).count({ where: { motoristaId, diaDoEnvio: dataIso(hojeEmSaoPaulo()) } });
}

function enderecoDe(p: Passageiro): string {
  const nome = p.endereco?.nome || "Endereço não cadastrado";
  return p.endereco?.numero ? `${nome}, ${p.endereco.numero}` : nome;
}

/** Passageiros da rota com a marcação do dia e do turno. */
export function montarPassageiros(passageiros: Passageiro[], corridas: Pick<SolicitacaoCorrida, "id" | "passageiroId" | "naoCompareceu">[]): PassageiroDoBloquinho[] {
  return ordenarPorEmbarque(passageiros).map(p => {
    const corrida = corridas.find(c => c.passageiroId === p.id) || null;
    const naoCompareceu = !!corrida?.naoCompareceu;
    return { passageiroId: p.id, nome: p.nome, endereco: enderecoDe(p), corridaId: corrida?.id ?? null, naoCompareceu, marcado: !!corrida && !naoCompareceu };
  });
}

/** Texto do bloquinho (mesmo formato do atendimento do turno, separado por ida/volta). */
export function textoDoBloquinho(rota: Rota, dataViagem: Date, tipoTurno: Turno, motorista: Motorista, marcados: Set<number>, mencoes: string[]): string {
  const madrugada = rota.tipo_rota === "ROTA_MADRUGADA";
  const cabecalho = `${madrugada ? "🌌" : "🌅"} *Atendimento do turno da ${madrugada ? "madrugada" : "tarde"} — ${tipoTurno === "IDA" ? "Ida" : "Volta"}:*`;
  const execucao = `📅 *Execução:* ${nomeDoDiaDaSemana(dataViagem)} (${diaMesAno(dataViagem)})`;
  const linha = linhaDaRota(rota, rota.horario || (madrugada ? "04h00" : "18h00"), identificacaoDoMotorista(motorista, mencoes));
  return `${cabecalho}\n${execucao}\n\n${blocoDaRota(linha, rota.passageiros || [], marcados)}`.trim();
}

export async function bloquinho(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno): Promise<Bloquinho> {
  const rota = await rotaComPassageiros(rotaId);
  const corridas = await AppDataSource.getRepository(SolicitacaoCorrida).find({ where: { dataViagem: dataIso(dataViagem), tipoTurno } });
  return {
    rota: { id: rota.id, ordem: rota.ordem, nome: rota.nome, horario: rota.horario, tipo: rota.tipo_rota },
    dataViagem: dataIso(dataViagem),
    tipoTurno,
    passageiros: montarPassageiros(rota.passageiros || [], corridas),
    enviosHoje: await enviosDeHoje(motorista.id),
    enviosPorDia: ENVIOS_POR_DIA,
  };
}

/** Manda o bloquinho no privado do motorista (pela fila de 20 s). */
export async function enviarBloquinho(motorista: Motorista, rotaId: number, dataViagem: Date, tipoTurno: Turno): Promise<Bloquinho> {
  if ((await enviosDeHoje(motorista.id)) >= ENVIOS_POR_DIA) {
    throw new ErroDeCorrida(`Você já usou os ${ENVIOS_POR_DIA} envios do bloquinho de hoje.`);
  }
  const atual = await bloquinho(motorista, rotaId, dataViagem, tipoTurno);
  const rota = await rotaComPassageiros(rotaId);
  const mencoes: string[] = [];
  const marcados = new Set(atual.passageiros.filter(p => p.marcado).map(p => p.passageiroId));
  const texto = textoDoBloquinho(rota, dataViagem, tipoTurno, motorista, marcados, mencoes);
  avisos.paraPessoa(motorista, texto, mencoes);
  await AppDataSource.getRepository(BloquinhoEnviado).insert({
    motoristaId: motorista.id, diaDoEnvio: dataIso(hojeEmSaoPaulo()), rotaId, dataViagem: atual.dataViagem, tipoTurno,
  });
  return { ...atual, enviosHoje: atual.enviosHoje + 1 };
}

