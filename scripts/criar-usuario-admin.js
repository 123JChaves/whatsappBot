// Cria (ou atualiza a senha de) um usuario ADMIN para entrar no app.
// Uso (com os containers no ar), na raiz C:\app-moove:
//   docker compose exec backend node scripts/criar-usuario-admin.js "Nome" email@x.com SENHA CPF
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');

(async () => {
  const [nome, email, senha, cpf] = process.argv.slice(2);
  if (!nome || !email || !senha || !cpf) {
    console.log('Uso: node scripts/criar-usuario-admin.js "Nome" email SENHA CPF');
    process.exit(1);
  }
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  const hash = await bcrypt.hash(senha, 10);
  const [existe] = await db.query('SELECT id FROM usuario WHERE email = ?', [email]);
  let id;
  if (existe.length) {
    id = existe[0].id;
    await db.query('UPDATE usuario SET senha = ? WHERE id = ?', [hash, id]);
    console.log('Usuario ja existia: senha atualizada (id ' + id + ').');
  } else {
    const [r] = await db.query('INSERT INTO usuario (nome, cpf, email, senha) VALUES (?, ?, ?, ?)', [nome, cpf, email, hash]);
    id = r.insertId;
    console.log('Usuario criado (id ' + id + ').');
  }
  const [papeis] = await db.query("SELECT id, nome FROM papel WHERE UPPER(nome) = 'ADMIN'");
  if (!papeis.length) { console.log('Papel ADMIN nao encontrado: reinicie o backend para criar os papeis.'); process.exit(1); }
  const [cols] = await db.query('SHOW COLUMNS FROM usuario_papeis');
  const colU = cols.find(c => /usuario/i.test(c.Field)).Field;
  const colP = cols.find(c => /pape/i.test(c.Field)).Field;
  await db.query(`INSERT IGNORE INTO usuario_papeis (\`${colU}\`, \`${colP}\`) VALUES (?, ?)`, [id, papeis[0].id]);
  console.log('Papel ADMIN vinculado. Pode entrar no app com ' + email);
  await db.end();
})().catch(e => { console.error('Erro:', e.message); process.exit(1); });
