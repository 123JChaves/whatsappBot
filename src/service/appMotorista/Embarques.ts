import { In } from "typeorm";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { avisos } from "../corridas/AvisosDeCorrida";
import { agruparParaOGrupo, corridaService, ErroDeCorrida } from "../corridas/CorridaService";
import { horarioParaTexto } from "../corridas/LeituraDoPedido";
import { diaMes } from "../whatsapp/calendario/CalendarioOperacional";

/**
 * Horários de embarque da ida, informados pelo motorista no app.
 * O bot publica no grupo dos passageiros (pela fila, 20 s entre mensagens).
 */
export interface EmbarqueInformado {
  corridaId: number;
  horario: string;
}

export function horarioValido(horario: string): string | null {
  const achado = String(horario || "").trim().match(/^(\d{1,2})\s*[h:]\s*(\d{2})?$/i);
  if (!achado) return null;
  const hora = Number(achado[1]);
  const minuto = Number(achado[2] ?? 0);
  if (hora > 23 || minuto > 59) return null;
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

function dataLocal(iso: string): Date {
  const [ano, mes, dia] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

/** Mensagem do grupo: atendimento da ida e a lista de embarques com menção. */
export function textoDeEmbarques(corridas: SolicitacaoCorrida[], motorista: string): string {
  const ordenadas = [...corridas].sort((a, b) => (a.horarioEmbarque || "").localeCompare(b.horarioEmbarque || ""));
  const primeira = ordenadas[0];
  const rota = primeira.passageiro.rota;
  const icone = rota?.tipo_rota === "ROTA_TARDE" ? "🌅" : "🌌";
  const mencao = (c: SolicitacaoCorrida) => (c.passageiro.whatsAppLid ? `@${c.passageiro.whatsAppLid.trim()}` : `*${c.passageiro.nome}*`);
  return [
    `${icone} *Atendimento ${primeira.tipoTurno} · ${diaMes(dataLocal(primeira.dataViagem))}*${rota ? ` — ${(rota.ordem || "").trim()}` : ""}`,
    `🚐 Motorista: *${motorista}*`,
    "",
    ...ordenadas.map(c => `✅ ${c.passageiro.nome}${c.horarioDesejado ? ` (chegada ${horarioParaTexto(c.horarioDesejado)})` : ""}`),
    "",
    "🚨*Embarques:*",
    ...ordenadas.map(c => `${mencao(c)} — ${horarioParaTexto(c.horarioEmbarque)}`),
  ].join("\n");
}

export async function informarEmbarques(motorista: Motorista, embarques: EmbarqueInformado[]): Promise<SolicitacaoCorrida[]> {
  if (!Array.isArray(embarques) || embarques.length === 0) throw new ErroDeCorrida("Informe ao menos um horário de embarque.");
  const horarios = new Map<number, string>();
  for (const { corridaId, horario } of embarques) {
    const normalizado = horarioValido(horario);
    if (!normalizado) throw new ErroDeCorrida(`Horário inválido na corrida #${corridaId}. Use 03h10 ou 03:10.`);
    horarios.set(Number(corridaId), normalizado);
  }

  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const corridas = await repositorio.find({ where: { id: In([...horarios.keys()]) }, relations: ["passageiro", "passageiro.rota", "passageiro.endereco", "motorista"] });
  if (corridas.length !== horarios.size) throw new ErroDeCorrida("Alguma corrida não foi encontrada.");
  for (const corrida of corridas) {
    if (corrida.tipoTurno !== "IDA") throw new ErroDeCorrida("Os horários de embarque são só para a ida.");
    const atual = await corridaService.motoristaDaCorrida(corrida);
    if (atual?.motorista.id !== motorista.id) throw new ErroDeCorrida(`A corrida #${corrida.id} não é sua.`);
    if (corrida.confirmadaPorId !== motorista.id) throw new ErroDeCorrida(`Confirme a corrida de ${corrida.passageiro.nome} antes de informar o embarque.`);
  }

  for (const corrida of corridas) {
    corrida.horarioEmbarque = horarios.get(corrida.id)!;
    corrida.embarqueAvisadoEm = new Date();
    await repositorio.update({ id: corrida.id }, { horarioEmbarque: corrida.horarioEmbarque, embarqueAvisadoEm: corrida.embarqueAvisadoEm });
  }
  for (const grupo of agruparParaOGrupo(corridas)) {
    avisos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeEmbarques(grupo, motorista.nome));
  }
  return corridas;
}
