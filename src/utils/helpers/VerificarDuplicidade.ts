import { FindOptionsWhere, ObjectLiteral, Not } from "typeorm"; 
import IDuplicidade from "../../interfaces/IDuplicidade"; 
import RequisicaoInvalidaErro from "../../error/RequisicaoInvalida.400"; 

/**
 * Barra o cadastro/edição quando já existe um registro igual.
 * Padrão: a COMBINAÇÃO dos campos precisa ser única (nome + cidade, nome + estado...).
 * Com modo "qualquerCampo", cada campo é único sozinho (CPF, e-mail...).
 * Campos vazios (undefined/null/"") são ignorados: no TypeORM eles virariam "qualquer valor".
 */
const VerificarDuplicidade = async <T extends ObjectLiteral & { id: string | number }>( 
  opcoes: IDuplicidade<T> 
): Promise<void> => { 
  const { repositorio, dados, idParaIgnorar, modo = "combinacao" } = opcoes; 
  const chaves = Object.keys(dados).filter((chave) => {
    const valor = (dados as Record<string, unknown>)[chave];
    return valor !== undefined && valor !== null && valor !== "";
  });
  if (chaves.length === 0) return; 

  const comIdIgnorado = (condicao: FindOptionsWhere<T>): FindOptionsWhere<T> => {
    if (idParaIgnorar !== undefined) {
      condicao.id = Not(idParaIgnorar) as FindOptionsWhere<T>['id'];
    }
    return condicao;
  };

  const condicoes: FindOptionsWhere<T>[] = modo === "qualquerCampo"
    ? chaves.map((chave) => comIdIgnorado({ [chave]: (dados as Record<string, unknown>)[chave] } as FindOptionsWhere<T>))
    : [comIdIgnorado(Object.fromEntries(chaves.map((chave) => [chave, (dados as Record<string, unknown>)[chave]])) as FindOptionsWhere<T>)];

  const conflito = await repositorio.findOne({ where: condicoes }); 
  if (!conflito) return;

  if (modo === "qualquerCampo") {
    // Descobre qual dos campos causou o conflito comparando os valores
    const campoConflitante = chaves.find(
      (chave) => String(conflito[chave]) === String((dados as Record<string, unknown>)[chave])
    );
    throw new RequisicaoInvalidaErro(campoConflitante 
      ? `O campo ${campoConflitante} já está cadastrado no sistema.`
      : `Este registro já consta no sistema.`);
  }
  throw new RequisicaoInvalidaErro(chaves.length > 1 
    ? `Este registro já consta no sistema.` 
    : `O campo ${chaves[0]} já está cadastrado no sistema.`); 
}; 

export default VerificarDuplicidade;
