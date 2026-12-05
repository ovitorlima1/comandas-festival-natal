# Comandas · Festival de Natal

Sistema web responsivo (celular, tablet e computador) para cadastrar as comandas do Festival de Natal e o cliente de cada uma. A equipe fotografa o cartão e o sistema lê o número da etiqueta amarela.

## O que faz

- **Foto do cartão → número da comanda.** Abre a câmera traseira do celular, lê o número e preenche o campo. O número fica sempre editável para conferência.
  - **Com IA (recomendado):** se `ANTHROPIC_API_KEY` estiver configurada, a foto é lida pelo Claude no servidor, com muito mais precisão.
  - **Sem IA:** OCR local no próprio aparelho (Tesseract.js). Ele localiza a etiqueta amarela, recorta e lê só os dígitos. Funciona sem custo, mas erra mais com foto distante, tremida ou escura.
- **Cadastro do cliente:** nome, telefone/WhatsApp, CPF/documento, e-mail e observação. A foto do cartão fica guardada junto.
- **Não deixa repetir comanda:** avisa na hora que o número já tem dono e bloqueia ao salvar.
- **Tela da equipe (`/`):** só cadastra. Não mostra a lista de clientes, mas avisa se o número da comanda já foi usado.
- **Área do admin (`/admin`)**, protegida por `ADMIN_PASSWORD`:
  - resumo com total, cadastros de hoje, ativas, devolvidas e perdidas (com o valor a cobrar, R$ 200,00 por cartão perdido);
  - lista com miniatura da foto, busca por número, nome, telefone ou CPF e filtro por situação;
  - detalhe de cada comanda com a foto ampliada, edição dos dados, troca de situação, atalho para o WhatsApp do cliente e exclusão;
  - exportação em CSV (todas ou só a situação filtrada) para Excel ou Google Sheets;
  - atualização automática a cada 30 segundos.
- **Senha da equipe** opcional (`APP_PASSWORD`) para a tela de cadastro.

## Sorteio (`/sorteio`)

Máquina caça-níquel para o sorteio no telão, com a mesma senha do admin (`ADMIN_PASSWORD`).

- 17 prêmios (10 femininos + 7 masculinos) em duas rodadas: **11h** (5 femininos + 2 masculinos) e **15h** (5 femininos + 5 masculinos). Ajuste em `RODADAS` no `sorteio.js`.
- Os rolos mostram os **6 últimos números** da comanda (o que as maquininhas registram) e, ao parar, aparece o nome do ganhador ou ganhadora.
- Concorrem só comandas **ativas** com sexo informado. Quem já saiu não concorre de novo.
- O sorteio é feito no servidor (`crypto.randomInt`) e fica gravado na tabela `sorteios`.
- "Não está presente — sortear outro" marca o ganhador como ausente, libera a vaga e sorteia de novo.
- Atalhos: espaço sorteia/fecha, botão de tela cheia e som liga/desliga.

## Devolução em lote (`/devolucao`)

Com a senha do admin: tire uma foto por cartão (ou escolha várias da galeria), a IA lê cada número, o sistema mostra de quem é e, no fim, **Dar baixa** marca todas como devolvidas de uma vez. Também aceita digitar o número completo ou os 6 últimos.

**Câmera ao vivo** (celular ou webcam do computador): mostre os cartões um a um na mira; quando a etiqueta amarela fica parada, a página tira a foto sozinha, a IA lê o número e, se a leitura for segura e a comanda estiver em uso, a baixa é dada na hora (com bip e botão *Desfazer* por 15 s). Nada fica salvo no aparelho.

Depois de devolvido, o mesmo cartão pode ser cadastrado para outra pessoa. Um número só não pode estar em duas comandas em uso ao mesmo tempo; o histórico da devolvida fica guardado.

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
   - `ADMIN_PASSWORD`: a senha da área do admin (obrigatória para usar o `/admin`).
   - `APP_PASSWORD` (opcional): senha para a tela de cadastro da equipe.
   - `ANTHROPIC_API_KEY` (opcional): ativa a leitura por IA.
4. Clique em **Run** para testar e depois em **Deploy** (Autoscale) para ter um endereço fixo.

> Use o PostgreSQL em produção. Num deploy, o sistema de arquivos do Replit não é permanente, então o modo arquivo (`data/comandas.json`) perde os dados.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | PostgreSQL. Sem ela, usa um arquivo JSON local. |
| `ADMIN_PASSWORD` | Senha da área do admin. Sem ela, o `/admin` fica bloqueado. |
| `APP_PASSWORD` | Senha da tela de cadastro. Sem ela, a tela de cadastro fica aberta. |
| `VALOR_PERDA` | Valor cobrado por comanda perdida no resumo do admin (padrão 200). |
| `ANTHROPIC_API_KEY` | Liga a leitura do número por IA (Claude). |
| `CLAUDE_MODEL` | Modelo usado na leitura (padrão `claude-opus-5-5`). |
| `DIGITOS_COMANDA` | Quantidade de dígitos esperada no número (padrão 10). |
| `PORT` | Porta HTTP (padrão 3000). |

## Estrutura

```
server.js      API Express (cadastro, login da equipe, leitura por IA)
admin.js       API do admin (resumo, lista, edição, fotos, exportação)
db.js          Armazenamento: PostgreSQL ou arquivo JSON
visao.js       Leitura do número com Claude (opcional)
public/
  index.html   Interface
  styles.css   Visual do Festival de Natal
  app.js       Tela de cadastro da equipe
  admin.html   Área do admin
  admin.js     Painel do admin
  admin.css    Visual do painel
  ocr.js       OCR local: localiza a etiqueta amarela e lê os dígitos
```

## Dicas para a foto

- Fotografe o cartão inteiro, de frente, com a etiqueta amarela bem visível.
- Evite reflexo de luz em cima do número.
- Confira sempre o número lido com o cartão antes de salvar.
