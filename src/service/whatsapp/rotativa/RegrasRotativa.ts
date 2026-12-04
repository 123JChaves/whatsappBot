import { CategoriaRotativa } from "../../../models/EscalaRotativaDia";

/**
 * Regras puras da escala rotativa.
 *
 * Datas: a escala publicada no dia D (16h00) vale para
 *   - as rotas da TARDE executadas no próprio dia D;
 *   - as rotas da MADRUGADA executadas no dia D+1.
 *
 * Quem entra:
 * - Só motoristas ATIVOS que PODEM fazer rota. Quem não pode fazer rota fica fora
 *   da escala rotativa inteira (não é rota, nem backup, nem backup permanente).
 * - Entre esses, quem é backup permanente fica fora do rodízio, sempre no fim.
 *
 * Rodízio:
 * - A cada dia a fila gira uma posição: o 1º vira 2º, ..., e o último vira o 1º.
 * - As primeiras posições (tantas quanto o maior número de rotas da tarde ou da
 *   madrugada) fazem ROTA; as demais ficam no BACKUP.
 */

export interface MotoristaParaRodizio {
  id: number;
  ativo: boolean;
  podeFazerRota?: boolean | null;
  backupPermanente?: boolean | null;
}

/** Separa quem gira no rodízio e quem é backup permanente; os demais ficam de fora. */
export function separarMotoristas(motoristas: MotoristaParaRodizio[]): { doRodizio: number[]; permanentes: number[] } {
  const participam = motoristas.filter(m => m.ativo && m.podeFazerRota === true);
  return {
    doRodizio: participam.filter(m => !m.backupPermanente).map(m => m.id),
    permanentes: participam.filter(m => m.backupPermanente).map(m => m.id),
  };
}

/** Gira a fila `passos` dias para a frente (o último passa a ser o primeiro). */
export function girarFila<T>(fila: T[], passos: number): T[] {
  const n = fila.length;
  if (n === 0) return [];
  const deslocamento = ((passos % n) + n) % n;
  return fila.map((_, i) => fila[(i - deslocamento + n) % n]);
}

/**
 * Ajusta a fila de um dia anterior aos motoristas de hoje:
 * mantém a ordem de quem continua, tira quem saiu e põe quem entrou no fim.
 */
export function reconciliarFila(filaAnterior: number[], motoristasDoRodizio: number[]): number[] {
  const atuais = new Set(motoristasDoRodizio);
  const mantidos = filaAnterior.filter(id => atuais.has(id));
  const novos = motoristasDoRodizio.filter(id => !mantidos.includes(id));
  return [...mantidos, ...novos];
}

/**
 * Ajusta a fila aos motoristas atuais: quem saiu sai; quem entrou começa no
 * início do backup (logo depois das posições que fazem rota).
 */
export function encaixarNovos(fila: number[], motoristasDoRodizio: number[], qtdRotas: number): { fila: number[]; novos: number[] } {
  const atuais = new Set(motoristasDoRodizio);
  const mantidos = fila.filter(id => atuais.has(id));
  const novos = motoristasDoRodizio.filter(id => !mantidos.includes(id));
  const corte = Math.min(Math.max(qtdRotas, 0), mantidos.length);
  return { fila: [...mantidos.slice(0, corte), ...novos, ...mantidos.slice(corte)], novos };
}

/**
 * Fila do dia a partir da ordem permanente: gira uma posição por dia corrido desde a
 * data base (antes dela, gira para trás) e encaixa os novos no início do backup.
 */
export function filaPelaBase(base: { dataBase: string; fila: number[] }, motoristasDoRodizio: number[], iso: string, qtdRotas = 0): { fila: number[]; novos: number[] } {
  const atuais = new Set(motoristasDoRodizio);
  const girada = girarFila(base.fila.filter(id => atuais.has(id)), diasEntre(base.dataBase, iso));
  return encaixarNovos(girada, motoristasDoRodizio, qtdRotas);
}

