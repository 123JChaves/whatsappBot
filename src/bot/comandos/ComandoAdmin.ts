import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";
import { lidPuro } from "../../utils/whatsapp/IdentificadoresWhatsApp";

/** Dados de um comando de administrador já separado em ação e parâmetros. */
export interface ComandoAdmin {
  ctx: ContextoDoBot;
  mensagem: MensagemRecebida;
  /** Texto completo do comando. */
  texto: string;
  /** Primeira palavra, ex.: "@tarde". */
  acao: string;
  /** Segunda palavra, ex.: "25". */
  parametro: string;
  partes: string[];
  chatId: string;
  /** LID (sem domínio) do primeiro contato marcado, ou null. */
  lidMencionado: string | null;
  responder(titulo: string, conteudo: string): Promise<void>;
}

export type ExecutorDeComando = (comando: ComandoAdmin) => Promise<void>;

export function montarComando(ctx: ContextoDoBot, mensagem: MensagemRecebida): ComandoAdmin {
  const partes = mensagem.texto.trim().split(/\s+/);
  const primeiraMencao = mensagem.mencoes[0];
  return {
    ctx,
    mensagem,
    texto: mensagem.texto,
    acao: partes[0],
    parametro: partes[1],
    partes,
    chatId: mensagem.chatId,
    lidMencionado: primeiraMencao ? lidPuro(primeiraMencao) : null,
    responder: (titulo, conteudo) => ctx.mensageiro.enviarComTitulo(mensagem.chatId, titulo, conteudo),
  };
}

/** Número do dia no fim do comando ("@add Fulano 25" → 25). */
export function diaNoFimDoComando(texto: string): number | undefined {
  const encontrado = texto.match(/\s+(\d+)$/);
  return encontrado ? parseInt(encontrado[1], 10) : undefined;
}

/** Dia (1–31) informado como parâmetro, ou null se inválido. */
export function diaValido(parametro: string): number | null {
  const dia = parseInt(parametro, 10);
  return isNaN(dia) || dia < 1 || dia > 31 ? null : dia;
}

export const doisDigitos = (n: number) => n.toString().padStart(2, "0");
