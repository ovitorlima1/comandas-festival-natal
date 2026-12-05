// Camada de dados: usa PostgreSQL quando DATABASE_URL existe (Replit, Neon, Supabase…)
// e, sem ele, grava num arquivo JSON local (data/comandas.json) para desenvolvimento.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FIELDS = ['numero', 'nome', 'sexo', 'telefone', 'documento', 'email', 'observacao', 'status', 'foto'];
export const STATUS = ['ativa', 'devolvida', 'perdida'];
export const SEXOS = ['masculino', 'feminino'];

function clean(input) {
  const out = {};
  for (const f of FIELDS) {
    if (input[f] === undefined) continue;
    out[f] = input[f] === null ? null : String(input[f]).trim();
  }
  if (out.numero !== undefined) out.numero = out.numero.replace(/\D/g, '');
  if (out.status !== undefined && !STATUS.includes(out.status)) out.status = 'ativa';
  if (out.sexo) out.sexo = out.sexo.toLowerCase();
  return out;
}

export class ValidationError extends Error {}

function validate(data, partial = false) {
  if (!partial || data.numero !== undefined) {
    if (!data.numero || data.numero.length < 4) throw new ValidationError('Informe o número da comanda (somente dígitos).');
  }
  if (!partial || data.nome !== undefined) {
    if (!data.nome) throw new ValidationError('Informe o nome do cliente.');
  }
  if (!partial || data.sexo !== undefined) {
    if (!SEXOS.includes(data.sexo)) throw new ValidationError('Informe se o cliente é masculino ou feminino.');
  }
  if (data.foto && data.foto.length > 1_500_000) throw new ValidationError('Foto muito grande.');
}

