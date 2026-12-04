import { horaEMinutoEmSaoPaulo } from "../../service/whatsapp/calendario/CalendarioOperacional";

/**
 * Horários do sistema de joinhas (fuso de São Paulo):
 *  - 19:57 a 19:59 → janela de banimento: quem escrever "queima a largada";
 *  - 20:00 a 20:20 → janela do joinha: o 👍 entra na fila.
 */

export function estaNaJanelaDeBanimento(instanteMs: number): boolean {
  const { hora, minuto } = horaEMinutoEmSaoPaulo(instanteMs);
  return hora === 19 && minuto >= 57 && minuto <= 59;
}

export function estaNaJanelaDoJoinha(instanteMs: number): boolean {
  const { hora, minuto } = horaEMinutoEmSaoPaulo(instanteMs);
  return hora === 20 && minuto >= 0 && minuto <= 20;
}
