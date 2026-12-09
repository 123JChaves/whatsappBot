import { Like, FindOperator } from "typeorm";
import RequisicaoInvalidaErro from "../../error/RequisicaoInvalida.400";

/** Mínimo de letras para a barra de busca do app de gestão consultar o banco. */
export const MINIMO_DE_LETRAS_DA_BUSCA = 3;
/** Máximo de opções devolvidas por busca. */
export const LIMITE_DA_BUSCA = 20;

/**
 * Lê o ?nome= da busca: exige pelo menos 3 letras e escapa % e _ (que no LIKE
 * virariam curingas). Devolve null quando não há busca.
 */
export function termoDaBusca(valor: unknown): string | null {
  if (valor === undefined || valor === null || valor === "") return null;
  const termo = String(valor).trim();
  if (termo.replace(/\s/g, "").length < MINIMO_DE_LETRAS_DA_BUSCA) {
    throw new RequisicaoInvalidaErro(`Digite pelo menos ${MINIMO_DE_LETRAS_DA_BUSCA} letras para buscar.`);
  }
  return termo;
}

/** Nomes que COMEÇAM com o termo (o MySQL já ignora maiúsculas e acentos). */
export function nomeComecandoCom(termo: string): FindOperator<string> {
  return Like(`${termo.replace(/[\\%_]/g, c => `\\${c}`)}%`);
}
