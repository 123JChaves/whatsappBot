import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import { AppDataSource } from '../data-source';
import { Usuario } from '../models/Usuario';
import IUsuario from '../interfaces/IUsuario';
import validarCamposObrigatorios from '../utils/helpers/VerificarCamposObrigatorios';
import RequisicaoInvalidaErro from '../error/RequisicaoInvalida.400';
import { Administrador } from '../models/Administrador';
import { Papeis, RoleEnum } from '../models/Papeis';


class ServicosAutenticacao {
    
    private static repositorioUsuario = AppDataSource.getRepository(Usuario);

    static async logar(dados: Partial<IUsuario>): Promise<{
        token: string;
        usuario: Omit<IUsuario, 'senha'> & { dataDeRegistro: Date; dataDeEdicao: Date }
    }> {
        // 1. Valida campos obrigatórios de login
        validarCamposObrigatorios<Partial<IUsuario>>(dados, ['email', 'senha']);
        
        // 2. Busca o usuário trazendo explicitamente a senha oculta e os relacionamentos do RBAC corrigidos (papeis e permissoes)
        let usuario = await this.buscarUsuarioComSenha(dados.email!);
        let senhaValida = usuario ? await bcrypt.compare(dados.senha!, usuario.senha) : false;

        // 2.1 Login com os dados do ADMINISTRADOR: se o e-mail/senha forem de um
        // administrador, garante um usuario vinculado com papel ADMIN (RBAC) e segue.
        if (!senhaValida) {
            const sincronizado = await this.sincronizarAdministrador(dados.email!, dados.senha!);
            if (sincronizado) {
                usuario = await this.buscarUsuarioComSenha(dados.email!);
                senhaValida = !!usuario;
            }
        }

        if (!usuario || !senhaValida) {
            throw new RequisicaoInvalidaErro('Email ou Senha inválidos!');
        }

        // 4. Valida a chave secreta no ambiente
        const senhaSecreta = process.env.JWT_SECRET;
        if (!senhaSecreta) {
            console.error('ERRO CRÍTICO: JWT_SECRET não configurado no .env!');
            throw new Error('Erro interno no servidor de autenticação!');
        }

        const token = jwt.sign(
            {
                id: usuario.id,
                email: usuario.email
            },
            senhaSecreta,
            { expiresIn: '8h' }
        );

        return { 
            token, 
            usuario: {
                id: usuario.id,
                nome: usuario.nome,
                cpf: usuario.cpf,
                telefoneWhatsApp: usuario.telefoneWhatsApp,
                whatsappLid: usuario.whatsappLid,
                email: usuario.email,
                dataDeRegistro: usuario.dataDeRegistro,
                dataDeEdicao: usuario.dataDeEdicao
            }
        };
    }
    private static async buscarUsuarioComSenha(email: string): Promise<Usuario | null> {
        return this.repositorioUsuario.createQueryBuilder('usuario')
            .where('usuario.email = :email', { email })
            .addSelect('usuario.senha')
            .leftJoinAndSelect('usuario.papeis', 'papeis')
            .leftJoinAndSelect('papeis.permissoes', 'permissoes')
            .getOne();
    }

    // Valida as credenciais na tabela administrador e espelha o administrador
    // na tabela usuario (mesmo e-mail e mesmo hash de senha) com o papel ADMIN.
    private static async sincronizarAdministrador(email: string, senha: string): Promise<boolean> {
        const administrador = await AppDataSource.getRepository(Administrador)
            .createQueryBuilder('administrador')
            .where('administrador.email = :email', { email })
            .addSelect('administrador.senha')
            .getOne();
        if (!administrador) return false;
        if (!(await bcrypt.compare(senha, administrador.senha))) return false;

        let usuario = await this.repositorioUsuario.findOne({ where: { email } });
        if (usuario) {
            // QueryBuilder nao dispara o @BeforeUpdate, entao o hash e copiado como esta
            await this.repositorioUsuario.createQueryBuilder().update(Usuario)
                .set({ senha: administrador.senha }).where('id = :id', { id: usuario.id }).execute();
        } else {
            const valores = { nome: administrador.nome, cpf: administrador.cpf, email, senha: administrador.senha };
            try {
                await this.repositorioUsuario.createQueryBuilder().insert().into(Usuario).values(valores).execute();
            } catch (erro: any) {
                if (erro?.code !== 'ER_DUP_ENTRY') throw erro;
                // CPF ja usado por outro usuario: grava um identificador unico para o vinculo
                await this.repositorioUsuario.createQueryBuilder().insert().into(Usuario)
                    .values({ ...valores, cpf: `ADM${administrador.id}` }).execute();
            }
            usuario = await this.repositorioUsuario.findOne({ where: { email } });
        }
        if (!usuario) return false;

        const papelAdmin = await AppDataSource.getRepository(Papeis).findOne({ where: { nome: RoleEnum.ADMIN } });
        if (papelAdmin && !usuario.papeis?.some(p => p.id === papelAdmin.id)) {
            await this.repositorioUsuario.createQueryBuilder()
                .relation(Usuario, 'papeis').of(usuario.id).add(papelAdmin.id);
        }
        return true;
    }
}

export default ServicosAutenticacao;