import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, Unique, JoinColumn, UpdateDateColumn } from "typeorm";
import { Passageiro } from "./Passageiro";
import { Motorista } from "./Motorista";
import { Viagem } from "./Viagem";

/**
 * Situação da corrida no split:
 *  - NORMAL:     segue o motorista responsável da rota no dia;
 *  - DISPONIVEL: o motorista liberou; qualquer motorista ativo pode assumir;
 *  - ASSUMIDA:   outro motorista assumiu (campo motoristaId).
 */
export type SituacaoCorrida = "NORMAL" | "DISPONIVEL" | "ASSUMIDA";

/** Corrida pedida pelo passageiro (uma por passageiro, dia e turno). */
@Entity('solicitacao_corrida')
@Unique(["passageiroId", "dataViagem", "tipoTurno"])
export class SolicitacaoCorrida {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column()
    passageiroId!: number;

    @ManyToOne(() => Passageiro, { onDelete: 'CASCADE' })
    @JoinColumn({ name: "passageiroId" })
    passageiro!: Passageiro;

    @Column({ type: "date" })
    dataViagem!: string; // Armazena estritamente "AAAA-MM-DD" para sumir com problemas de fuso

    @Column({ type: "enum", enum: ["IDA", "VOLTA"] })
    tipoTurno!: "IDA" | "VOLTA";

    /** Horário em que o passageiro precisa chegar ao trabalho, "HH:MM" (ex.: "04:00"). */
    @Column({ type: "varchar", length: 5, nullable: true })
    horarioDesejado!: string | null;

    /** Grupo do WhatsApp em que o passageiro pediu (respostas e confirmações vão para lá). */
    @Column({ type: "varchar", length: 60, nullable: true })
    grupoWhatsApp!: string | null;

    @Column({ type: "enum", enum: ["NORMAL", "DISPONIVEL", "ASSUMIDA"], default: "NORMAL" })
    situacao!: SituacaoCorrida;

    /** Motorista que assumiu a corrida no split (null = segue o responsável da rota). */
    @Column({ type: "int", nullable: true })
    motoristaId!: number | null;

    @ManyToOne(() => Motorista, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "motoristaId" })
    motorista!: Motorista | null;

    /** Motorista que confirmou a corrida pelo app (vale só enquanto ele for o motorista da corrida). */
    @Column({ type: "int", nullable: true })
    confirmadaPorId!: number | null;

    @Column({ type: "timestamp", nullable: true })
    confirmadaEm!: Date | null;

    /** Quando o motorista avisou a confirmação no grupo dos passageiros. */
    @Column({ type: "timestamp", nullable: true })
    confirmacaoAvisadaEm!: Date | null;

    /** O passageiro pediu, mas não estava no local (o motorista marca ❌ no bloquinho). */
    @Column({ type: "boolean", default: false })
    naoCompareceu!: boolean;

    /** Viagem (rota realizada) em que o motorista colocou a corrida; definida ao confirmar. */
    @Column({ type: "int", nullable: true })
    viagemId!: number | null;

    @ManyToOne(() => Viagem, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "viagemId" })
    viagem!: Viagem | null;

    /** Valor da corrida registrado pelo motorista no app (R$). Obsoleto: o valor agora é por viagem. */
    @Column({ type: "decimal", precision: 10, scale: 2, nullable: true })
    valor!: string | null;

    /** Horário de embarque informado pelo motorista no app (só ida), "HH:MM". */
    @Column({ type: "varchar", length: 5, nullable: true })
    horarioEmbarque!: string | null;

    @Column({ type: "timestamp", nullable: true })
    embarqueAvisadoEm!: Date | null;

    /** Motoristas que tiveram o aceite bloqueado pelo admin e não podem assumir de novo. */
    @Column({ type: "simple-json", nullable: true })
    motoristasBloqueados!: number[] | null;

    @Column({ type: "timestamp", default: () => "CURRENT_TIMESTAMP" })
    dataCriacao!: Date;

    @UpdateDateColumn({ type: "timestamp", nullable: true })
    atualizadoEm!: Date | null;
}
