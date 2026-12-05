/**
 * Leitura dos comandos do passageiro (função pura):
 *   @solicitação ida 25 04h00     @solicitacao volta 3 18:30     @cancelar ida 25
 * O horário é quando o passageiro precisa chegar ao trabalho (opcional).
 */
export type Operacao = "CONFIRMAR" | "CANCELAR";
export type TipoTurno = "IDA" | "VOLTA";

export interface PedidoDeCorrida {
  operacao: Operacao;
  dia: number;
  tipoTurno: TipoTurno;
  /** "HH:MM" ou null quando não informado. */
  horario: string | null;
}

export type LeituraDoPedido =
  | { tipo: "pedido"; pedido: PedidoDeCorrida }
  | { tipo: "formatoInvalido"; comando: "@solicitação" | "@cancelar"; motivo: string }
  | null;

const semAcentos = (texto: string) => texto.normalize("NFD").replace(/[̀-ͯ]/g, "");
const HORARIO = /\b(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b/i;

export function lerPedido(texto: string): LeituraDoPedido {
  const normalizado = semAcentos(texto).trim().toLowerCase();
  const ehSolicitacao = /^@solicitacao\b/.test(normalizado);
  const ehCancelamento = /^@cancelar\b/.test(normalizado);
  if (!ehSolicitacao && !ehCancelamento) return null;

  const comando = ehSolicitacao ? "@solicitação" : "@cancelar";
  let resto = normalizado.replace(/^@(solicitacao|cancelar)\b/, " ");

  let horario: string | null = null;
  const encontrado = resto.match(HORARIO);
  if (encontrado) {
    const hora = Number(encontrado[1]);
    const minuto = Number(encontrado[2] ?? 0);
    if (hora > 23 || minuto > 59) return { tipo: "formatoInvalido", comando, motivo: "Horário inválido." };
    horario = `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
    resto = resto.replace(encontrado[0], " ");
  }

  const turno = resto.match(/\b(ida|volta)\b/)?.[1];
  const diaTexto = resto.match(/\b(\d{1,2})\b/)?.[1];
  const dia = diaTexto ? Number(diaTexto) : NaN;
  if (!turno) return { tipo: "formatoInvalido", comando, motivo: "Informe se é ida ou volta." };
  if (!(dia >= 1 && dia <= 31)) return { tipo: "formatoInvalido", comando, motivo: "Informe o dia (1 a 31)." };

  return {
    tipo: "pedido",
    pedido: { operacao: ehSolicitacao ? "CONFIRMAR" : "CANCELAR", dia, tipoTurno: turno === "volta" ? "VOLTA" : "IDA", horario },
  };
}

/** "04:00" → "04h00" (como aparece nas mensagens). */
/** "03h10", "3:10" ou "3h" → "03:10"; inválido → null. */
export function horarioValido(horario: string): string | null {
  const achado = String(horario || "").trim().match(/^(\d{1,2})\s*[h:]\s*(\d{2})?$/i);
  if (!achado) return null;
  const hora = Number(achado[1]);
  const minuto = Number(achado[2] ?? 0);
  if (hora > 23 || minuto > 59) return null;
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

export function horarioParaTexto(horario: string | null | undefined): string {
  return horario ? horario.replace(":", "h") : "";
}

/** Exemplo de uso mostrado quando o formato está errado. */
export function exemploDeUso(comando: "@solicitação" | "@cancelar"): string {
  return comando === "@solicitação"
    ? "Use:\n`@solicitação ida|volta [dia] [horário]`\n\n💡 Exemplo: `@solicitação ida 25 04h00`"
    : "Use:\n`@cancelar ida|volta [dia]`\n\n💡 Exemplo: `@cancelar ida 25`";
}