// ---------------------------------------------------------------- PostgreSQL
class PgStore {
  constructor(url) {
    this.url = url;
  }
  async init() {
    const { default: pg } = await import('pg');
    const ssl = /localhost|127\.0\.0\.1/.test(this.url) ? false : { rejectUnauthorized: false };
    this.pool = new pg.Pool({ connectionString: this.url, ssl });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS comandas (
        id TEXT PRIMARY KEY,
        numero TEXT NOT NULL,
        nome TEXT NOT NULL,
        telefone TEXT,
        documento TEXT,
        email TEXT,
        observacao TEXT,
        status TEXT NOT NULL DEFAULT 'ativa',
        foto TEXT,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // Coluna adicionada depois do lançamento: cadastros antigos ficam sem sexo (NULL)
    await this.pool.query('ALTER TABLE comandas ADD COLUMN IF NOT EXISTS sexo TEXT');
    // O mesmo cartão pode ser reusado depois de devolvido: o número só é único entre as comandas em uso
    await this.pool.query('ALTER TABLE comandas DROP CONSTRAINT IF EXISTS comandas_numero_key');
    await this.pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS comandas_numero_em_uso ON comandas (numero) WHERE status <> 'devolvida'`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS sorteios (
        id TEXT PRIMARY KEY,
        rodada INTEGER NOT NULL,
        sexo TEXT NOT NULL,
        comanda_id TEXT NOT NULL,
        numero TEXT NOT NULL,
        nome TEXT NOT NULL,
        situacao TEXT NOT NULL DEFAULT 'valido',
        criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // Configurações guardadas pelo admin (ex.: conexão com o PDV)
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS configuracoes (
        chave TEXT PRIMARY KEY,
        valor TEXT,
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    this.kind = 'postgres';
  }
  async list(q) {
    const cols = 'id, numero, nome, sexo, telefone, documento, email, observacao, status, criado_em, atualizado_em, (foto IS NOT NULL) AS tem_foto';
    if (q) {
      const like = `%${q}%`;
      const { rows } = await this.pool.query(
        `SELECT ${cols} FROM comandas WHERE numero ILIKE $1 OR nome ILIKE $1 OR telefone ILIKE $1 OR documento ILIKE $1 ORDER BY criado_em DESC`,
        [like]
      );
      return rows;
    }
    const { rows } = await this.pool.query(`SELECT ${cols} FROM comandas ORDER BY criado_em DESC`);
    return rows;
  }
  async get(id) {
    const { rows } = await this.pool.query('SELECT * FROM comandas WHERE id = $1', [id]);
    return rows[0] || null;
  }
  async byNumero(numero) {
    const { rows } = await this.pool.query(
      `SELECT id, numero, nome FROM comandas WHERE numero = $1 AND status <> 'devolvida' ORDER BY criado_em DESC LIMIT 1`,
      [numero]
    );
    return rows[0] || null;
  }
  async create(data) {
    const id = crypto.randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO comandas (id, numero, nome, sexo, telefone, documento, email, observacao, status, foto)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [id, data.numero, data.nome, data.sexo, data.telefone || null, data.documento || null, data.email || null,
        data.observacao || null, data.status || 'ativa', data.foto || null]
    );
    return rows[0];
  }
  async update(id, data) {
    const keys = Object.keys(data);
    if (!keys.length) return this.get(id);
    const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
    const { rows } = await this.pool.query(
      `UPDATE comandas SET ${sets}, atualizado_em = now() WHERE id = $1 RETURNING *`,
      [id, ...keys.map((k) => data[k] || null)]
    );
    return rows[0] || null;
  }
  async remove(id) {
    const { rowCount } = await this.pool.query('DELETE FROM comandas WHERE id = $1', [id]);
    return rowCount > 0;
  }
  async listSorteios() {
    const { rows } = await this.pool.query('SELECT * FROM sorteios ORDER BY criado_em');
    return rows;
  }
  async addSorteio(s) {
    const { rows } = await this.pool.query(
      `INSERT INTO sorteios (id, rodada, sexo, comanda_id, numero, nome) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [crypto.randomUUID(), s.rodada, s.sexo, s.comanda_id, s.numero, s.nome]
    );
    return rows[0];
  }
  async setSituacaoSorteio(id, situacao) {
    const { rows } = await this.pool.query('UPDATE sorteios SET situacao = $2 WHERE id = $1 RETURNING *', [id, situacao]);
    return rows[0] || null;
  }
  async zerarSorteios() {
    await this.pool.query('DELETE FROM sorteios');
  }
  async getConfig(chave) {
    const { rows } = await this.pool.query('SELECT valor, atualizado_em FROM configuracoes WHERE chave = $1', [chave]);
    return rows[0] || null;
  }
  async setConfig(chave, valor) {
    if (valor == null) return void (await this.pool.query('DELETE FROM configuracoes WHERE chave = $1', [chave]));
    await this.pool.query(
      `INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES ($1, $2, now())
       ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now()`, [chave, valor]);
  }
}

