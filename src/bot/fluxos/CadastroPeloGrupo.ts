import { AppDataSource } from "../../data-source";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { Passageiro } from "../../models/Passageiro";
import { lidPuro } from "../../utils/whatsapp/IdentificadoresWhatsApp";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";

const COMANDO_PASSAGEIRO = "@cadastro ";
const COMANDO_MOTORISTA = "@cadastrar ";
const TAMANHO_MINIMO_DO_NOME = 3;

/**
 * Auto-cadastro do passageiro no grupo de passageiros: "@cadastro Nome Completo".
 * Cria o passageiro inativo, ligado ao LID, para o admin completar no app.
 * @returns true quando a mensagem era esse comando.
 */
export async function tratarCadastroDePassageiro(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto, autorLid } = mensagem;
  if (!ctx.grupos.passageiros.includes(chatId) || !texto.startsWith(COMANDO_PASSAGEIRO)) return false;

  // Respostas aos passageiros saem pela fila de envio (20 s entre mensagens).
  const responder = async (titulo: string, conteudo: string) => avisos.noChat(chatId, `${titulo}\n\n${conteudo}`);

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
    await repositorio.save(novo);
    console.log(`✅ [NOVO AUTO-CADASTRO DE PASSAGEIRO] ${nome} | ID ${novo.id} | LID ${lid}`);

    await responder(
      "🤖 BOT CADASTRO",
      `✅ *Olá *${nome}*, seu perfil foi pré-cadastrado com sucesso!*\n\n *Aguarde a liberação e a configuração da sua Empresa/Endereço pelo Painel do Administrador.*`,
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

  if (!ctx.estado.cadastroMotoristaAberto) {
    await ctx.mensageiro.enviarComTitulo(chatId, "CADASTRO", "🔒 O cadastro está fechado.");
    return true;
  }

  const nome = texto.replace(COMANDO_MOTORISTA, "").trim();
  await ctx.registroService.cadastrarMotorista(nome, autorLid, ctx.socket()!);
  await ctx.mensageiro.enviarComTitulo(chatId, "CADASTRO", `✅ *${nome}*, você foi cadastrado com sucesso!`);
  return true;
}
