// RotasSistemasEscala importa o botInstance de "../index"; carregar o index de verdade sobe o servidor
// e o Baileys (ESM), que o Jest não transforma. O bot não importa para este teste.
jest.mock("../index", () => ({ botInstance: null }));

import rotasAdministrador from "../routes/RotasAdministrador";
import rotasAtribuicao from "../routes/RotasAtrbuicao";
import rotasAutenticacao from "../routes/RotasAutenticacao";
import rotasBairro from "../routes/RotasBairro";
import rotasCidade from "../routes/RotasCidade";
import rotasEmpresa from "../routes/RotasEmpresa";
import rotasEndereco from "../routes/RotasEndereco";
import rotasEstado from "../routes/RotasEstado";
import rotasMotorista from "../routes/RotasMotorista";
import rotasPais from "../routes/RotasPais";
import rotasPassageiro from "../routes/RotasPassageiro";
import rotasRota from "../routes/RotasRota";
import rotasUsuario from "../routes/RotasUsuario";
import rotasCorridas from "../routes/RotasCorridas";
import rotasResponsaveis from "../routes/RotasResponsaveis";
import rotasSistemasEscala from "../routes/RotasSistemasEscala";
import rotasAppMotorista from "../routes/RotasAppMotorista";

/** As únicas rotas que podem ficar sem token: logins (saúde e WhatsApp ficam em outros arquivos). */
const ABERTAS = ["POST /login", "POST /administrador/login", "POST /app-motorista/login"];

function rotasSemToken(router: any): string[] {
  const abertas: string[] = [];
  for (const camada of router.stack) {
    const rota = camada.route;
    if (!rota) continue;
    const nomes = rota.stack.map((c: any) => c.handle?.name || c.name);
    const protegida = nomes.includes("autenticar") || nomes.includes("autenticarMotorista");
    for (const metodo of Object.keys(rota.methods)) {
      const chave = `${metodo.toUpperCase()} ${rota.path}`;
      if (!protegida && !ABERTAS.includes(chave)) abertas.push(chave);
    }
  }
  return abertas;
}

describe("Rotas protegidas", () => {
  it("toda rota exige token, menos os logins", () => {
    const routers = [rotasAdministrador, rotasAtribuicao, rotasAutenticacao, rotasBairro, rotasCidade, rotasEmpresa,
      rotasEndereco, rotasEstado, rotasMotorista, rotasPais, rotasPassageiro, rotasRota, rotasUsuario,
      rotasCorridas, rotasResponsaveis, rotasSistemasEscala, rotasAppMotorista];
    expect(routers.flatMap(rotasSemToken)).toEqual([]);
  });

  it("atribuição de passageiros (Responsáveis do dia) existe e exige token", () => {
    const caminhos = rotasResponsaveis.stack.filter((c: any) => c.route).map((c: any) => `${Object.keys(c.route.methods)[0].toUpperCase()} ${c.route.path}`);
    expect(caminhos).toEqual(expect.arrayContaining([
      "GET /responsaveis/:rotaId/passageiros", "GET /responsaveis/:rotaId/bloco", "POST /responsaveis/:rotaId/passageiros",
      "POST /responsaveis/disparar-blocos",
      "GET /responsaveis/:rotaId/estado", "POST /responsaveis/:rotaId/desfazer-atribuicoes", "POST /responsaveis/:rotaId/tirar-passageiro",
    ]));
    expect(rotasSemToken(rotasResponsaveis)).toEqual([]);
  });

  it("exclusões de bairro e cidade levam o id no caminho", () => {
    const caminhos = (router: any) => router.stack.filter((c: any) => c.route?.methods?.delete).map((c: any) => c.route.path);
    expect(caminhos(rotasBairro)).toEqual(["/bairro/:id"]);
    expect(caminhos(rotasCidade)).toEqual(["/cidade/:id"]);
  });
});
