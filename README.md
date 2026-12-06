# MeuFut

Aplicação web para organizar grupos de futebol, jogadores, jogos, confirmações de presença, times e caixa.

## Rodar localmente

O projeto usa HTML, CSS e JavaScript puro. Não precisa de Flutter, npm ou build.

```bash
python -m http.server 3000
```

Abra `http://localhost:3000`.

## Configuração do Supabase

Edite `js/config.js` e informe somente:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

Não existe mais `GROUP_ID` fixo. O grupo ativo é resolvido pela associação do usuário autenticado em `group_members`.

## Banco de dados

Execute as migrations SQL em `supabase/` na ordem numérica. A migration `019_multi_tenant_accounts.sql` deve ser executada depois da `018_quick_match.sql`.

A migration 019: 

- cria automaticamente um grupo, um integrante administrador e um link público quando uma conta é criada pelo formulário MeuFut;
- disponibiliza a listagem dos grupos do usuário autenticado;
- permite que o frontend selecione dinamicamente o grupo ativo;
- usa o token público do grupo para links de histórico e saldo;
- restringe os endpoints internos de saldo e histórico por UUID a integrantes autenticados do grupo.

## Criar conta

O formulário de cadastro envia `display_name`, `group_name` e `meufut_create_group=true` como metadados do Supabase Auth. O trigger da migration 019 cria o grupo e o vínculo de administrador na mesma transação de criação do usuário. Se a confirmação de e-mail estiver habilitada no Supabase, o usuário deverá confirmar o endereço antes de entrar no painel.

## Observação sobre o ambiente Supabase

O `js/config.js` deste pacote preserva as credenciais que já estavam no ZIP recebido. Antes de executar a migration 019, confirme que esse é o projeto Supabase correto.
