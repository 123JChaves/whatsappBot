import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";
import { ehGrupo } from "../../utils/whatsapp/IdentificadoresWhatsApp";

const COMANDO_LID_DO_USUARIO = "@extrair_lid_usuario";
const COMANDO_LID_DO_CHAT = "@extrair_lid";

/**
 * Comandos de diagnóstico do administrador, aceitos em qualquer chat:
 *  - "@extrair_lid_usuario Nome" → LID do membro do grupo com esse nome;
 *  - "@extrair_lid"              → ID do chat atual.
 * @returns true quando a mensagem era um desses comandos.
 */
export async function tratarExtracaoDeLid(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  if (mensagem.texto.startsWith(COMANDO_LID_DO_USUARIO)) {
    if (await ehAdministrador(ctx, mensagem)) await responderLidDoUsuario(ctx, mensagem);
    return true;
  }
  if (mensagem.texto === COMANDO_LID_DO_CHAT) {
    if (await ehAdministrador(ctx, mensagem)) await responderLidDoChat(ctx, mensagem.chatId);
    return true;
  }
  return false;
}

export async function ehAdministrador(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  return mensagem.doProprioBot || ctx.registroService.verificarSeEhAdmin(mensagem.autorLid, ctx.socket()!);
}

async function responderLidDoUsuario(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<void> {
  const { chatId } = mensagem;
  const nomeBuscado = mensagem.texto.replace(/^@extrair_lid_usuario\s+/i, "").replace(/@/g, "").trim().toLowerCase();

  if (!nomeBuscado) {
    await ctx.mensageiro.enviarComTitulo(chatId, "SISTEMA", "❌ *Informe o nome do perfil para pesquisar.*\n\n💡 Exemplo: `@extrair_lid_usuario Nome do Perfil`");
    return;
  }

  const lid = ehGrupo(chatId) ? await lidDoMembroPeloNome(ctx, chatId, nomeBuscado) : "";
  if (!lid) {
    await ctx.mensageiro.enviarComTitulo(chatId, "SISTEMA", `❌ *Não encontrei nenhum integrante com o nome "${nomeBuscado}" neste grupo.*`);
    return;
  }

  console.log(`👤 [LID LOCALIZADO VIA COMANDO] Chat: ${chatId} | LID: ${lid}`);
  await ctx.mensageiro.enviarComTitulo(chatId, "SISTEMA", `👤 *LID do usuário localizado!*\n\n📌 ID Puro: \`${lid}\`\n🧩 JID Completo: \`${lid}@lid\``);
}

async function lidDoMembroPeloNome(ctx: ContextoDoBot, grupoId: string, nomeBuscado: string): Promise<string> {
  try {
    const grupo = await ctx.socket()!.groupMetadata(grupoId);
    const membro = grupo?.participants?.find(integrante => {
      const nomeNoPerfil = String((integrante as any).name || (integrante as any).notify || "").toLowerCase();
      return nomeNoPerfil.includes(nomeBuscado) || integrante.id.includes(nomeBuscado);
    });
    return membro ? membro.id.replace(/:[0-9]+/, "").split("@")[0] : "";
  } catch (erro) {
    console.error("[ERRO REQUISIÇÃO METADADOS GRUPO]", erro);
    return "";
  }
}

export async function responderLidDoChat(ctx: ContextoDoBot, chatId: string): Promise<void> {
  console.log(`🔍 [EXTRAÇÃO DE LID] ID do chat: ${chatId}`);
  await ctx.mensageiro.enviarComTitulo(chatId, "SISTEMA", `✅ *LID do Chat extraído com sucesso!*\n\n📌 ID: \`${chatId}\``);
}
