import * as bcrypt from "bcrypt";
import * as jwt from "jsonwebtoken";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";

/**
 * Login do app dos motoristas: telefone do WhatsApp + senha definida pelo admin.
 * O token leva tipo "MOTORISTA" e não vale nas rotas de gestão (e vice-versa).
 */
export class ErroDeAcesso extends Error {}

export const TAMANHO_MINIMO_DA_SENHA = 6;
const VALIDADE_DO_TOKEN = "30d";

export interface TokenDoMotorista {
  motoristaId: number;
  tipo: "MOTORISTA";
}

function segredo(): string {
  const valor = process.env.JWT_SECRET;
  if (!valor) throw new Error("JWT_SECRET não definido.");
  return valor;
}

/** Só os dígitos; aceita com ou sem o 55 do Brasil. */
export function telefonesParaBusca(telefone: string): string[] {
  const digitos = String(telefone || "").replace(/\D/g, "");
  if (!digitos) return [];
  return digitos.startsWith("55") ? [digitos, digitos.slice(2)] : [digitos, `55${digitos}`];
}

export async function entrar(telefone: string, senha: string): Promise<{ token: string; motorista: { id: number; nome: string; disponivel: boolean } }> {
  const opcoes = telefonesParaBusca(telefone);
  if (opcoes.length === 0 || !senha) throw new ErroDeAcesso("Informe o telefone e a senha.");

  const motorista = await AppDataSource.getRepository(Motorista).createQueryBuilder("m")
    .addSelect("m.senhaApp")
    .where("m.telefoneWhatsApp IN (:...opcoes)", { opcoes })
    .getOne();

  const valida = motorista?.senhaApp ? await bcrypt.compare(senha, motorista.senhaApp) : false;
  if (!motorista || !valida) throw new ErroDeAcesso("Telefone ou senha incorretos.");
  if (!motorista.ativo) throw new ErroDeAcesso("Motorista inativo. Fale com o administrador.");

  const conteudo: TokenDoMotorista = { motoristaId: motorista.id, tipo: "MOTORISTA" };
  const token = jwt.sign(conteudo, segredo(), { expiresIn: VALIDADE_DO_TOKEN });
  return { token, motorista: { id: motorista.id, nome: motorista.nome, disponivel: motorista.disponivelNoApp !== false } };
}

export function lerToken(token: string): TokenDoMotorista {
  const conteudo = jwt.verify(token, segredo()) as Partial<TokenDoMotorista>;
  if (conteudo.tipo !== "MOTORISTA" || !conteudo.motoristaId) throw new ErroDeAcesso("Token inválido para o app dos motoristas.");
  return conteudo as TokenDoMotorista;
}

/** O admin define (ou redefine) a senha do app de um motorista. */
export async function definirSenha(motoristaId: number, senha: string): Promise<void> {
  if (!senha || senha.length < TAMANHO_MINIMO_DA_SENHA) {
    throw new ErroDeAcesso(`A senha precisa ter pelo menos ${TAMANHO_MINIMO_DA_SENHA} caracteres.`);
  }
  const repositorio = AppDataSource.getRepository(Motorista);
  const motorista = await repositorio.findOneBy({ id: motoristaId });
  if (!motorista) throw new ErroDeAcesso("Motorista não encontrado.");
  if (!motorista.telefoneWhatsApp) throw new ErroDeAcesso("Cadastre o telefone do motorista antes: o login do app é pelo telefone.");
  await repositorio.update({ id: motoristaId }, { senhaApp: await bcrypt.hash(senha, 10), senhaAppDefinidaEm: new Date() });
}

export async function registrarPush(motoristaId: number, token: string | null): Promise<void> {
  if (token !== null && !/^Expo(nent)?PushToken\[.+\]$/.test(token)) throw new ErroDeAcesso("Token de push inválido.");
  await AppDataSource.getRepository(Motorista).update({ id: motoristaId }, { expoPushToken: token });
}
