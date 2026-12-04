/**
 * Funções puras para lidar com os identificadores do WhatsApp (JID/LID).
 *
 * Formatos recebidos do Baileys:
 *  - "5551999999999@s.whatsapp.net"  telefone clássico
 *  - "203998179098859:12@lid"        LID com a porta do aparelho (":12")
 *  - "120363148753902178@g.us"       grupo
 */

const SUFIXO_PORTA_APARELHO = /:[0-9]+/;
const CARACTERES_INVISIVEIS = new RegExp("[\\u2000-\\u200B\\u2028\\u2029\\uFEFF]", "g");

/** Remove a porta do aparelho (":12") e mantém o domínio. */
export function semPortaDoAparelho(id: string): string {
  return id.replace(SUFIXO_PORTA_APARELHO, "");
}

/** Só a parte numérica antes do "@", sem a porta do aparelho. */
export function lidPuro(id: string): string {
  return semPortaDoAparelho(id).split("@")[0];
}

/** Autor sem porta e sem domínio, como o bot usa para buscar no banco. */
export function autorSemDominio(idBruto: string): string {
  return idBruto.split("@")[0].split(":")[0].trim();
}

/** JID para mencionar/enviar a um LID gravado no banco (com ou sem "@lid"). */
export function jidDoLid(lid: string): string {
  return lid.includes("@") ? lid : `${lid}@lid`;
}

/** JID de telefone clássico a partir de qualquer texto com dígitos. */
export function jidDoTelefone(telefone: string): string {
  return `${String(telefone).replace(/\D/g, "")}@s.whatsapp.net`;
}

export function ehGrupo(jid: string): boolean {
  return jid.endsWith("@g.us");
}

/** Remove espaços invisíveis que quebram a leitura dos comandos. */
export function semCaracteresInvisiveis(texto: string): string {
  return texto.replace(CARACTERES_INVISIVEIS, "").trim();
}
