import { AppDataSource } from "../../data-source";
import { Passageiro } from "../../models/Passageiro";
import MotoristaService from "../../service/MotoristaService";
import { ComandoAdmin } from "./ComandoAdmin";
import { conteudoDaMensagem } from "../mensagens/MensagemRecebida";

/** @abrir_cadastro — libera o "@cadastrar Nome" dos motoristas. */
export async function abrirCadastroDeMotoristas({ ctx, responder }: ComandoAdmin): Promise<void> {
  ctx.estado.cadastroMotoristaAberto = true;
  await responder("CADASTRO LIBERADO", "🔓 *CADASTRO LIBERADO!*\n\n Digite: `@cadastrar Seu Nome`\n\n Exemplo: `@cadastrar Joao da Silva`");
}

/** @fechar_cadastro */
export async function fecharCadastroDeMotoristas({ ctx, responder }: ComandoAdmin): Promise<void> {
  ctx.estado.cadastroMotoristaAberto = false;
  await responder("CADASTRO FECHADO", "🔒 *CADASTRO FECHADO!*\n\n🚫 Aguarde a liberação pelo adm para se cadastrar novamente.");
}

/** @janela_cadastro abrir|fechar — auto-cadastro dos passageiros. */
export async function janelaDeCadastroDePassageiros({ ctx, parametro, responder }: ComandoAdmin): Promise<void> {
  const opcao = String(parametro).toLowerCase();
  if (opcao === "abrir") {
    ctx.estado.cadastroPassageiroAberto = true;
    await responder("CADASTRO PASSAGEIRO", "🔓 *CADASTRO DE PASSAGEIROS LIBERADO!*\n\nPassageiros, digitem:\n*@cadastro Seu Nome Completo*");
  } else if (opcao === "fechar") {
    ctx.estado.cadastroPassageiroAberto = false;
    await responder("CADASTRO PASSAGEIRO", "🔒 *CADASTRO DE PASSAGEIROS FECHADO!*\n\n🚫 A janela de inscrições foi encerrada pelo administrador.");
  } else {
    await responder("ERRO", "❌ Use: `@janela_cadastro abrir` ou `@janela_cadastro fechar`.");
  }
}

/** @vincular [ID] @Passageiro — grava o LID marcado no passageiro do ID informado. */
export async function vincularLidAoPassageiro({ mensagem, parametro, responder }: ComandoAdmin): Promise<void> {
  try {
    const idDoPassageiro = parseInt(parametro, 10);
    if (isNaN(idDoPassageiro)) {
      await responder("SISTEMA", "❌ *Informe o ID numérico do passageiro.*\n\n💡 Uso correto: `@vincular [ID] @Nome`\n👉 Exemplo: `@vincular 34 @Glaucia Tomas`");
      return;
    }

    const mencoes = conteudoDaMensagem(mensagem.original.message)?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const jidMarcado = Array.isArray(mencoes) && mencoes.length > 0 ? String(mencoes[0]).trim() : String(mencoes).trim();
    if (!jidMarcado || jidMarcado === "undefined") {
      await responder("SISTEMA", "❌ *Marque o passageiro utilizando o @ do WhatsApp logo após o ID.*");
      return;
    }

    const lid = jidMarcado.match(/^(\d+)/)?.[0] || "";
    if (!lid) {
      await responder("SISTEMA", "❌ *Não foi possível extrair o identificador LID desta menção.*");
      return;
    }

    const repositorio = AppDataSource.getRepository(Passageiro);
    const passageiro = await repositorio.findOneBy({ id: idDoPassageiro });
    if (!passageiro) {
      await responder("SISTEMA", `❌ *Nenhum passageiro encontrado no banco com o ID \`${idDoPassageiro}\`.*`);
      return;
    }

    await repositorio.createQueryBuilder().update(Passageiro).set({ whatsAppLid: lid }).where("id = :id", { id: passageiro.id }).execute();
    console.log(`✅ [VÍNCULO POR ID] ${passageiro.nome} (ID ${passageiro.id}, ${passageiro.telefoneWhatsApp}) → LID ${lid}`);

    await responder("SISTEMA",
      `✅ *LID vinculado com sucesso!*\n\n🆔 ID Banco: \`${passageiro.id}\`\n👤 Passageiro: *${passageiro.nome}*\n📞 Telefone: \`${passageiro.telefoneWhatsApp}\`\n🧩 LID Gravado: \`${lid}\``);
  } catch (erro: any) {
    console.error(`❌ [FALHA NO COMANDO VINCULAR]:`, erro);
    await responder("SISTEMA", `💥 *Falha Crítica:* ${erro.message}`);
  }
}

/** @ativar / @inativar @Motorista */
export async function alterarStatusDoMotorista({ acao, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  if (!lidMencionado) {
    await responder("ERRO", "❌ Identificação ausente. Marque o motorista.");
    return;
  }
  try {
    const motorista = await MotoristaService.buscarPorLid(lidMencionado);
    if (!motorista) {
      await responder("ERRO", "❌ Motorista não encontrado no banco de dados.");
      return;
    }
    const ativo = acao === "@ativar";
    await MotoristaService.alterarStatusAtivo(motorista.whatsAppLid || "", ativo);
    await responder("STATUS", `👤 O motorista *${motorista.nome}* foi alterado para: ${ativo ? "✅ Ativo" : "🚫 Inativo"}.`);
  } catch (erro: unknown) {
    console.error(`[ERRO ${acao}]:`, erro);
    await responder("ERRO", `❌ Falha ao alterar status: ${(erro as Error).message}`);
  }
}
