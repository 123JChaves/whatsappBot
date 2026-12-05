import { Motorista } from "../../models/Motorista";
import { SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { corridaService, ErroDeCorrida } from "../corridas/CorridaService";
import { horarioValido } from "../corridas/LeituraDoPedido";

/**
 * Horários de embarque informados pelo motorista no app. Saem no grupo dos passageiros
 * junto com a confirmação ("Olá …, a viagem … foi confirmada! / Motorista: @… / 🚨Embarques").
 */
export { horarioValido };

export interface EmbarqueInformado {
  corridaId: number;
  horario: string;
}

export async function informarEmbarques(motorista: Motorista, embarques: EmbarqueInformado[]): Promise<SolicitacaoCorrida[]> {
  if (!Array.isArray(embarques) || embarques.length === 0) throw new ErroDeCorrida("Informe ao menos um horário de embarque.");
  const horarios = new Map(embarques.map(e => [Number(e.corridaId), String(e.horario || "")]));
  return corridaService.avisarConfirmacao([...horarios.keys()], motorista, horarios);
}