/** Dias corridos entre duas datas "AAAA-MM-DD" (b - a). */
export function diasEntre(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

export interface PosicaoNaEscala {
  posicao: number;
  motoristaId: number;
  categoria: CategoriaRotativa;
  rotaTardeId: number | null;
  rotaMadrugadaId: number | null;
}

/**
 * Distribui a fila do dia nas rotas (já ordenadas):
 * a posição k (até o número de rotas) faz a k-ésima rota da tarde e da madrugada.
 */
export function distribuirNasRotas(
  filaDoRodizio: number[],
  backupsPermanentes: number[],
  rotasTarde: number[],
  rotasMadrugada: number[],
): PosicaoNaEscala[] {
  const qtdRotas = Math.max(rotasTarde.length, rotasMadrugada.length);
  const doRodizio = filaDoRodizio.map((motoristaId, i): PosicaoNaEscala => {
    const fazRota = i < qtdRotas;
    return {
      posicao: i + 1,
      motoristaId,
      categoria: fazRota ? "ROTA" : "BACKUP",
      rotaTardeId: fazRota ? rotasTarde[i] ?? null : null,
      rotaMadrugadaId: fazRota ? rotasMadrugada[i] ?? null : null,
    };
  });

  const permanentes = backupsPermanentes.map((motoristaId, i): PosicaoNaEscala => ({
    posicao: filaDoRodizio.length + i + 1,
    motoristaId,
    categoria: "BACKUP_PERMANENTE",
    rotaTardeId: null,
    rotaMadrugadaId: null,
  }));
  return [...doRodizio, ...permanentes];
}

export interface DiaDoTexto {
  diaMes: string;
  diaSemana: string;
}

export interface LinhaDoTexto {
  posicao: number;
  nome: string;
  categoria: CategoriaRotativa;
  rotaTarde?: string;
  rotaMadrugada?: string;
}

export interface DatasDaEscala {
  publicacao: DiaDoTexto;
  /** Presente só quando há rotas da tarde cadastradas. */
  execucaoTarde: DiaDoTexto | null;
  /** Presente só quando há rotas da madrugada cadastradas. */
  execucaoMadrugada: DiaDoTexto | null;
  /** Usada quando não há rota nenhuma cadastrada. */
}

const textoDoDia = (d: DiaDoTexto) => `${d.diaSemana} (${d.diaMes})`;

/** Texto publicado no grupo dos motoristas às 16h00. */
export function textoDaEscalaRotativa(datas: DatasDaEscala, linhas: LinhaDoTexto[]): string {
  const { execucaoTarde, execucaoMadrugada } = datas;
  let texto = `📅 *Escala rotativa do dia ${datas.publicacao.diaMes}*\n`;

  // Só aparece a execução do turno que tem rotas cadastradas.
  if (execucaoTarde) texto += `🌅 *Execução:* Tarde de ${textoDoDia(execucaoTarde)}\n`;
  if (execucaoMadrugada) texto += `🌌 *Execução:* Madrugada de ${textoDoDia(execucaoMadrugada)}\n`;

  const bloco = (categoria: CategoriaRotativa) => linhas.filter(l => l.categoria === categoria);
  const rota = bloco("ROTA").map(l => {
    const rotas = [
      execucaoTarde && l.rotaTarde ? `🌅 ${l.rotaTarde}` : "",
      execucaoMadrugada && l.rotaMadrugada ? `🌌 ${l.rotaMadrugada}` : "",
    ].filter(Boolean).join(" · ");
    return `${l.posicao} ${l.nome}${rotas ? ` — ${rotas}` : ""}`;
  });
  const backup = bloco("BACKUP").map(l => `${l.posicao} ${l.nome}`);
  const permanente = bloco("BACKUP_PERMANENTE").map(l => `• ${l.nome}`);

  if (rota.length) texto += `\n*Rota*\n${rota.join("\n")}\n`;
  if (backup.length) texto += `\n*Backup*\n${backup.join("\n")}\n`;
  if (permanente.length) texto += `\n*Backup permanente*\n${permanente.join("\n")}\n`;
  return texto.trimEnd();
}
