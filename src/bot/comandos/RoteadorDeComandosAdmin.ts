import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";
import { ehAdministrador } from "../fluxos/ExtracaoDeLid";
import { ExecutorDeComando, montarComando } from "./ComandoAdmin";
import {
  abrirCadastroDeMotoristas, alterarStatusDoMotorista, fecharCadastroDeMotoristas,
  janelaDeCadastroDePassageiros, vincularLidAoPassageiro,
} from "./ComandosDeCadastro";
import {
  adicionarNaFila, definirTipoDoDia, inserirNaPosicao, limparTipoDoDia, listarDiasMarcados, removerDaFila,
} from "./ComandosDeFilaECalendario";
import { notificarMotorista, publicarEspelho, refazerEscala } from "./ComandosDeEscala";
import { alternarBackupPermanente, configurarSistemas, mostrarEscalaRotativa, publicarListaGeral, refazerEscalaRotativa } from "./ComandosDeSistemas";
import { desfazerTroca, listarResponsaveis, trocarMotorista } from "./ComandosDeResponsavel";
import { bloquearAceite, liberarCorridas, listarCorridas } from "./ComandosDeCorridas";
import { enviarInstrucaoAosPassageiros, enviarMenuDeAjuda, listarMotoristas, listarPassageiros } from "./ComandosDeListagem";

/** Comandos que pertencem aos passageiros: nunca passam pela checagem de admin. */
const COMANDOS_DE_PASSAGEIRO = ["@solicitacao", "@cancelar", "@cadastro"];

/**
 * Comandos do administrador. A ordem importa só para o "@extrair_lid":
 * nos comandos marcados com `extrairLidTemPrioridade`, se o texto também
 * contiver "@extrair_lid", vale a extração (comportamento herdado).
 */
const COMANDOS: Record<string, { executar?: ExecutorDeComando; extrairLidTemPrioridade?: boolean }> = {
  "@motoristas": { executar: listarMotoristas },
  "@abrir_cadastro": { executar: abrirCadastroDeMotoristas },
  "@fechar_cadastro": { executar: fecharCadastroDeMotoristas },
  "@tipo_dia": { executar: definirTipoDoDia },
  "@limpar_dia": { executar: limparTipoDoDia },
  "@listar_feriados": { executar: listarDiasMarcados },
  "@add": { executar: adicionarNaFila },
  "@inserir": { executar: inserirNaPosicao },
  "@remover": { executar: removerDaFila },
  "@notificar": { executar: notificarMotorista },
  "@ativar": { executar: alterarStatusDoMotorista },
  "@inativar": { executar: alterarStatusDoMotorista },
  // Reconhecido, mas sem ação própria: segue para os fluxos de passageiro.
  "@notificacao": { extrairLidTemPrioridade: true },
  "@extrair_lid": { extrairLidTemPrioridade: true },
  "@refazer": { executar: refazerEscala("@refazer"), extrairLidTemPrioridade: true },
  "@tarde": { executar: publicarEspelho("tarde"), extrairLidTemPrioridade: true },
  "@madrugada": { executar: publicarEspelho("madrugada"), extrairLidTemPrioridade: true },
  "@escala_completa": { executar: publicarEspelho("completa"), extrairLidTemPrioridade: true },
  "@escala": { executar: refazerEscala("@escala"), extrairLidTemPrioridade: true },
  "@vincular": { executar: vincularLidAoPassageiro, extrairLidTemPrioridade: true },
  "@janela_cadastro": { executar: janelaDeCadastroDePassageiros, extrairLidTemPrioridade: true },
  "@passageiros": { executar: listarPassageiros, extrairLidTemPrioridade: true },
  "@ajuda_admin": { executar: enviarMenuDeAjuda, extrairLidTemPrioridade: true },
  "@ajuda": { executar: enviarMenuDeAjuda, extrairLidTemPrioridade: true },
  "@instrucao_solicitacao": { executar: enviarInstrucaoAosPassageiros, extrairLidTemPrioridade: true },
  "@instrucao": { executar: enviarInstrucaoAosPassageiros, extrairLidTemPrioridade: true },
  // Sistemas de escala (joinha × rotativa)
  "@sistema": { executar: configurarSistemas },
  "@rotativa": { executar: mostrarEscalaRotativa },
  "@rotativa_madrugada": { executar: publicarListaGeral("ROTA_MADRUGADA") },
  "@lista_tarde": { executar: publicarListaGeral("ROTA_TARDE") },
  "@lista_madrugada": { executar: publicarListaGeral("ROTA_MADRUGADA") },
  "@refazer_rotativa": { executar: refazerEscalaRotativa },
  "@backup_permanente": { executar: alternarBackupPermanente },
  // Motorista responsável do dia
  "@responsaveis": { executar: listarResponsaveis },
  "@trocar_motorista": { executar: trocarMotorista },
  "@desfazer_troca": { executar: desfazerTroca },
  // Corridas e split
  "@corridas": { executar: listarCorridas },
  "@liberar": { executar: liberarCorridas },
  "@bloquear_aceite": { executar: bloquearAceite },
};

export function ehComandoAdminConhecido(acao: string): boolean {
  return Object.prototype.hasOwnProperty.call(COMANDOS, acao);
}

/**
 * Executa o comando se ele for de administrador e o autor for administrador.
 * @returns true quando a mensagem foi tratada aqui.
 */
export async function tratarComandoAdmin(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  if (!mensagem.chatId) return false;

  const minusculo = mensagem.texto.toLowerCase().trim();
  if (COMANDOS_DE_PASSAGEIRO.some(prefixo => minusculo.startsWith(prefixo))) return false;

  const comando = montarComando(ctx, mensagem);
  if (!ehComandoAdminConhecido(comando.acao)) return false;
  if (!(await ehAdministrador(ctx, mensagem))) {
    console.warn(`⚠️ [COMANDO IGNORADO] ${comando.acao} de ${mensagem.autorLid}: não está na tabela administrador (whatsappLid/telefoneWhatsApp).`);
    return false;
  }

  const definicao = COMANDOS[comando.acao];
  try {
    if (definicao.extrairLidTemPrioridade && mensagem.texto.includes("@extrair_lid")) {
      console.log(`🔍 [EXTRAÇÃO DE LID] ID do chat detectado: ${mensagem.chatId}`);
      await comando.responder("SISTEMA", `✅ *LID extraído com sucesso no console do servidor!*\n\n📌 ID: \`${mensagem.chatId}\``);
      return true;
    }
    if (!definicao.executar) return false;
    await definicao.executar(comando);
  } catch (erro) {
    console.error(`[ERRO COMANDO ${comando.acao}]`, erro);
  }
  return true;
}
