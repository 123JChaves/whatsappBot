import { vincularPeloLogDoBaileys } from "../mensagens/VinculoDeLid";

/**
 * Logger do Baileys com filtro: o Baileys registra todo o tráfego do WhatsApp,
 * e o bot só mostra no console o que interessa à operação. De quebra, aproveita
 * os logs que trazem o par telefone/LID para vincular motoristas.
 */

/** Marcas das mensagens do próprio sistema que devem aparecer no console. */
const MARCAS_DO_SISTEMA = ["✅", "📷", "🔄", "🚫", "👍"];
const COMANDO_EXTRAIR_LID = "@extrair_lid";
/** Ruído interno da criptografia do WhatsApp. */
const RUIDO_DE_SESSAO = ["SessionEntry", "Closing session", "migration"];
const RUIDO_SEM_DESTINO = ["buffer", "USync", "identity"];

type DadosDeLog = Record<string, any>;

/** Chat de origem/destino que aparece em diferentes formatos de log do Baileys. */
function chatDoLog(dados: DadosDeLog): string | undefined {
  return dados.remoteJid
    || dados.msgAttrs?.from
    || dados.key?.remoteJid
    || dados.recv?.attrs?.from
    || dados.sent?.to
    || dados.jid
    || dados.fromJid
    || dados.lidUser;
}

/**
 * Decide se a linha de log deve ser escrita.
 * @param gruposDeEscala grupos cujo tráfego pode aparecer
 */
export function deveRegistrarLog(primeiroArgumento: unknown, gruposDeEscala: string[]): boolean {
  const texto = typeof primeiroArgumento === "string" ? primeiroArgumento : JSON.stringify(primeiroArgumento || "");
  const ehExtrairLid = texto.includes(COMANDO_EXTRAIR_LID);
  const ehDoSistema = MARCAS_DO_SISTEMA.some(marca => texto.includes(marca)) || ehExtrairLid;

  if (RUIDO_DE_SESSAO.some(ruido => texto.includes(ruido))) return false;

  if (primeiroArgumento && typeof primeiroArgumento === "object" && !Array.isArray(primeiroArgumento)) {
    const dados = primeiroArgumento as DadosDeLog;
    const chat = chatDoLog(dados);
    const ehConversaPrivada = !!chat && chat.endsWith("@s.whatsapp.net");

    if (chat && !gruposDeEscala.includes(chat) && !ehExtrairLid && !ehConversaPrivada) return false;

    if (dados.pnUser && dados.lidUser) vincularPeloLogDoBaileys(String(dados.pnUser), String(dados.lidUser));

    if (!chat && RUIDO_SEM_DESTINO.some(ruido => texto.includes(ruido))) return false;
  }

  return ehDoSistema;
}

function carregarPino(): any {
  try {
    return require("pino");
  } catch {
    try {
      return require("@whiskeysockets/baileys/node_modules/pino");
    } catch {
      throw new Error("Não foi possível carregar a biblioteca de logs Pino do ecossistema.");
    }
  }
}

export function criarLoggerBaileys(gruposDeEscala: () => string[]): any {
  const pino = carregarPino();
  return pino({
    level: "debug",
    hooks: {
      logMethod(this: any, argumentos: unknown[], metodo: (msg: string, ...args: unknown[]) => void): void {
        if (argumentos.length > 0 && !deveRegistrarLog(argumentos[0], gruposDeEscala())) return;
        metodo.apply(this, argumentos as [string, ...unknown[]]);
      },
    },
  });
}
