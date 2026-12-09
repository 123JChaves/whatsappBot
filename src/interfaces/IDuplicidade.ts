import { ObjectLiteral, Repository } from "typeorm";

interface IDuplicidade <T extends ObjectLiteral> {
    repositorio: Repository<T>;
    dados: Partial<T>;
    idParaIgnorar?: number;
    /**
     * "combinacao" (padrão): conflito só se existir um registro com TODOS os campos iguais
     *   (ex.: bairro = nome + cidade; vários bairros na mesma cidade são normais).
     * "qualquerCampo": cada campo é único sozinho (ex.: CPF, e-mail e WhatsApp do administrador).
     */
    modo?: "combinacao" | "qualquerCampo";
}

export default IDuplicidade;
