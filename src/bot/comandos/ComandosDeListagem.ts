import { AppDataSource } from "../../data-source";
import { Passageiro } from "../../models/Passageiro";
import MotoristaService from "../../service/MotoristaService";
import { ComandoAdmin } from "./ComandoAdmin";
import { INSTRUCAO_PARA_PASSAGEIROS, MENU_DO_ADMINISTRADOR } from "../textos/TextosDoBot";

/** @motoristas */
export async function listarMotoristas({ responder }: ComandoAdmin): Promise<void> {
  const motoristas = await MotoristaService.listarMotoristas();
  if (!motoristas || motoristas.length === 0) {
    await responder("MOTORISTAS", "📭 Nenhum motorista cadastrado.");
    return;
  }
  const linhas = motoristas.map((m, i) =>
    `${i + 1}. *${m.nome}*\n🆔 ${m.whatsAppLid || "Aguardando interação"} ${m.ativo ? "✅" : "🚫"}\n\n`);
  await responder("👥 LISTA DE MOTORISTAS", linhas.join(""));
}

/** @passageiros — em ordem alfabética, com o ID para usar no @vincular. */
export async function listarPassageiros({ responder }: ComandoAdmin): Promise<void> {
  try {
    const passageiros = await AppDataSource.getRepository(Passageiro).find({
      select: { id: true, nome: true, telefoneWhatsApp: true, whatsAppLid: true, ativo: true },
      order: { nome: "ASC" },
    });
    if (!passageiros || passageiros.length === 0) {
      await responder("PASSAGEIROS", "📭 Nenhum passageiro cadastrado no banco de dados.");
      return;
    }

    const linhas = passageiros.map(p => {
      const telefone = p.telefoneWhatsApp.startsWith("LID-") ? "Sem fone clássico" : p.telefoneWhatsApp;
      const status = p.ativo ? "✅" : "🚫";
      return `🔹 *${p.nome}* (ID: ${p.id})\n📞 Fone: \`${telefone}\`\n🧩 LID: \`${p.whatsAppLid || "Aguardando vínculo"}\` ${status}\n\n`;
    });
    await responder("👥 LISTA DE PASSAGEIROS (A-Z)", linhas.join("").trim());
  } catch (erro: any) {
    console.error(`❌ [ERRO @passageiros]:`, erro);
    await responder("ERRO", `❌ Falha ao listar passageiros: ${erro.message}`);
  }
}

/** @ajuda / @ajuda_admin */
export async function enviarMenuDeAjuda({ responder }: ComandoAdmin): Promise<void> {
  await responder("SISTEMA", MENU_DO_ADMINISTRADOR);
}

/** @instrucao / @instrucao_solicitacao — como o passageiro pede ou cancela a viagem. */
export async function enviarInstrucaoAosPassageiros({ responder }: ComandoAdmin): Promise<void> {
  await responder("📢 INSTRUÇÃO OPERACIONAL", INSTRUCAO_PARA_PASSAGEIROS);
}
