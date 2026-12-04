import { AppDataSource } from "../../data-source";
import { Administrador } from "../../models/Administrador";
import { jidDoLid, jidDoTelefone } from "../../utils/whatsapp/IdentificadoresWhatsApp";
import { FilaDeEnvio } from "./FilaDeEnvio";

/**
 * Saída dos avisos automáticos das corridas pelo WhatsApp.
 * O bot configura a fila e o grupo dos motoristas quando conecta;
 * antes disso (ou nos testes), os avisos só vão para o log.
 */
interface Configuracao {
  fila: FilaDeEnvio;
  grupoDosMotoristas: string;
}

let configuracao: Configuracao | null = null;

export function configurarAvisosDeCorrida(nova: Configuracao): void {
  configuracao = nova;
}

function enfileirar(destino: string, texto: string, mencoes?: string[]): void {
  if (!configuracao) {
    console.log(`[AVISO DE CORRIDA sem WhatsApp] ${destino}: ${texto.split("\n")[0]}`);
    return;
  }
  configuracao.fila.enfileirar(destino, texto, mencoes);
}

/** JID de quem tem LID (preferido) ou telefone. */
export function jidDaPessoa(pessoa: { whatsAppLid?: string | null; whatsappLid?: string | null; telefoneWhatsApp?: string | null }): string | null {
  const lid = pessoa.whatsAppLid ?? pessoa.whatsappLid;
  if (lid && lid.trim()) return jidDoLid(lid.trim());
  const telefone = (pessoa.telefoneWhatsApp || "").replace(/\D/g, "");
  return telefone ? jidDoTelefone(telefone) : null;
}

export const avisos = {
  /** Resposta no chat (ex.: ao passageiro no grupo), pela fila de 20 s. */
  noChat(destino: string, texto: string, mencoes?: string[]): void {
    if (destino) enfileirar(destino, texto, mencoes);
  },

  paraOGrupoDosMotoristas(texto: string): void {
    if (configuracao?.grupoDosMotoristas) enfileirar(configuracao.grupoDosMotoristas, texto);
    else enfileirar("grupo-dos-motoristas", texto);
  },

  paraPessoa(pessoa: Parameters<typeof jidDaPessoa>[0], texto: string, mencoes?: string[]): void {
    const jid = jidDaPessoa(pessoa);
    if (jid) enfileirar(jid, texto, mencoes?.length ? mencoes : undefined);
  },

  /** No grupo do passageiro, mencionando-o (quando houver LID). */
  paraPassageiroNoGrupo(grupo: string | null, passageiro: { nome: string; whatsAppLid?: string | null }, texto: string): void {
    if (!grupo) return;
    const lid = passageiro.whatsAppLid?.trim();
    enfileirar(grupo, texto, lid ? [jidDoLid(lid)] : undefined);
  },

  /** Uma mensagem no grupo mencionando vários passageiros. */
  paraPassageirosNoGrupo(grupo: string | null, passageiros: { whatsAppLid?: string | null }[], texto: string): void {
    if (!grupo) return;
    const mencoes = passageiros.map(p => p.whatsAppLid?.trim()).filter((l): l is string => !!l).map(jidDoLid);
    enfileirar(grupo, texto, mencoes.length ? mencoes : undefined);
  },

  async paraOsAdministradores(texto: string): Promise<void> {
    const administradores = await AppDataSource.getRepository(Administrador).find();
    for (const admin of administradores) {
      const jid = jidDaPessoa(admin);
      if (jid) enfileirar(jid, texto);
    }
  },
};
