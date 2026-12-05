# Comandas · Festival de Natal

Sistema web responsivo (celular, tablet e computador) para cadastrar as comandas do Festival de Natal e o cliente de cada uma. A equipe fotografa o cartão e o sistema lê o número da etiqueta amarela.

## O que faz

- **Foto do cartão → número da comanda.** Abre a câmera traseira do celular, lê o número e preenche o campo. O número fica sempre editável para conferência.
  - **Com IA (recomendado):** se `ANTHROPIC_API_KEY` estiver configurada, a foto é lida pelo Claude no servidor, com muito mais precisão.
  - **Sem IA:** OCR local no próprio aparelho (Tesseract.js). Ele localiza a etiqueta amarela, recorta e lê só os dígitos. Funciona sem custo, mas erra mais com foto distante, tremida ou escura.
- **Cadastro do cliente:** nome, telefone/WhatsApp, CPF/documento, e-mail e observação. A foto do cartão fica guardada junto.
- **Não deixa repetir comanda:** avisa na hora que o número já tem dono e bloqueia ao salvar.
- **Lista com busca** por número, nome, telefone ou CPF, e filtro por situação: ativa, devolvida ou perdida (o cartão diz que a perda custa R$ 200,00).
- **Exportar CSV** para Excel ou Google Sheets.
- **Senha da equipe** opcional (`APP_PASSWORD`).

## Rodar localmente

```bash
npm install
npm start
```

Abra http://localhost:3000. Sem `DATABASE_URL`, os dados ficam em `data/comandas.json`.

## Hospedar no Replit

1. No Replit: **Create Repl → Import from GitHub** e cole a URL deste repositório.
2. Em **Database** (ou Tools → PostgreSQL), crie um banco. O Replit preenche o `DATABASE_URL` sozinho e a tabela é criada na primeira execução.
3. Em **Secrets**, adicione:
   - `APP_PASSWORD`: a senha que a equipe vai usar.
   - `ANTHROPIC_API_KEY` (opcional): ativa a leitura por IA.
4. Clique em **Run** para testar e depois em **Deploy** (Autoscale) para ter um endereço fixo.

> Use o PostgreSQL em produção. Num deploy, o sistema de arquivos do Replit não é permanente, então o modo arquivo (`data/comandas.json`) perde os dados.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | PostgreSQL. Sem ela, usa um arquivo JSON local. |
| `APP_PASSWORD` | Senha única de acesso. Sem ela, o sistema fica aberto. |
| `ANTHROPIC_API_KEY` | Liga a leitura do número por IA (Claude). |
| `CLAUDE_MODEL` | Modelo usado na leitura (padrão `claude-opus-5-5`). |
| `DIGITOS_COMANDA` | Quantidade de dígitos esperada no número (padrão 10). |
| `PORT` | Porta HTTP (padrão 3000). |

## Estrutura

```
server.js      API Express (comandas, login, exportação, leitura por IA)
db.js          Armazenamento: PostgreSQL ou arquivo JSON
visao.js       Leitura do número com Claude (opcional)
public/
  index.html   Interface
  styles.css   Visual do Festival de Natal
  app.js       Telas, formulário e lista
  ocr.js       OCR local: localiza a etiqueta amarela e lê os dígitos
```

## Dicas para a foto

- Fotografe o cartão inteiro, de frente, com a etiqueta amarela bem visível.
- Evite reflexo de luz em cima do número.
- Confira sempre o número lido com o cartão antes de salvar.
