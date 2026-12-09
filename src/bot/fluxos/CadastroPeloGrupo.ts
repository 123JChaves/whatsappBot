import { AppDataSource } from "../../data-source";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { Passageiro } from "../../models/Passageiro";
import { lidPuro } from "../../utils/whatsapp/IdentificadoresWhatsApp";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";

const COMANDO_PASSAGEIRO = "@cadastro ";
const COMANDO_MOTORISTA = "@cadastrar ";
const TAMANHO_MINIMO_DO_NOME = 3;

/** Registro já existente (coluna única no MySQL): dois "@cadastro" iguais chegando juntos. */
function ehRegistroDuplicado(erro: any): boolean {
  return erro?.code === "ER_DUP_ENTRY" || erro?.driverError?.code === "ER_DUP_ENTRY" || /já (está cadastrado|consta)/.test(String(erro?.message || ""));
}

/**
 * Leitura e registro são imediatos (cada mensagem é gravada assim que chega, mesmo com
 * muita gente digitando ao mesmo tempo). Só a devolutiva espera: sai 5 s depois do registro
 * e com 5 s entre uma devolutiva e outra (fila das devolutivas, a mesma das solicitações).
 */
function devolutiva(chatId: string) {
  return async (titulo: string, conteudo: string) => avisos.devolutiva(chatId, `${titulo}\n\n${conteudo}`);
}

/**
 * Auto-cadastro do passageiro no grupo de passageiros: "@cadastro Nome Completo".
 * Cria o passageiro inativo, ligado ao LID, para o admin completar no app.
 * @returns true quando a mensagem era esse comando.
 */
export async function tratarCadastroDePassageiro(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid } = mensagem;
  if (!ctx.grupos.passageiros.includes(chatId) || !texto.startsWith(COMANDO_PASSAGEIRO)) return false;

  const responder = devolutiva(chatId);

  try {
    if (!ctx.estado.cadastroPassageiroAberto) {
      await responder("CADASTRO PASSAGEIRO", "🔒 *O cadastro de passageiros está fechado no momento.*\n\nAguarde a liberação pelo administrador.");
      return true;
    }

    const nome = texto.replace(COMANDO_PASSAGEIRO, "").trim();
    if (!nome || nome.length < TAMANHO_MINIMO_DO_NOME) {
      await responder("SISTEMA", "❌ *Informe seu nome completo para realizar o cadastro.*\n\n💡 Exemplo: `@cadastro João da Silva`");
      return true;
    }

    const lid = autorLid ? lidPuro(autorLid).trim() : "";
    if (!lid) {
      await responder("SISTEMA", "❌ *Não foi possível identificar o seu ID de rede para realizar o cadastro.*");
      return true;
    }

    const repositorio = AppDataSource.getRepository(Passageiro);
    const existente = await repositorio.findOneBy({ whatsAppLid: lid });
    if (existente) {
      await responder("SISTEMA", `⚠️ *Você já possui um cadastro no sistema!*\n\n👤 Nome: *${existente.nome}*\n🆔 Seu ID no banco: \`${existente.id}\``);
      return true;
    }

    const novo = repositorio.create({
      nome,
      whatsAppLid: lid,
      telefoneWhatsApp: `LID-${lid}`, // valor provisório: a coluna é UNIQUE
      ativo: false,
      solicitacao: false,
    });
    try {
      await repositorio.save(novo);
    } catch (erro) {
      if (!ehRegistroDuplicado(erro)) throw erro;
      const gravado = await repositorio.findOneBy({ whatsAppLid: lid });
      await responder("SISTEMA", `⚠️ *Você já possui um cadastro no sistema!*${gravado ? `\n\n👤 Nome: *${gravado.nome}*\n🆔 Seu ID no banco: \`${gravado.id}\`` : ""}`);
      return true;
    }
    console.log(`✅ [NOVO AUTO-CADASTRO DE PASSAGEIRO] ${nome} | ID ${novo.id} | LID ${lid}`);

    await responder(
      "🤖 BOT CADASTRO",
      `✅ Olá *${nome}*, seu perfil foi pré-cadastrado com sucesso!\n\nAguarde a liberação e a configuração da sua Empresa/Endereço pelo Painel do Administrador.`,
    );
  } catch (erro: any) {
    console.error(`❌ [FALHA NO AUTO-CADASTRO]:`, erro);
    await responder("SISTEMA", `💥 *Erro ao processar cadastro:* ${erro.message}`);
  }
  return true;
}

/**
 * Cadastro do motorista no grupo da escala: "@cadastrar Nome".
 * @returns true quando a mensagem era esse comando.
 */
export async function tratarCadastroDeMotorista(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid } = mensagem;
  if (!ctx.grupos.escala.includes(chatId) || !texto.startsWith(COMANDO_MOTORISTA)) return false;

  const responder = devolutiva(chatId);
  if (!ctx.estado.cadastroMotoristaAberto) {
    await responder("CADASTRO", "🔒 O cadastro está fechado.");
    return true;
  }

  const nome = texto.replace(COMANDO_MOTORISTA, "").trim();
  if (!nome || nome.length < TAMANHO_MINIMO_DO_NOME) {
    await responder("CADASTRO", "❌ *Informe seu nome para o cadastro.*\n\n💡 Exemplo: `@cadastrar João da Silva`");
    return true;
  }
  try {
    const motorista = await ctx.registroService.cadastrarMotorista(nome, autorLid, ctx.socket() ?? undefined);
    console.log(`✅ [NOVO CADASTRO DE MOTORISTA] ${motorista.nome} | ID ${motorista.id} | LID ${autorLid}`);
    await responder("CADASTRO", `✅ *${motorista.nome}*, você foi cadastrado com sucesso!`);
  } catch (erro: any) {
    if (ehRegistroDuplicado(erro)) {
      await responder("CADASTRO", "⚠️ *Você já está cadastrado como motorista.*");
    } else {
      console.error("❌ [FALHA NO CADASTRO DE MOTORISTA]:", erro);
      await responder("CADASTRO", `💥 *Erro ao processar cadastro:* ${erro.message}`);
    }
  }
  return true;
}
