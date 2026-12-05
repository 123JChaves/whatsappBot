import { lidPuro } from "./IdentificadoresWhatsApp";

/**
 * Número/LID do próprio bot (o WhatsApp conectado). Para mencionar o próprio número,
 * a menção usa o TELEFONE (a menção pelo LID do próprio número aparece só como número).
 */
let lidDoBot = "";
let telefoneDoBot = "";

export function definirIdentidadeDoBot(usuario: { id?: string; lid?: string } | undefined | null): void {
  lidDoBot = usuario?.lid ? lidPuro(usuario.lid).trim() : "";
  telefoneDoBot = usuario?.id ? usuario.id.split("@")[0].split(":")[0].replace(/\D/g, "") : "";
}

/** Telefone do número conectado (só dígitos; vazio antes de conectar). */
export function telefoneDoProprioBot(): string {
  return telefoneDoBot;
}

/** A pessoa (motorista/passageiro) é o próprio número do bot? */
export function ehOProprioBot(pessoa: { whatsAppLid?: string | null; telefoneWhatsApp?: string | null }): boolean {
  const lid = pessoa.whatsAppLid ? lidPuro(pessoa.whatsAppLid).trim() : "";
  if (lidDoBot && lid && lid === lidDoBot) return true;
  const telefone = (pessoa.telefoneWhatsApp || "").replace(/\D/g, "");
  if (!telefoneDoBot || telefone.length < 8) return false;
  return telefone === telefoneDoBot || (telefone.endsWith(telefoneDoBot.slice(-8)) && telefoneDoBot.endsWith(telefone.slice(-8)));
}
