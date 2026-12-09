import { exemploDeUso, lerPedido } from "../../service/corridas/LeituraDoPedido";
import { atenderPedido, PassageiroNaoEncontrado } from "../../service/whatsapp/solicitacao/SolicitacaoPorWhatsApp";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";

/**
 * @solicitação ida|volta [dia] [horário]  e  @cancelar ida|volta [dia]  no grupo de passageiros.
 * O pedido é lido e gravado na hora; a devolutiva ao passageiro sai pela fila das devolutivas
 * (5 s depois do registro e 5 s entre uma devolutiva e outra). Os avisos ao motorista seguem
 * na fila de 20 s.
 * @returns true quando a mensagem era um desses comandos.
 */
export async function tratarSolicitacaoDoPassageiro(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid } = mensagem;
  if (!ctx.grupos.passageiros.includes(chatId)) return false;

  const leitura = lerPedido(texto);
  if (!leitura) return false;

  try {
    if (leitura.tipo === "formatoInvalido") {
      avisos.devolutiva(chatId, `SISTEMA\n\n❌ *Formato inválido.* ${leitura.motivo}\n\n${exemploDeUso(leitura.comando)}`);
      return true;
    }
    const resposta = await atenderPedido(leitura.pedido, autorLid, chatId);
    avisos.devolutiva(chatId, resposta.texto, resposta.mencoes);
  } catch (erro: any) {
    if (erro instanceof PassageiroNaoEncontrado) {
      avisos.devolutiva(chatId, `SISTEMA\n\n❌ ${erro.message}`);
    } else {
      console.error("💥 [FALHA NO FLUXO DE PASSAGEIROS]:", erro);
      avisos.devolutiva(chatId, "AVISO\n\n❌ Não foi possível registrar agora. Tente de novo em instantes.");
    }
  }
  return true;
}
