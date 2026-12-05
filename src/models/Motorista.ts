import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity('motorista')
export class Motorista {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column()
    nome!: string;

    @Column( { unique: true, nullable: true })
    telefoneWhatsApp?: string;

    @Column( {unique: true, nullable: true})
    whatsAppLid?: string;

    @Column( { default: true })
    ativo!: boolean;

    @Column({ type: "boolean", default: false, nullable: true })
    podeFazerRota?: boolean;

    /** Escala rotativa: fica sempre no backup e não entra no rodízio. */
    @Column({ type: "boolean", default: false })
    backupPermanente!: boolean;

    /** Senha do app dos motoristas (hash bcrypt), definida pelo admin. Nunca sai nas consultas. */
    @Column({ type: "varchar", length: 100, nullable: true, select: false })
    senhaApp?: string | null;

    @Column({ type: "timestamp", nullable: true })
    senhaAppDefinidaEm?: Date | null;

    /** App dos motoristas: disponível = recebe os push; indisponível = não recebe. */
    @Column({ type: "boolean", default: true })
    disponivelNoApp!: boolean;

    /** Token de push do Expo do celular do motorista. */
    @Column({ type: "varchar", length: 200, nullable: true, select: false })
    expoPushToken?: string | null;

    @Column({ type: "timestamp", default: () => "CURRENT_TIMESTAMP" })
    dataDeRegistro!: Date;

    @Column({ type: "timestamp", default: () => "CURRENT_TIMESTAMP",
    onUpdate: "CURRENT_TIMESTAMP" })
    dataDeEdicao!: Date;
};