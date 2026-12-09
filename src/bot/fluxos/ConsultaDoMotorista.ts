import MotoristaService from "../../service/MotoristaService";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { lerConsulta, responderConsulta } from "../../service/appMotorista/ConsultaPeloWhatsApp";
import { autorSemDominio, ehGrupo } from "../../utils/whatsapp/IdentificadoresWhatsApp";
import { ContextoDoBot } from "../ContextoDoBot";
import { MensagemRecebida } from "../mensagens/MensagemRecebida";

/**
 * No PRIVADO do bot, o motorista pede o bloco atualizado das corridas dele:
 * "@ida_madrugada 8", "@volta_madrugada 8", "@ida_tarde", "@volta_tarde 12"...
 * O admin que usa o número do próprio bot também pode ser motorista: ele manda o
 * comando na conversa consigo mesmo ("Você"), e a resposta volta ali.
 * A resposta sai pela fila das devolutivas (5 s).
 * @returns true quando a mensagem era essa consulta.
 */
export async function tratarConsultaDoMotorista(ctx: ContextoDoBot, mensagem: MensagemRecebida): Promise<boolean> {
  const { chatId, texto } = mensagem;
  if (!chatId || ehGrupo(chatId)) return false;
  const consulta = lerConsulta(texto);
  if (!consulta) return false;

  const usuario = ctx.socket()?.user as { id?: string; lid?: string } | undefined;
  const idsDoBot = [usuario?.lid, usuario?.id].filter(Boolean).map(id => autorSemDominio(id!));
  // Do número do bot, só na conversa consigo mesmo: digitado no privado de outra
  // pessoa, a resposta iria parar na conversa dela.
  if (mensagem.doProprioBot && !idsDoBot.includes(autorSemDominio(chatId))) return false;

  const identificadores = mensagem.doProprioBot ? idsDoBot : [mensagem.autorLid];
  const motorista = await motoristaPelosIdentificadores(identificadores);
  if (!motorista || !motorista.ativo) {
    avisos.devolutiva(chatId, "AVISO\n\n⚠️ Este comando é só para motoristas cadastrados e ativos.");
    return true;
  }
  try {
    const { texto: resposta, mencoes } = await responderConsulta(motorista, consulta);
    avisos.devolutiva(chatId, resposta, mencoes);
  } catch (erro: any) {
    console.error("❌ [CONSULTA DO MOTORISTA]", erro);
    avisos.devolutiva(chatId, "AVISO\n\n❌ Não foi possível montar o bloco agora. Tente de novo em instantes.");
  }
  return true;
}

/** Procura pelo LID e, se não achar, pelo telefone (últimos 8 dígitos, com ou sem 55/nono dígito). */
async function motoristaPelosIdentificadores(identificadores: string[]): Promise<Motorista | null> {
  for (const id of identificadores) {
    const peloLid = await MotoristaService.buscarPorLid(id);
    if (peloLid) return peloLid;
  }
  const finais = identificadores.map(id => id.replace(/\D/g, "")).filter(d => d.length >= 8).map(d => d.slice(-8));
  if (!finais.length) return null;
  const motoristas = await AppDataSource.getRepository(Motorista).find();
  return motoristas.find(m => {
    const tel = String(m.telefoneWhatsApp || "").replace(/\D/g, "");
    return tel.length >= 8 && finais.includes(tel.slice(-8));
  }) ?? null;
}
