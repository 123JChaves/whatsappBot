import { Router } from "express";
import AtribuicaoController from "../controllers/AtribuicaoController";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";

const rotasAtribuicao = Router();

// Endpoint para disparar o cruzamento automático baseada no turno (Tarde ou Madrugada):
rotasAtribuicao.post('/atribuicao/gerar',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA),
    (AtribuicaoController.gerarEscalaAutomatica)
);

// Listar a escala gerada hoje para um turno específico:
rotasAtribuicao.get('/atribuicao/dia/:turno',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA),
    (AtribuicaoController.listarEscalaDoDia)
);

// Remover um motorista de uma rota atribuída:
rotasAtribuicao.delete('/atribuicao/:id',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA),
    (AtribuicaoController.deletarAtribuicao)
);

export default rotasAtribuicao;
