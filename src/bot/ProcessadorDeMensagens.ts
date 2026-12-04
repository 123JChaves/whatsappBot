import { proto } from "@whiskeysockets/baileys";
import { ContextoDoBot } from "./ContextoDoBot";
import { interpretarMensagem, MensagemRecebida } from "./mensagens/MensagemRecebida";
import { vincularPelaMensagem } from "./mensagens/VinculoDeLid";
import { tratarExtracaoDeLid } from "./fluxos/ExtracaoDeLid";
import { tratarComandoAdmin } from "./comandos/RoteadorDeComandosAdmin";
import { tratarCadastroDeMotorista, tratarCadastroDePassageiro } from "./fluxos/CadastroPeloGrupo";
import { tratarJoinha } from "./fluxos/JoinhaDosMotoristas";
import { tratarSolicitacaoDoPassageiro } from "./fluxos/SolicitacaoDosPassageiros";

type Fluxo = (ctx: ContextoDoBot, mensagem: MensagemRecebida) => Promise<boolean>;

/**
 * Ordem de tratamento de cada mensagem recebida. O primeiro fluxo que
 * devolver true encerra o processamento da mensagem.
 */
const FLUXOS_GLOBAIS: Fluxo[] = [
  tratarExtracaoDeLid,
  (ctx, m) => m.texto.startsWith("@") ? tratarComandoAdmin(ctx, m) : Promise.resolve(false),
  tratarCadastroDePassageiro,
];

/** Fluxos da operação diária; um erro aqui é avisado no grupo de passageiros. */
const FLUXOS_DA_OPERACAO: Fluxo[] = [
  tratarCadastroDeMotorista,
  tratarJoinha,
  tratarSolicitacaoDoPassageiro,
];

export async function processarMensagens(ctx: ContextoDoBot, mensagens: proto.IWebMessageInfo[]): Promise<void> {
  for (const bruta of mensagens) {
    const mensagem = interpretarMensagem(bruta, ctx.socket()?.user as any);
    if (!mensagem) continue;
    await processarMensagem(ctx, mensagem);
  }
}

async function processarMensagem(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<void> {
  for (const fluxo of FLUXOS_GLOBAIS) {
    if (await fluxo(ctx, mensagem)) return;
  }

  vincularPelaMensagem(mensagem.participanteBruto, mensagem.autorLid);

  try {
    for (const fluxo of FLUXOS_DA_OPERACAO) {
      if (await fluxo(ctx, mensagem)) return;
    }
  } catch (erro: any) {
    console.error("❌ Falha crítica no loop interno:", erro.message);
    if (ctx.grupos.passageiros.includes(mensagem.chatId)) {
      await ctx.mensageiro.enviarComTitulo(mensagem.chatId, "AVISO", `❌ Erro no processamento: ${erro.message}`);
    }
  }
}
