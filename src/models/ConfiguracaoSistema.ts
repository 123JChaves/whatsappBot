import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

/** Configurações do sistema que o administrador liga/desliga (chave → valor). */
@Entity("configuracao_sistema")
export class ConfiguracaoSistema {
    @PrimaryColumn({ length: 60 })
    chave!: string;

    @Column({ length: 255 })
    valor!: string;

    @UpdateDateColumn({ type: "timestamp" })
    atualizadoEm!: Date;
}
