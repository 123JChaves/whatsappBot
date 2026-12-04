import AdministradorService from "../../service/AdministradorService";
import MotoristaService from "../../service/MotoristaService";

/**
 * Liga o telefone (JID clássico) ao LID de motoristas e administradores.
 * Cada par só vai ao banco uma vez por execução; se a gravação falhar,
 * o par sai do cache para tentar de novo na próxima mensagem.
 */
const paresJaVinculados = new Set<string>();

function vincularUmaVez(chave: string, gravar: () => Promise<unknown>): void {
  if (paresJaVinculados.has(chave)) return;
  paresJaVinculados.add(chave);
  gravar().catch(() => paresJaVinculados.delete(chave));
}

/** Par vindo dos logs internos do Baileys (pnUser/lidUser): só motoristas. */
export function vincularPeloLogDoBaileys(telefone: string, lid: string): void {
  vincularUmaVez(`log:${telefone}:${lid}`, () => MotoristaService.vincularLidAoTelefone(telefone, lid));
}

/** Par vindo de uma mensagem cujo participante ainda chega como telefone. */
export function vincularPelaMensagem(participanteBruto: string, autorLid: string): void {
  if (!participanteBruto || !participanteBruto.includes("@s.whatsapp.net")) return;
  const telefone = participanteBruto.split("@")[0].replace(/\D/g, "");
  vincularUmaVez(`vinc:${telefone}:${autorLid}`, () => Promise.all([
    MotoristaService.vincularLidAoTelefone(telefone, autorLid),
    AdministradorService.vincularLidAoTelefone(telefone, autorLid),
  ]));
}
