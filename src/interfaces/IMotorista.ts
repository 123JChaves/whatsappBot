interface IMotorista {
    nome: string,
    telefoneWhatsApp: string,
    whatsAppLid: string,
    ativo: boolean,
    podeFazerRota?: boolean,
    backupPermanente?: boolean
}

export default IMotorista;