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

/** Embrulhos em que o WhatsApp pode entregar o texto (mensagens temporárias, visualização única, editada...). */
const EMBRULHOS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage", "editedMessage"] as const;

/**
 * Conteúdo da mensagem sem os embrulhos. Com "mensagens temporárias" ligadas no grupo, por exemplo,
 * o texto vem em message.ephemeralMessage.message.extendedTextMessage e o bot não via o comando.
 */
export function conteudoDaMensagem(message: proto.IMessage | null | undefined): proto.IMessage | undefined {
  let conteudo: any = message || undefined;
  for (let nivel = 0; nivel < 5 && conteudo; nivel++) {
    const embrulho = EMBRULHOS.find(chave => conteudo[chave]?.message);
    if (!embrulho) break;
    conteudo = conteudo[embrulho].message;
  }
  return conteudo;
}

/** Texto da mensagem (já sem embrulhos). */
export function textoDaMensagem(message: proto.IMessage | null | undefined): string {
  const conteudo = conteudoDaMensagem(message);
  return (conteudo?.conversation || conteudo?.extendedTextMessage?.text || "").trim();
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

  const conteudo = conteudoDaMensagem(msg.message);
  const textoBruto = textoDaMensagem(msg.message);
  const texto = semCaracteresInvisiveis(textoBruto);
  const doProprioBot = !!msg.key.fromMe;
  if (doProprioBot && texto.startsWith(PREFIXO_RESPOSTA_SOLICITACAO)) return null;

  const chatId = msg.key.remoteJid || "";
  const contexto = conteudo?.extendedTextMessage?.contextInfo;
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
