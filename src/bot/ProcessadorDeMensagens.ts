import { proto } from "@whiskeysockets/baileys";
import { ContextoDoBot } from "./ContextoDoBot";
import { interpretarMensagem, MensagemRecebida, textoDaMensagem, TOLERANCIA_MENSAGEM_ANTIGA_SEGUNDOS } from "./mensagens/MensagemRecebida";
import { vincularPelaMensagem } from "./mensagens/VinculoDeLid";
import { tratarExtracaoDeLid } from "./fluxos/ExtracaoDeLid";
import { tratarComandoAdmin } from "./comandos/RoteadorDeComandosAdmin";
import { tratarCadastroDeMotorista, tratarCadastroDePassageiro } from "./fluxos/CadastroPeloGrupo";
import { tratarJoinha } from "./fluxos/JoinhaDosMotoristas";
import { tratarSolicitacaoDoPassageiro } from "./fluxos/SolicitacaoDosPassageiros";
import { tratarConsultaDoMotorista } from "./fluxos/ConsultaDoMotorista";

type Fluxo = (ctx: ContextoDoBot, mensagem: MensagemRecebida) => Promise<boolean>;

/**
 * Ordem de tratamento de cada mensagem recebida. O primeiro fluxo que
 * devolver true encerra o processamento da mensagem.
 */
const FLUXOS_GLOBAIS: Fluxo[] = [
  tratarExtracaoDeLid,
  (ctx, m) => m.texto.startsWith("@") ? tratarComandoAdmin(ctx, m) : Promise.resolve(false),
  tratarConsultaDoMotorista,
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
    registrarComando(bruta, mensagem);
    if (!mensagem) continue;
    await processarMensagem(ctx, mensagem);
  }
}

/**
 * Registro enxuto no log só dos comandos (texto começando com "@"): se o bot recebeu,
 * a idade da mensagem e, quando descarta, o motivo. Serve para diagnosticar "o bot não responde".
 */
function registrarComando(bruta: proto.IWebMessageInfo, mensagem: MensagemRecebida | null): void {
  const texto = textoDaMensagem(bruta.message);
  if (!texto.startsWith("@")) return;
  const idade = Math.round(Date.now() / 1000 - Number(bruta.messageTimestamp || Date.now() / 1000));
  const comando = texto.split(/\s+/)[0];
  if (mensagem) {
    console.log(`📥 [COMANDO] ${comando} chat=${mensagem.chatId} autor=${mensagem.autorLid} idade=${idade}s`);
    return;
  }
  const motivo = idade > TOLERANCIA_MENSAGEM_ANTIGA_SEGUNDOS
    ? `mensagem com ${idade}s (limite ${TOLERANCIA_MENSAGEM_ANTIGA_SEGUNDOS}s) — confira o relógio: npm run docker:relogio`
    : "sem autor identificado";
  console.warn(`⚠️ [COMANDO DESCARTADO] ${comando} chat=${bruta.key?.remoteJid} → ${motivo}`);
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
