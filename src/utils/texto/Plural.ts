/**
 * Concordância de número nas mensagens: singular com 1, plural com 0 ou mais de 1.
 *   plural(2, "pedido", "pedidos")        → "pedidos"
 *   quantidade(1, "pedido", "pedidos")    → "1 pedido"
 */
export function plural(n: number, singular: string, pluralDaPalavra: string): string {
  return n === 1 ? singular : pluralDaPalavra;
}

export function quantidade(n: number, singular: string, pluralDaPalavra: string): string {
  return `${n} ${plural(n, singular, pluralDaPalavra)}`;
}

/** "A", "A e B", "A, B e C". */
export function juntarNomes(nomes: string[]): string {
  return nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}
