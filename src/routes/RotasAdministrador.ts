import { Router } from "express";
import AdministradorController from "../controllers/AdministradorController";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";

const rotasAdministrador = Router();

// Rota pública de autenticação (a única aberta; as demais exigem JWT de administrador):
rotasAdministrador.post('/administrador/login', 
    AdministradorController.logarAdministrador
);

// Rota para listar todos os administradores
rotasAdministrador.get('/administradores',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_LISTAR_ADMIN),
    (AdministradorController.listarAdministradores)
);

// Rota para exibir um administrador (por ID)
rotasAdministrador.get('/administrador/:id',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_LISTAR_ADMIN),
    (AdministradorController.mostrarUmAdministrador)
);

// Rota para cadastrara administrador
rotasAdministrador.post('/administrador',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_CRIAR_USUARIO),
    (AdministradorController.cadastrarAdministrador)
);

// Rota para editar um administrador
rotasAdministrador.put('/administrador/:id',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_EDITAR),
    (AdministradorController.editarAdministrador)
);

// Rota para deletar um administrador
rotasAdministrador.delete('/administrador/:id',
    autenticar,
    autorizar(PermissoesDoSistema.USUARIO_DELETAR),
    (AdministradorController.deletarAdministrador)
);

export default rotasAdministrador;