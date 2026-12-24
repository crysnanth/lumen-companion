# Lúmen Pet

Mascote pixel-art integrado à área de trabalho GNOME. O Lúmen mostra estados do **Codex CLI** e do **Claude Code** por eventos locais; ele não executa um segundo modelo de IA.

## Ambiente validado

- Debian 13, GNOME Shell 48.7 e sessão Wayland.
- A extensão usa atores do GNOME Shell e D-Bus da sessão do usuário.
- As integrações atuais usam hooks do Codex CLI e do Claude Code. O Codex Desktop e o serviço Rust não fazem parte da configuração atual.

## Instalar a extensão

Na raiz do projeto:

```sh
mkdir -p /tmp/lumen-pet-package
gnome-extensions pack gnome-extension \
  --extra-source=lib --extra-source=assets \
  --out-dir=/tmp/lumen-pet-package --force
gnome-extensions install --force \
  /tmp/lumen-pet-package/lumen-pet@meu-pet.local.shell-extension.zip
gnome-extensions enable lumen-pet@meu-pet.local
```

Em Wayland, saia da sessão GNOME e entre novamente para recarregar os módulos. Abra as preferências com:

```sh
gnome-extensions prefs lumen-pet@meu-pet.local
```

As opções incluem tamanho, animações, sons (ligados por padrão), ocultação em tela cheia (ligada por padrão) e a página **Comportamento**. Ações espontâneas começam habilitadas com pausas longas. A caminhada automática começa desabilitada e, quando ativada, fica restrita ao monitor atual até que a exploração de todos os monitores seja habilitada. É possível pausar movimentos a qualquer momento. O Lúmen respeita a preferência de animação do GNOME. Conversas locais são opcionais e não usam rede ou IA.

## Configurar movimento e conversas

Abra as preferências e selecione **Comportamento**.

- Ligue **Caminhar automaticamente** para permitir caminhadas. Escolha a velocidade e ligue **Explorar todos os monitores** para permitir a travessia entre telas adjacentes. Desligue qualquer uma dessas opções para voltar ao comportamento correspondente.
- Use **Pausar movimento** para interromper as ações locais enquanto mantém os avisos dos agentes. **Modo discreto** e **Reduzir movimentos** também restringem a caminhada. A preferência de animações do GNOME é respeitada em tempo real.
- Ligue **Conversas locais** para escolher falas roteirizadas ao clicar no mascote. Para receber convites durante a inatividade, ligue também **Conversas ocasionais em repouso** e ajuste a espera. Desligue as opções para interromper as conversas e os convites.
- **Interações com o mouse** controla hover, clique e arraste. **Ações rápidas** controla o menu aberto pelo botão direito ou pela tecla Menu quando o mascote está focado com Ctrl+Alt+Tab.

As conversas são locais e não enviam respostas aos agentes. Pedidos de atenção continuam disponíveis durante a pausa de movimento. O [guia de desenvolvimento](docs/development.md#smoke-test-do-companion-autônomo) inclui um roteiro para verificar essas opções.

## Testar eventos

Com a extensão habilitada:

```sh
gjs -m integrations/simulator/send-event.js task_started
gjs -m integrations/simulator/send-event.js approval_required "Aguardando confirmação."
gjs -m integrations/simulator/send-event.js task_completed "Tarefa concluída."
```

O simulador envia eventos pela sessão D-Bus local. O contrato, limites e respostas estão em [docs/events.md](docs/events.md).

## Codex CLI

A integração por hooks é descrita em [docs/codex-integration.md](docs/codex-integration.md). Ela envia notificações ao Lúmen, não aprova solicitações e não altera comandos do agente. Revise e confie os hooks no próprio Codex antes de usá-los.

## Claude Code

A integração por hooks está descrita em [docs/claude-code-integration.md](docs/claude-code-integration.md). Ela observa eventos, não decide permissões nem altera prompts, ferramentas ou respostas.

As integrações entregues são para Codex CLI e Claude Code no GNOME/Linux. O Codex informa início, pedido de permissão, atividade de ferramenta e interrupção/fim de turno; seu hook de fim não confirma sucesso. O Claude Code também informa pedidos de entrada e falhas de API por seus hooks. Eventos que o agente não fornece não são inferidos pelo Lúmen.

## Desenvolvimento

Execute a suíte automatizada e a validação do schema com:

```sh
./tests/run-all.sh
```

O roteiro de smoke test para agentes reais, medições de desempenho e resultados/limitações estão em [docs/development.md](docs/development.md) e [relatórios técnicos](docs/reports/).

## Remover

```sh
gnome-extensions disable lumen-pet@meu-pet.local
gnome-extensions uninstall lumen-pet@meu-pet.local
```

Isso remove a extensão. Os dados de posição e preferências do GNOME podem permanecer no GSettings; para mantê-los, não execute um reset de configurações.

## Documentação

- [Arquitetura](docs/architecture.md)
- [ADR 0001: fronteiras multiplataforma futuras](docs/adr/0001-fronteiras-multiplataforma.md)
- [Desenvolvimento e empacotamento](docs/development.md)
- [Eventos D-Bus](docs/events.md)
- [Integração Codex CLI](docs/codex-integration.md)
- [Integração Claude Code](docs/claude-code-integration.md)
- [Diagnóstico](docs/troubleshooting.md)
- [Comportamentos e validação manual](docs/development.md#smoke-test-do-companion-autônomo)
- [Relatórios técnicos](docs/reports/)
