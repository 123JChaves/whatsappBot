/**
 * Regras de calendário usadas pela escala e pelo bot.
 *
 * O bot recebe só o número do dia ("@tarde 25") e precisa descobrir o mês.
 * Duas convenções convivem no sistema:
 *  - comandos de CONSULTA (escala, fila, espelhos): dia maior que hoje = mês ANTERIOR;
 *  - comandos de PASSAGEIRO (solicitação): dia menor que hoje = mês SEGUINTE.
 */

export const FUSO_OPERACIONAL = "America/Sao_Paulo";

const NOMES_DIAS_SEMANA = [
  "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado",
];

export interface IntervaloDoDia {
  inicio: Date;
  fim: Date;
}

/** 00:00:00.000 até 23:59:59.999 do dia da data informada (horário local). */
export function intervaloDoDia(data: Date): IntervaloDoDia {
  const inicio = new Date(data);
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date(data);
  fim.setHours(23, 59, 59, 999);
  return { inicio, fim };
}

/** Soma dias à data e zera o horário. */
export function adicionarDias(base: Date, dias: number): Date {
  const data = new Date(base);
  data.setDate(data.getDate() + dias);
  data.setHours(0, 0, 0, 0);
  return data;
}

/** Data de calendário de São Paulo correspondente ao instante, à meia-noite local. */
export function meiaNoiteEmSaoPaulo(instante: Date): Date {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: FUSO_OPERACIONAL, year: "numeric", month: "numeric", day: "numeric",
  }).formatToParts(instante);
  const valor = (tipo: string) => Number(partes.find(p => p.type === tipo)?.value || 0);
  return new Date(valor("year"), valor("month") - 1, valor("day"), 0, 0, 0, 0);
}

export function hojeEmSaoPaulo(agora: Date = new Date()): Date {
  return meiaNoiteEmSaoPaulo(agora);
}

/** Hora e minuto (24h) do instante no fuso de São Paulo. */
export function horaEMinutoEmSaoPaulo(instanteMs: number): { hora: number; minuto: number } {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO_OPERACIONAL, hour: "numeric", minute: "numeric", hour12: false,
  }).formatToParts(new Date(instanteMs));
  const valor = (tipo: string) => Number(partes.find(p => p.type === tipo)?.value || 0);
  return { hora: valor("hour"), minuto: valor("minute") };
}

/**
 * Ano e mês (0-11) do dia informado na convenção de CONSULTA:
 * se o dia ainda não chegou neste mês, ele pertence ao mês anterior.
 */
export function anoMesDoDiaPassado(dia: number, agora: Date = new Date()): { ano: number; mes: number } {
  let ano = agora.getFullYear();
  let mes = agora.getMonth();
  if (dia > agora.getDate()) {
    mes -= 1;
    if (mes < 0) {
      mes = 11;
      ano -= 1;
    }
  }
  return { ano, mes };
}

/**
 * Ano e mês (0-11) do dia informado na convenção de PASSAGEIRO:
 * se o dia já passou neste mês, ele pertence ao mês seguinte.
 */
export function anoMesDoDiaFuturo(dia: number, agora: Date = new Date()): { ano: number; mes: number } {
  let ano = agora.getFullYear();
  let mes = agora.getMonth();
  if (dia < agora.getDate()) {
    mes += 1;
    if (mes > 11) {
      mes = 0;
      ano += 1;
    }
  }
  return { ano, mes };
}

/**
 * Data (meia-noite) do dia digitado em um comando de consulta.
 * Sem dia informado, devolve hoje à meia-noite.
 */
export function dataDoDiaDigitado(dia?: number, agora: Date = new Date()): Date {
  if (dia === undefined || isNaN(dia)) {
    const hoje = new Date(agora);
    hoje.setHours(0, 0, 0, 0);
    return hoje;
  }
  const { ano, mes } = anoMesDoDiaPassado(dia, agora);
  return new Date(ano, mes, dia, 0, 0, 0, 0);
}

export function nomeDoDiaDaSemana(data: Date): string {
  return NOMES_DIAS_SEMANA[data.getDay()];
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** "AAAA-MM-DD" a partir dos componentes locais (imune a fuso). */
export function dataIso(data: Date): string {
  return `${data.getFullYear()}-${doisDigitos(data.getMonth() + 1)}-${doisDigitos(data.getDate())}`;
}

/** "DD/MM" */
export function diaMes(data: Date): string {
  return `${doisDigitos(data.getDate())}/${doisDigitos(data.getMonth() + 1)}`;
}

/** "DD/MM/AAAA" */
export function diaMesAno(data: Date): string {
  return `${diaMes(data)}/${data.getFullYear()}`;
}

/** Converte "DD/MM/AAAA" em data local à meia-noite. */
export function dataDeTextoBr(dataBr: string): Date {
  const [dia, mes, ano] = dataBr.split("/").map(Number);
  return new Date(ano, mes - 1, dia, 0, 0, 0, 0);
}

export function ehFimDeSemana(data: Date): boolean {
  const dia = data.getDay();
  return dia === 0 || dia === 6;
}
