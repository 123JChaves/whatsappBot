import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";

/**
 * Push no celular dos motoristas pelo serviço de push do Expo.
 * O canal "corridas" do app toca som; falha de push só vai para o log (o WhatsApp continua).
 */
const URL_DO_EXPO = "https://exp.host/--/api/v2/push/send";
export const CANAL_DE_PUSH = "corridas";

export interface Push {
  titulo: string;
  corpo: string;
  /** Tela que o app abre ao tocar: "dia" ou "disponiveis". */
  tela?: "dia" | "disponiveis";
}

type Enviar = (mensagens: object[]) => Promise<void>;

async function enviarPeloExpo(mensagens: object[]): Promise<void> {
  for (let i = 0; i < mensagens.length; i += 100) {
    const resposta = await fetch(URL_DO_EXPO, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(mensagens.slice(i, i + 100)),
    });
    if (!resposta.ok) console.error(`[PUSH] Expo respondeu ${resposta.status}`);
  }
}

let enviar: Enviar = enviarPeloExpo;
/** Para os testes. */
export function trocarEnvioDePush(novo: Enviar): void {
  enviar = novo;
}

export function mensagensDePush(tokens: string[], push: Push): object[] {
  return tokens.map(to => ({
    to,
    title: push.titulo,
    body: push.corpo,
    sound: "default",
    priority: "high",
    channelId: CANAL_DE_PUSH,
    data: { tela: push.tela ?? "dia" },
  }));
}

async function tokensDe(filtro: { ids?: number[]; exceto?: number | null }): Promise<string[]> {
  const consulta = AppDataSource.getRepository(Motorista).createQueryBuilder("m")
    .addSelect("m.expoPushToken")
    .where("m.ativo = true AND m.disponivelNoApp = true AND m.expoPushToken IS NOT NULL");
  if (filtro.ids) consulta.andWhere("m.id IN (:...ids)", { ids: filtro.ids.length ? filtro.ids : [0] });
  if (filtro.exceto) consulta.andWhere("m.id <> :exceto", { exceto: filtro.exceto });
  return (await consulta.getMany()).map(m => m.expoPushToken!).filter(Boolean);
}

async function disparar(tokens: string[], push: Push): Promise<void> {
  if (tokens.length === 0) return;
  try {
    await enviar(mensagensDePush(tokens, push));
  } catch (erro) {
    console.error("[PUSH] Falha ao enviar:", (erro as Error).message);
  }
}

export const push = {
  async paraMotorista(motoristaId: number, aviso: Push): Promise<void> {
    await disparar(await tokensDe({ ids: [motoristaId] }), aviso);
  },
  /** Todos os motoristas ativos com o app, menos quem causou o aviso. */
  async paraTodos(aviso: Push, exceto?: number | null): Promise<void> {
    await disparar(await tokensDe({ exceto }), aviso);
  },
};
