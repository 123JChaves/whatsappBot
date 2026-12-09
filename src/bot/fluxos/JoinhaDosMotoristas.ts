import { EmojiHelper } from "../../utils/helpers/EmojiHelper";
import MotoristaService from "../../service/MotoristaService";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";
import { estaNaJanelaDeBanimento, estaNaJanelaDoJoinha } from "../janelas/JanelasDeHorario";
import { sistemaAtivo } from "../../service/sistemas/SistemasDeEscala";

/**
 * Sistema de joinhas no grupo da escala:
 *  - 19:57–19:59: 👍 entra como penalizado; qualquer outra mensagem bane o motorista no dia;
 *  - 20:00–20:20: 👍 entra na fila (se o motorista não estiver banido).
 * Com o sistema de joinhas desligado, nada disso acontece.
 * @returns true quando a mensagem foi consumida (não segue para os próximos fluxos).
 */
export async function tratarJoinha(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid, timestampMs } = mensagem;
  if (!ctx.grupos.escala.includes(chatId)) return false;
  const dentroDeUmaJanela = estaNaJanelaDeBanimento(timestampMs) || estaNaJanelaDoJoinha(timestampMs);
  if (!dentroDeUmaJanela || !(await sistemaAtivo("JOINHA"))) return false;

  if (estaNaJanelaDeBanimento(timestampMs)) {
    const lista = await ctx.registroService.buscarOuCriarListaDoDia();
    if (EmojiHelper.isJoinha(texto)) {
      await ctx.registroService.adicionarJoinhaPenalizado(autorLid, lista.id, ctx.socket()!, timestampMs);
    } else {
      await ctx.registroService.registrarBanimentoAntecipado(autorLid, ctx.socket()!);
    }
    return true;
  }

  if (!estaNaJanelaDoJoinha(timestampMs) || !EmojiHelper.isJoinha(texto)) return false;

  const lista = await ctx.registroService.buscarOuCriarListaDoDia();
  const motorista = await MotoristaService.buscarPorLid(autorLid);
  if (!motorista) return false;

  if (await ctx.registroService.estaBanidoHoje(motorista)) {
    // Resposta ao motorista no grupo: fila das devolutivas (5 s).
    avisos.devolutiva(chatId, `AVISO\n\n⚠️ *${motorista.nome}*, você está impedido de dar o joinha hoje.`);
    return true;
  }

  await ctx.registroService.adicionarJoinha(autorLid, lista.id, ctx.socket()!, timestampMs);
  return false;
}
