import { ehOProprioBot, telefoneDoProprioBot } from "./IdentidadeDoBot";
import { jidDoLid, jidDoTelefone } from "./IdentificadoresWhatsApp";

/**
 * Menção de verdade no WhatsApp ("@" + o identificador, com o JID na lista de menções):
 *  - o próprio número do bot: pelo telefone (pelo LID ele apareceria só como número);
 *  - quem tem LID: pelo LID;
 *  - quem só tem telefone: pelo telefone;
 *  - sem nenhum dos dois: o nome em negrito, sem "@" (não dá para mencionar).
 */
export function mencionar(pessoa: { nome: string; whatsAppLid?: string | null; telefoneWhatsApp?: string | null }, mencoes: string[]): string {
  const proprioBot = ehOProprioBot(pessoa) ? telefoneDoProprioBot() : "";
  if (proprioBot) return porTelefone(proprioBot, mencoes);

  const lid = pessoa.whatsAppLid?.trim();
  if (lid) {
    mencoes.push(jidDoLid(lid));
    return `@${lid.split("@")[0]}`;
  }
  const telefone = (pessoa.telefoneWhatsApp || "").replace(/\D/g, "");
  if (telefone.length >= 10) return porTelefone(telefone, mencoes);
  return `*${pessoa.nome}*`;
}

function porTelefone(telefone: string, mencoes: string[]): string {
  const comPais = telefone.length <= 11 ? `55${telefone}` : telefone;
  mencoes.push(jidDoTelefone(comPais));
  return `@${comPais}`;
}
