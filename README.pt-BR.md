# discord-development-plugin-cc

[English](README.md)

**discord-development** (`discord-dev`) é um plugin para Claude Code para construir qualquer coisa no Discord e para configurar o próprio aplicativo no Discord.

> **Status: em desenvolvimento (v0.3).** As fases 0 a 4 estão concluídas: 20 skills, quatro agentes, hooks, o servidor MCP `discord`, quatro templates testados e todos os comandos listados abaixo. Os próximos passos são mais evals, um verificador de atualização da documentação e testar as ferramentas de configuração com uma aplicação real. Veja o [roteiro](docs/ARCHITECTURE.md#11-roadmap).

## O que ele faz

- **Skills** para todas as superfícies do Discord:
  - Bots via Gateway, apps de interação só-HTTP e apps instaláveis por usuário
  - Comandos, Components V2 e modals
  - Activities (Embedded App SDK)
  - OAuth2, permissões, webhooks e Webhook Events
  - Monetização, voz, Social SDK, integrações com jogos e link previews
  - Deploy, segurança e testes

  Suporte de primeira classe para **discord.js v14** e **discord.py 2.x**.
- **Regras de desenvolvimento** que todas as skills e o revisor seguem: menor privilégio, prazo das interações, cuidado com segredos, rate limits, conformidade com as políticas.
- **Servidor MCP `discord`** com dois conjuntos de ferramentas:
  - **Docs:** busca e leitura da documentação oficial do Discord, sempre atualizada, mais o changelog com breaking changes e calculadoras de permissões, intents e snowflakes.
  - **Servidor de testes:** com um servidor privado de testes definido nas opções do plugin, o Claude sincroniza os comandos ali e pode enviar, ler e apagar mensagens de teste para conferir o trabalho na API real durante o desenvolvimento.
  - **Aplicativo:** configura o seu app do Discord pela API oficial, a partir de um `discord.app.json` declarativo. Cobre descrição, ícone, tags, configuração de instalação, endpoint de interações, Webhook Events, Linked Roles, intents limitadas, comandos, emojis e entitlements de teste.

  Algumas etapas não podem ser feitas pela API: criar o app, obter o token, os URL mappings de Activities, as redirect URIs e os SKUs. Para elas, o plugin gera um checklist exato.
- **Agentes:** arquiteto, revisor de código, pesquisador de docs, migrador.
- **Comandos:** `/discord-dev:new`, `setup`, `sync`, `review`, `docs`, `changelog`, `invite`, `doctor` (verifica se esta máquina tem as ferramentas de desenvolvimento e deploy que a sua stack precisa), `migrate` (migra um bot entre discord.js e discord.py, ou atualiza a versão da biblioteca, com um plano que você aprova e uma checagem de paridade dos comandos).
- **Templates:**
  - bot em discord.js (TypeScript)
  - bot em discord.py
  - interações HTTP no Cloudflare Workers
  - Activity com React e Vite
- **Hooks:**
  - Detectam a stack Discord ao iniciar a sessão.
  - Pedem confirmação antes de gravar um bot token ou uma URL de webhook fora do `.env`.

O design completo está em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (em inglês).

## Instalação

```
claude plugin marketplace add Or4cu1o/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Os comandos ficam no namespace `/discord-dev:<comando>`.

Para testar uma cópia local sem instalar:

```
claude --plugin-dir plugins/discord-dev
```

## Estrutura do repositório

| Caminho | Conteúdo |
|---|---|
| `plugins/discord-dev/` | O plugin |
| `.claude-plugin/marketplace.json` | Marketplace local |
| `docs/ARCHITECTURE.md` | Design, catálogo de skills, roteiro, decisões |
| `tools/` | Scripts de manutenção |
| `example/`, `reference/` | Material de estudo de terceiros, ignorado pelo git (veja [SOURCES.md](SOURCES.md)) |

## Como contribuir

1. Baixe o material de estudo: `node tools/fetch-sources.mjs` (requer git e Node 20+).
2. Abra o repositório no Claude Code. Os plugins `plugin-dev` e `skill-creator` ficam habilitados para este projeto via `.claude/settings.json`.
3. Siga as regras do [CLAUDE.md](CLAUDE.md). Em especial, confira todo fato sobre o Discord contra o `reference/` e escreva tudo em inglês. A exceção é este `README.pt-BR.md`, que deve ficar sincronizado com o `README.md`.
4. Valide com `claude plugin validate .` e `claude plugin validate ./plugins/discord-dev`.

## Licença

[Apache License 2.0](LICENSE).

A documentação oficial do Discord, que o plugin lê em tempo de execução, é licenciada pelo Discord sob CC BY-SA 4.0. O plugin não a redistribui. Este projeto não é afiliado nem endossado pelo Discord.
