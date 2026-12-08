# discord-development-plugin-cc

[![Licença: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Versão](https://img.shields.io/badge/version-0.4.0-informational.svg)](plugins/discord-dev/.claude-plugin/plugin.json)
[![Status](https://img.shields.io/badge/status-in%20development-orange.svg)](docs/ARCHITECTURE.md#11-roadmap)
[![Plugin do Claude Code](https://img.shields.io/badge/Claude%20Code-plugin-D97757.svg)](https://code.claude.com/docs/en/plugins/overview)
[![Discord API v10](https://img.shields.io/badge/Discord%20API-v10-5865F2.svg?logo=discord&logoColor=white)](https://docs.discord.com/developers/reference)
[![discord.js v14](https://img.shields.io/badge/discord.js-v14-5865F2.svg)](https://discord.js.org)
[![discord.py 2.x](https://img.shields.io/badge/discord.py-2.x-3776AB.svg?logo=python&logoColor=white)](https://discordpy.readthedocs.io)
[![Node.js 18+](https://img.shields.io/badge/node-%3E%3D18-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![Último commit](https://img.shields.io/github/last-commit/EmpireCommunity/discord-development-plugin-cc.svg)](https://github.com/EmpireCommunity/discord-development-plugin-cc/commits/main)

[English](README.md)

**discord-development** (`discord-dev`) é um plugin para Claude Code para construir qualquer coisa no Discord e para configurar o próprio aplicativo no Discord.

> **Status: em desenvolvimento (v0.4).** As fases 0 a 5 estão concluídas: 21 skills, quatro agentes, hooks, o servidor MCP `discord`, quatro templates testados e todos os comandos listados abaixo. Os próximos passos são mais evals e um verificador de atualização da documentação. Veja o [roteiro](docs/ARCHITECTURE.md#11-roadmap).

## Instalação

```
claude plugin marketplace add EmpireCommunity/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Depois abra uma nova sessão do Claude Code. Os comandos ficam no namespace `/discord-dev:<comando>`; as skills carregam sozinhas quando o pedido é sobre Discord.

Requisitos: Node.js 18 ou mais recente no `PATH` (para os hooks, o servidor MCP e os scripts); recomenda-se o Node 24 ou 26 LTS, já que o 18 e o 20 não têm mais suporte. Os templates de Node precisam de Node.js 24.11 ou mais recente (24 ou 26 LTS), ou de Python 3.10 ou mais recente para o template de discord.py. O `/discord-dev:doctor` verifica a sua máquina.

Para testar uma cópia local sem instalar:

```
claude --plugin-dir plugins/discord-dev
```

## Primeiro uso: comece ou continue qualquer projeto

Abra o Claude Code na pasta do projeto (ou numa pasta vazia, para um projeto novo) e siga o caminho que combina com você.

**Projeto novo**

1. `/discord-dev:new <sua ideia>`, por exemplo `/discord-dev:new um bot de tickets com painel de suporte, em discord.py`. O agente `discord-architect` desenha o app (tipo, intents, permissões, comandos, modelo de dados) a partir de um modelo verificado, depois copia o template certo e o adapta à ideia. Para pular o desenho, diga o template direto: `/discord-dev:new bot discord.js meu-bot`.
2. `/discord-dev:setup`. Ele guia você na criação do app no Developer Portal e na configuração do token do bot, aplica o `discord.app.json`, sincroniza os comandos no seu servidor de testes e mostra o link de instalação.
3. Rode o projeto como o README dele explica e teste os comandos no servidor de testes.

**Projeto existente**

1. Abra o projeto. Ao iniciar a sessão, o plugin detecta a biblioteca do Discord e a versão, e avisa sobre conflitos ou versões desatualizadas.
2. `/discord-dev:doctor` verifica os runtimes e as ferramentas que o projeto precisa.
3. `/discord-dev:setup` liga o aplicativo real ao projeto: lê os comandos do seu código e cria o `discord.app.json` se ele não existir.
4. `/discord-dev:review` audita o código com as regras de desenvolvimento e aponta as correções.

**Nas sessões seguintes**, é só descrever o que você quer ("adicione um comando /lembrete", "os botões param de funcionar depois de reiniciar"). Use `/discord-dev:sync` depois de mudar comandos, e `/discord-dev:changelog` de vez em quando para ver quais mudanças da API do Discord afetam o seu código.

**Opções recomendadas do plugin.** Rode `/plugin`, abra **discord-dev** e configure:

- **Discord bot token** (`bot_token`): o token de um aplicativo **de testes**. Fica guardado no chaveiro do sistema. Só as ferramentas de aplicativo e de servidor de testes usam. Nunca cole um token no chat.
- **Test server ID** (`test_guild_id`): um servidor privado só para testes. O Claude publica os comandos de servidor ali e pode enviar, ler e apagar mensagens de teste para conferir o trabalho na API real.

Reinicie o Claude Code depois de mudar as opções.

## Guia de uso

Peça em linguagem natural. Alguns exemplos:

| Você quer… | Peça ou rode |
|---|---|
| Começar de uma ideia | `/discord-dev:new um bot de níveis com XP, cargos por nível e ranking` |
| Adicionar uma funcionalidade | "Adicione um comando /enquete com botões de voto que continuem funcionando depois de reiniciar" |
| Corrigir um bug | "Meu bot em discord.js não recebe o conteúdo das mensagens", "This interaction failed" |
| Planejar antes de programar | "Planeje um bot de moderação com AutoMod, logs de moderação e apelações" |
| Criar uma Activity | "Faça um jogo de desenho multiplayer que roda dentro de uma chamada de voz" |
| Consultar a documentação | `/discord-dev:docs qual o limite de componentes numa mensagem?` |
| Configurar o aplicativo | `/discord-dev:setup`, `/discord-dev:sync`, `/discord-dev:invite` |
| Conferir antes do deploy | `/discord-dev:review`, depois `/discord-dev:doctor deploy` |
| Migrar ou atualizar um bot | `/discord-dev:migrate python` ou `/discord-dev:migrate discord.js-v14` |

Toda mudança no seu aplicativo do Discord (configurações, comandos, emojis) mostra antes uma simulação (dry run) e espera o seu sim; as ferramentas do servidor de testes enviam e apagam mensagens de teste só no seu servidor privado de testes, sem perguntar. Instalações também esperam a sua confirmação.

## Skills úteis

As 21 skills estão listadas no [README do plugin](plugins/discord-dev/README.md#skills) (em inglês). Estas são as que aparecem com mais frequência:

| Skill | Carrega quando você… |
|---|---|
| `discord-app-architecture` | começa um projeto ou pergunta "bot, app HTTP ou Activity?"; guarda as regras de desenvolvimento R1–R19 |
| `discord-app-blueprints` | desenha ou organiza um app inteiro: moderação, tickets, cargos, níveis, economias e apostas, música, painéis, jogos em Activities, vários processos com um só token, escala |
| `discord-interactions` | trabalha com comandos de barra, de usuário e de mensagem, autocomplete, defer, endpoints HTTP |
| `discord-components` | cria botões, menus de seleção, modals e layouts de Components V2 |
| `discord-gateway` | lida com intents, eventos, close codes e sharding |
| `discord-js` / `discord-py` | escreve código específico da biblioteca ou migra de versão |
| `discord-activities` | cria uma Activity com o Embedded App SDK |
| `discord-security-compliance` | cuida de tokens, de um vazamento, de intents privilegiadas, das políticas do Discord, da cadeia de suprimentos de pacotes, ou de servidores MCP e recursos de IA |

## Funcionalidades

- **Skills** para todas as superfícies do Discord:
  - Bots via Gateway, apps de interação só-HTTP e apps instaláveis por usuário
  - Comandos, Components V2 e modals
  - Activities (Embedded App SDK)
  - OAuth2, permissões, webhooks e Webhook Events
  - Monetização, voz, Social SDK, integrações com jogos e link previews
  - Deploy, segurança e testes

  Suporte de primeira classe para **discord.js v14** e **discord.py 2.x**.
- **Regras de desenvolvimento** que todas as skills e o revisor seguem: menor privilégio, prazo das interações, cuidado com segredos, rate limits, conformidade com as políticas.
- **Regras de organização e modelos** para apps inteiros: como organizar um projeto conforme ele cresce, e arquiteturas verificadas para moderação, tickets, cargos, níveis, música, painéis web, apps serverless e instaláveis por usuário, jogos em Activities, e como escalar um bot além de um processo. Feitos a partir da documentação oficial e dos apps de exemplo do próprio Discord.
- **Servidor MCP `discord`** com estes conjuntos de ferramentas:
  - **Docs:** busca e leitura da documentação oficial do Discord, sempre atualizada, mais o changelog com breaking changes e calculadoras de permissões, intents e snowflakes.
  - **Aplicativo:** configura o seu app do Discord pela API oficial, a partir de um `discord.app.json` declarativo. Cobre descrição, ícone, tags, configuração de instalação, endpoint de interações, Webhook Events, Linked Roles, intents limitadas, comandos, emojis e entitlements de teste.

    Algumas etapas não podem ser feitas pela API: criar o app, obter o token, os URL mappings de Activities, as redirect URIs e os SKUs. Para elas, o plugin gera um checklist exato.
  - **Servidor de testes:** com um servidor privado de testes definido nas opções do plugin, o Claude sincroniza os comandos ali e pode enviar, ler e apagar mensagens de teste para conferir o trabalho na API real durante o desenvolvimento.
- **Agentes:** arquiteto, revisor de código, pesquisador de docs, migrador.
- **Comandos:** `/discord-dev:new`, `setup`, `sync`, `review`, `docs`, `changelog`, `invite`, `doctor` (verifica se esta máquina tem as ferramentas de desenvolvimento e deploy que a sua stack precisa), `migrate` (migra um bot entre discord.js e discord.py, ou atualiza a versão da biblioteca, com um plano que você aprova e uma checagem de paridade dos comandos).
- **Templates:**
  - bot em discord.js (TypeScript): comandos de barra e de menu de contexto, modais, botões
  - bot em discord.py
  - interações HTTP no Cloudflare Workers
  - Activity com React e Vite
- **Hooks:**
  - Detectam a stack Discord ao iniciar a sessão.
  - Pedem confirmação antes de gravar um bot token ou uma URL de webhook fora do `.env`.

O design completo está em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (em inglês). Os detalhes de cada comando, das ferramentas MCP e dos dados que o plugin acessa estão no [README do plugin](plugins/discord-dev/README.md) (em inglês).

## Estrutura do repositório

| Caminho | Conteúdo |
|---|---|
| `plugins/discord-dev/` | O plugin |
| `.claude-plugin/marketplace.json` | Marketplace local |
| `docs/ARCHITECTURE.md` | Design, catálogo de skills, roteiro, decisões |
| `tools/` | Scripts de manutenção |
| `example/`, `reference/` | Material de estudo de terceiros, ignorado pelo git (veja [SOURCES.md](SOURCES.md)) |

## Como contribuir

1. Baixe o material de estudo: `node tools/fetch-sources.mjs` (requer git e Node 20.11+).
2. Abra o repositório no Claude Code. Os plugins `plugin-dev` e `skill-creator` ficam habilitados para este projeto via `.claude/settings.json`.
3. Siga as regras do [CLAUDE.md](CLAUDE.md). Em especial, confira todo fato sobre o Discord contra o `reference/` e escreva tudo em inglês. A exceção é este `README.pt-BR.md`, que deve ficar sincronizado com o `README.md`.
4. Valide com `claude plugin validate .` e `claude plugin validate ./plugins/discord-dev`.

## Licença

[Apache License 2.0](LICENSE).

A documentação oficial do Discord, que o plugin lê em tempo de execução, é licenciada pelo Discord sob CC BY-SA 4.0. O plugin não a redistribui. Este projeto não é afiliado nem endossado pelo Discord.
