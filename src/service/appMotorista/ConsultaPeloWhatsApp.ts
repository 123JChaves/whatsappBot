import { Motorista } from "../../models/Motorista";
import { Turno } from "../corridas/CorridaService";
import { adicionarDias, dataIso, diaMes, hojeEmSaoPaulo } from "../whatsapp/calendario/CalendarioOperacional";
import { dataDaViagem } from "../whatsapp/solicitacao/SolicitacaoPorWhatsApp";
import { textoDaRotaNoDia, textoDasCorridasAvulsas } from "./Bloquinho";
import { meuDia } from "./PainelDoMotorista";

/**
 * Consulta do motorista no privado do bot: @ida_tarde, @volta_tarde, @ida_madrugada,
 * @volta_madrugada, com o dia opcional (ex.: "@ida_madrugada 8"). Devolve o bloco
 * atualizado das rotas dele naquele turno e dia (✅ pediu, ❌ não pediu) e as corridas
 * que ele assumiu de outras rotas.
 */
export interface ConsultaDoMotorista {
  tipoTurno: Turno;
  periodo: "ROTA_TARDE" | "ROTA_MADRUGADA";
  /** Dia do mês pedido; sem dia: tarde de hoje / madrugada de amanhã. */
  dia: number | null;
}

const PADRAO = /^@(ida|volta)_(tarde|madrugada)(?:\s+(\d{1,2}))?\s*$/i;

/** Lê o comando; null quando a mensagem não é uma consulta. */
export function lerConsulta(texto: string): ConsultaDoMotorista | null {
  const m = PADRAO.exec(texto.trim());
  if (!m) return null;
  const dia = m[3] ? Number(m[3]) : null;
  if (dia !== null && (dia < 1 || dia > 31)) return null;
  return {
    tipoTurno: m[1].toUpperCase() === "IDA" ? "IDA" : "VOLTA",
    periodo: m[2].toLowerCase() === "tarde" ? "ROTA_TARDE" : "ROTA_MADRUGADA",
    dia,
  };
}

/** Dia em que a rota roda: o pedido, ou tarde = hoje / madrugada = amanhã. */
export function dataDaConsulta(consulta: ConsultaDoMotorista, hoje: Date = hojeEmSaoPaulo()): Date {
  if (consulta.dia !== null) return dataDaViagem(consulta.dia, hoje);
  return consulta.periodo === "ROTA_TARDE" ? hoje : adicionarDias(hoje, 1);
}

export async function responderConsulta(motorista: Motorista, consulta: ConsultaDoMotorista): Promise<{ texto: string; mencoes: string[] }> {
  const dataViagem = dataDaConsulta(consulta);
  // A escala do dia D traz a tarde de D e a madrugada de D+1.
  const escala = consulta.periodo === "ROTA_MADRUGADA" ? adicionarDias(dataViagem, -1) : dataViagem;
  const dia = await meuDia(motorista, escala, dataIso(escala), consulta.tipoTurno);
  const iso = dataIso(dataViagem);

  const rotas = dia.rotas.filter(r => r.rota.tipo === consulta.periodo && r.dataViagem === iso && r.situacao !== "LIBERADA");
  const avulsas = dia.avulsas.filter(c => c.rota?.tipo === consulta.periodo && String(c.dataViagem).slice(0, 10) === iso);
  const turno = consulta.periodo === "ROTA_MADRUGADA" ? "madrugada" : "tarde";
  const nomeDoTurno = consulta.tipoTurno === "IDA" ? "ida" : "volta";

  if (rotas.length === 0 && avulsas.length === 0) {
    return { texto: `*Olá ${motorista.nome}!*\n\nVocê não tem corridas de ${nomeDoTurno} na ${turno} de ${diaMes(dataViagem)}.`, mencoes: [] };
  }

  const mencoes: string[] = [];
  const blocos: string[] = [];
  for (const item of rotas) blocos.push(await textoDaRotaNoDia(motorista, item.rota.id, dataViagem, consulta.tipoTurno, mencoes));
  // Compiladas pelo admin numa rota dele já saem no bloco da rota; as outras, num bloco
  // só com elas, por rota de origem.
  const minhasRotas = new Set(rotas.map(r => r.rota.id));
  const porRota = new Map<number, number[]>();
  for (const c of avulsas) {
    if (c.compiladaNaRotaId && minhasRotas.has(c.compiladaNaRotaId)) continue;
    if (!c.rota) continue;
    porRota.set(c.rota.id, [...(porRota.get(c.rota.id) || []), c.passageiro.id]);
  }
  for (const [rotaId, passageiroIds] of porRota) {
    blocos.push(await textoDasCorridasAvulsas(motorista, rotaId, dataViagem, consulta.tipoTurno, passageiroIds, mencoes));
  }
  return { texto: blocos.join("\n\n"), mencoes };
}
