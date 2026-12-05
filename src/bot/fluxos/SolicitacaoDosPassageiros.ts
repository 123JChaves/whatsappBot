import { exemploDeUso, lerPedido } from "../../service/corridas/LeituraDoPedido";
import { atenderPedido, PassageiroNaoEncontrado } from "../../service/whatsapp/solicitacao/SolicitacaoPorWhatsApp";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";

/**
 * @solicitação ida|volta [dia] [horário]  e  @cancelar ida|volta [dia]  no grupo de passageiros.
 * As respostas ao passageiro e os avisos ao motorista saem pela fila de envio (20 s entre mensagens).
 * @returns true quando a mensagem era um desses comandos.
 */
export async function tratarSolicitacaoDoPassageiro(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid } = mensagem;
  if (!ctx.grupos.passageiros.includes(chatId)) return false;

  const leitura = lerPedido(texto);
  if (!leitura) return false;

  try {
    if (leitura.tipo === "formatoInvalido") {
      avisos.noChat(chatId, `SISTEMA\n\n❌ *Formato inválido.* ${leitura.motivo}\n\n${exemploDeUso(leitura.comando)}`);
      return true;
    }
    const resposta = await atenderPedido(leitura.pedido, autorLid, chatId);
    avisos.noChat(chatId, resposta.texto, resposta.mencoes);
  } catch (erro: any) {
    if (erro instanceof PassageiroNaoEncontrado) {
      avisos.noChat(chatId, `SISTEMA\n\n❌ ${erro.message}`);
    } else {
      console.error("💥 [FALHA NO FLUXO DE PASSAGEIROS]:", erro);
      avisos.noChat(chatId, "AVISO\n\n❌ Não foi possível registrar agora. Tente de novo em instantes.");
    }
  }
  return true;
}
