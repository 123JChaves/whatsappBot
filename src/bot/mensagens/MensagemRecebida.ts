import { proto } from "@whiskeysockets/baileys";
import { autorSemDominio, ehGrupo, semCaracteresInvisiveis } from "../../utils/whatsapp/IdentificadoresWhatsApp";

/** Mensagens mais antigas que isso (ex.: recebidas após uma queda) são ignoradas. */
export const TOLERANCIA_MENSAGEM_ANTIGA_SEGUNDOS = 30 * 60;

/** Cabeçalho das respostas do próprio bot às solicitações (não devem ser reprocessadas). */
const PREFIXO_RESPOSTA_SOLICITACAO = "*SOLICITAÇÃO*";

export interface UsuarioConectado {
  id?: string;
  lid?: string;
}

/** Dados de uma mensagem já validada e limpa. */
export interface MensagemRecebida {
  original: proto.IWebMessageInfo;
  texto: string;
  chatId: string;
  autorLid: string;
  doProprioBot: boolean;
  timestampSegundos: number;
  timestampMs: number;
  mencoes: string[];
  /** Participante bruto (telefone ou LID) usado para ligar telefone ↔ LID. */
  participanteBruto: string;
}

/**
 * Converte a mensagem do Baileys no formato usado pelo bot.
 * Devolve null quando a mensagem deve ser ignorada.
 */
export function interpretarMensagem(
  msg: proto.IWebMessageInfo,
  usuarioConectado: UsuarioConectado | undefined,
  agoraMs: number = Date.now(),
): MensagemRecebida | null {
  if (!msg || !msg.message || !msg.key) return null;

  const agoraSegundos = Math.floor(agoraMs / 1000);
  const timestampSegundos = msg.messageTimestamp ? Number(msg.messageTimestamp) : agoraSegundos;
  if (timestampSegundos < agoraSegundos - TOLERANCIA_MENSAGEM_ANTIGA_SEGUNDOS) return null;

  const textoBruto = (msg.message.conversation || msg.message.extendedTextMessage?.text || "").trim();
  const texto = semCaracteresInvisiveis(textoBruto);
  const doProprioBot = !!msg.key.fromMe;
  if (doProprioBot && texto.startsWith(PREFIXO_RESPOSTA_SOLICITACAO)) return null;

  const chatId = msg.key.remoteJid || "";
  const contexto = msg.message.extendedTextMessage?.contextInfo;
  const idDoBot = usuarioConectado?.lid || usuarioConectado?.id || "";

  let autorBruto = doProprioBot ? idDoBot : (msg.key.participant || chatId);
  if (ehGrupo(autorBruto) && contexto?.participant) autorBruto = contexto.participant;

  const autorLid = autorSemDominio(autorBruto);
  if (!autorLid || autorLid.endsWith("g.us")) return null;

  let participanteBruto = msg.key.participant || contexto?.participant || "";
  if (doProprioBot && usuarioConectado?.id) participanteBruto = idDoBot;

  return {
    original: msg,
    texto,
    chatId,
    autorLid,
    doProprioBot,
    timestampSegundos,
    timestampMs: timestampSegundos * 1000,
    mencoes: (contexto?.mentionedJid || []) as string[],
    participanteBruto,
  };
}