// ---------------------------------------------------------------- Arquivo JSON
class FileStore {
  constructor(file) {
    this.file = file;
  }
  async init() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.rows = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    this.fileSorteios = this.file.replace(/\.json$/, '') + '-sorteios.json';
    this.sorteios = fs.existsSync(this.fileSorteios) ? JSON.parse(fs.readFileSync(this.fileSorteios, 'utf8')) : [];
    this.fileConfig = this.file.replace(/\.json$/, '') + '-config.json';
    this.config = fs.existsSync(this.fileConfig) ? JSON.parse(fs.readFileSync(this.fileConfig, 'utf8')) : {};
    this.kind = 'arquivo';
  }
  save() {
    for (const [file, data] of [[this.file, this.rows], [this.fileSorteios, this.sorteios]]) {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    }
  }
  async listSorteios() {
    return [...this.sorteios];
  }
  async addSorteio(s) {
    const row = { id: crypto.randomUUID(), ...s, situacao: 'valido', criado_em: new Date().toISOString() };
    this.sorteios.push(row);
    this.save();
    return row;
  }
  async setSituacaoSorteio(id, situacao) {
    const row = this.sorteios.find((r) => r.id === id);
    if (!row) return null;
    row.situacao = situacao;
    this.save();
    return row;
  }
  async zerarSorteios() {
    this.sorteios = [];
    this.save();
  }
  async getConfig(chave) {
    return this.config[chave] || null;
  }
  async setConfig(chave, valor) {
    if (valor == null) delete this.config[chave];
    else this.config[chave] = { valor, atualizado_em: new Date().toISOString() };
    fs.writeFileSync(this.fileConfig + '.tmp', JSON.stringify(this.config));
    fs.renameSync(this.fileConfig + '.tmp', this.fileConfig);
  }
  summary(r) {
    const { foto, ...rest } = r;
    return { ...rest, tem_foto: !!foto };
  }
  async list(q) {
    const t = (q || '').toLowerCase();
    return this.rows
      .filter((r) => !t || [r.numero, r.nome, r.telefone, r.documento].some((v) => (v || '').toLowerCase().includes(t)))
      .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
      .map((r) => this.summary(r));
  }
  async get(id) {
    return this.rows.find((r) => r.id === id) || null;
  }
  async byNumero(numero) {
    return this.rows.find((r) => r.numero === numero && r.status !== 'devolvida') || null; // só as em uso
  }
  async create(data) {
    const now = new Date().toISOString();
    const row = {
      id: crypto.randomUUID(), numero: data.numero, nome: data.nome, sexo: data.sexo, telefone: data.telefone || null,
      documento: data.documento || null, email: data.email || null, observacao: data.observacao || null,
      status: data.status || 'ativa', foto: data.foto || null, criado_em: now, atualizado_em: now,
    };
    this.rows.push(row);
    this.save();
    return row;
  }
  async update(id, data) {
    const row = this.rows.find((r) => r.id === id);
    if (!row) return null;
    for (const [k, v] of Object.entries(data)) row[k] = v || null;
    row.atualizado_em = new Date().toISOString();
    this.save();
    return row;
  }
  async remove(id) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    this.save();
    return this.rows.length < before;
  }
}

// ---------------------------------------------------------------- API pública
export async function createStore() {
  const store = process.env.DATABASE_URL
    ? new PgStore(process.env.DATABASE_URL)
    : new FileStore(path.resolve(process.env.DATA_FILE || 'data/comandas.json'));
  await store.init();

  return {
    kind: store.kind,
    list: (q) => store.list(q),
    get: (id) => store.get(id),
    remove: (id) => store.remove(id),
    existe: async (numero) => !!numero && !!(await store.byNumero(numero)),
    listSorteios: () => store.listSorteios(),
    addSorteio: (s) => store.addSorteio(s),
    setSituacaoSorteio: (id, situacao) => store.setSituacaoSorteio(id, situacao),
    zerarSorteios: () => store.zerarSorteios(),
    getConfig: (chave) => store.getConfig(chave),
    setConfig: (chave, valor) => store.setConfig(chave, valor),
    // Um número só pode estar em uma comanda em uso; depois de devolvida, o cartão pode ir para outra pessoa
    async create(input) {
      const data = clean(input);
      validate(data);
      if ((data.status || 'ativa') !== 'devolvida') {
        const other = await store.byNumero(data.numero);
        if (other) throw new ValidationError(`A comanda ${data.numero} está em uso por ${other.nome}. Dê baixa (devolvida) antes de cadastrar outra pessoa.`);
      }
      return store.create(data);
    },
    async update(id, input) {
      const data = clean(input);
      validate(data, true);
      if (data.numero || data.status) {
        const atual = await store.get(id);
        if (!atual) return null;
        const numero = data.numero || atual.numero;
        if ((data.status || atual.status) !== 'devolvida') {
          const other = await store.byNumero(numero);
          if (other && other.id !== id) throw new ValidationError(`A comanda ${numero} está em uso por ${other.nome}.`);
        }
      }
      return store.update(id, data);
    },
  };
}
