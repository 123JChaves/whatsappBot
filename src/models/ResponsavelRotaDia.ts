import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Motorista } from "./Motorista";
import { Rota } from "./Rota";

/**
 * Troca manual do motorista de uma rota num dia de execução.
 * Vale sobre qualquer escala (joinha ou rotativa).
 */
@Entity("responsavel_rota_dia")
@Index(["rotaId", "dataExecucao"], { unique: true })
export class ResponsavelRotaDia {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column()
    rotaId!: number;

    @ManyToOne(() => Rota, { onDelete: "CASCADE" })
    @JoinColumn({ name: "rotaId" })
    rota!: Rota;

    /** Dia em que a rota roda, "AAAA-MM-DD". */
    @Column({ type: "date" })
    dataExecucao!: string;

    @Column()
    motoristaId!: number;

    @ManyToOne(() => Motorista, { onDelete: "CASCADE" })
    @JoinColumn({ name: "motoristaId" })
    motorista!: Motorista;

    @Column({ type: "varchar", length: 255, nullable: true })
    motivo!: string | null;

    @CreateDateColumn({ type: "timestamp" })
    criadoEm!: Date;
}
