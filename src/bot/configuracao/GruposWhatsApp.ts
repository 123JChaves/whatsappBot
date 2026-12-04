/**
 * Grupos do WhatsApp em que o bot atua, lidos do .env.
 *  - grupos de escala (motoristas): JWT_ID_BOTSECRET e JWT_ID_GROUPSECRET
 *  - grupos de passageiros: JWT_ID_GRUPO_PASSAGEIROS_1..4
 */
export interface GruposWhatsApp {
  /** Grupo principal da escala, para avisos e crons. */
  principal: string;
  escala: string[];
  passageiros: string[];
}

const somenteGrupos = (ids: (string | undefined)[]) =>
  ids.map(id => id || "").filter(id => id !== "" && id.endsWith("@g.us"));

export function lerGruposDoAmbiente(env: NodeJS.ProcessEnv = process.env): GruposWhatsApp {
  return {
    principal: env.JWT_ID_GROUPSECRET || "",
    escala: somenteGrupos([env.JWT_ID_BOTSECRET, env.JWT_ID_GROUPSECRET]),
    passageiros: somenteGrupos([
      env.JWT_ID_GRUPO_PASSAGEIROS_1,
      env.JWT_ID_GRUPO_PASSAGEIROS_2,
      env.JWT_ID_GRUPO_PASSAGEIROS_3,
      env.JWT_ID_GRUPO_PASSAGEIROS_4,
    ]),
  };
}
