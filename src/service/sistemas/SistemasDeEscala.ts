import { AppDataSource } from "../../data-source";
import { ConfiguracaoSistema } from "../../models/ConfiguracaoSistema";
import { CanaisEventos, eventBus } from "../../infra/eventos/EventBus";

/**
 * Liga/desliga dos dois sistemas de escala. Cada um funciona de forma independente
 * e fica no estado escolhido até o administrador mudar (o valor fica gravado no banco).
 *  - JOINHA:   fila pelo 👍 no grupo, banimentos, escala das 20:25 (padrão: ligado)
 *  - ROTATIVA: rodízio diário dos motoristas fixos (padrão: desligado)
 */
export type SistemaDeEscala = "JOINHA" | "ROTATIVA";
export type EstadoDosSistemas = Record<SistemaDeEscala, boolean>;

const CHAVES: Record<SistemaDeEscala, string> = {
  JOINHA: "SISTEMA_JOINHA_ATIVO",
  ROTATIVA: "SISTEMA_ROTATIVA_ATIVO",
};

/** Sem configuração gravada, o sistema continua como sempre foi: só o joinha. */
const PADRAO: EstadoDosSistemas = { JOINHA: true, ROTATIVA: false };

const NOMES_ACEITOS: Record<string, SistemaDeEscala> = {
  joinha: "JOINHA", joinhas: "JOINHA", joia: "JOINHA",
  rotativa: "ROTATIVA", rotativo: "ROTATIVA", rodizio: "ROTATIVA",
};
const LIGAR = ["ligar", "ligado", "on", "ativar", "ativo", "sim"];
const DESLIGAR = ["desligar", "desligado", "off", "desativar", "inativo", "nao", "não"];

let cache: EstadoDosSistemas | null = null;

export function sistemaPeloNome(texto: string): SistemaDeEscala | null {
  return NOMES_ACEITOS[(texto || "").toLowerCase()] ?? null;
}

/** "ligar"/"desligar" (e sinônimos) → true/false; outro texto → null. */
export function ligadoPeloTexto(texto: string): boolean | null {
  const valor = (texto || "").toLowerCase();
  if (LIGAR.includes(valor)) return true;
  if (DESLIGAR.includes(valor)) return false;
  return null;
}

export async function estadoDosSistemas(): Promise<EstadoDosSistemas> {
  if (cache) return { ...cache };
  const registros = await AppDataSource.getRepository(ConfiguracaoSistema).find();
  const estado = { ...PADRAO };
  for (const sistema of Object.keys(CHAVES) as SistemaDeEscala[]) {
    const registro = registros.find(r => r.chave === CHAVES[sistema]);
    if (registro) estado[sistema] = registro.valor === "true";
  }
  cache = estado;
  return { ...estado };
}

export async function sistemaAtivo(sistema: SistemaDeEscala): Promise<boolean> {
  return (await estadoDosSistemas())[sistema];
}

export async function definirSistema(sistema: SistemaDeEscala, ativo: boolean, origem: string): Promise<EstadoDosSistemas> {
  await AppDataSource.getRepository(ConfiguracaoSistema).save({ chave: CHAVES[sistema], valor: String(ativo) });
  cache = null;
  await eventBus.publicar(CanaisEventos.SISTEMA_ESCALA_ALTERADO, { sistema, ativo, origem });
  return estadoDosSistemas();
}

export function textoDoEstado(estado: EstadoDosSistemas): string {
  const linha = (nome: string, ligado: boolean) => `${ligado ? "🟢" : "🔴"} *${nome}:* ${ligado ? "LIGADA" : "DESLIGADA"}`;
  return [
    linha("Escala por joinhas", estado.JOINHA),
    linha("Escala rotativa", estado.ROTATIVA),
    "",
    "Para mudar: `@sistema joinha ligar|desligar` ou `@sistema rotativa ligar|desligar`",
  ].join("\n");
}

/** Só para testes. */
export function limparCacheDosSistemas(): void {
  cache = null;
}
