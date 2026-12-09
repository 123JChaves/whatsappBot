import VerificarDuplicidade from "../utils/helpers/VerificarDuplicidade";

/** Repositório falso: guarda o "where" recebido e devolve o registro configurado. */
function repositorio(conflito: any = null) {
  const chamadas: any[] = [];
  return { chamadas, findOne: async (opcoes: any) => { chamadas.push(opcoes.where); return conflito; } } as any;
}

describe("VerificarDuplicidade", () => {
  it("padrão: procura a combinação (bairro novo numa cidade que já tem bairros passa)", async () => {
    const repo = repositorio();
    await VerificarDuplicidade({ repositorio: repo, dados: { nome: "Centro", cidade: { id: 1 } } as any });
    expect(repo.chamadas[0]).toEqual([{ nome: "Centro", cidade: { id: 1 } }]);
  });

  it("padrão: barra quando a combinação inteira já existe", async () => {
    const repo = repositorio({ id: 9, nome: "Centro" });
    await expect(VerificarDuplicidade({ repositorio: repo, dados: { nome: "Centro", cidade: { id: 1 } } as any }))
      .rejects.toThrow("Este registro já consta no sistema.");
  });

  it("qualquerCampo: cada campo é único sozinho e diz qual conflitou", async () => {
    const repo = repositorio({ id: 2, cpf: "111", email: "a@a.com" });
    await expect(VerificarDuplicidade({ repositorio: repo, dados: { cpf: "222", email: "a@a.com" } as any, modo: "qualquerCampo" }))
      .rejects.toThrow("O campo email já está cadastrado no sistema.");
    expect(repo.chamadas[0]).toEqual([{ cpf: "222" }, { email: "a@a.com" }]);
  });

  it("ignora campos vazios (senão virariam 'qualquer valor' no TypeORM)", async () => {
    const repo = repositorio();
    await VerificarDuplicidade({ repositorio: repo, dados: { cpf: "1", telefoneWhatsApp: undefined } as any, modo: "qualquerCampo" });
    expect(repo.chamadas[0]).toEqual([{ cpf: "1" }]);
  });
});
