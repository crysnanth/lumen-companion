# Diagnóstico

## A extensão não está ativa

```sh
gnome-extensions info lumen-pet@meu-pet.local
gnome-extensions list --enabled | rg lumen-pet
```

Se estiver desabilitada, habilite-a com `gnome-extensions enable lumen-pet@meu-pet.local`. Em Wayland, saia da sessão e entre novamente se o Shell ainda estiver usando módulos carregados antes de uma atualização.

## O pet aparece, mas os eventos não chegam

Abra **Integrações** nas preferências da extensão. Para cada agente, confira se os hooks do Lúmen estão na configuração local, se a preferência está habilitada e quando chegou o último evento real. Hooks instalados não significam que o agente está conectado ou em execução.

Use **Testar integração** para enviar um evento sintético pelo mesmo caminho D-Bus. A confirmação aparece nesta tela e, quando não há um aviso persistente, como uma mensagem temporária no mascote. Um aviso de aprovação, pergunta ou falha pendente sempre permanece visível. O teste não cria tarefas nem altera prompts ou aprovações do agente. Se o D-Bus não estiver disponível, habilite ou reinicie a extensão e tente novamente.

Também é possível confirmar o transporte pelo terminal:

```sh
gjs -m integrations/simulator/send-event.js task_started
```

O emissor retorna erro se o serviço não estiver disponível. O nome, caminho, interface e limites estão em [events.md](events.md).

Se a linha de hooks indicar configuração inválida, corrija o JSON do agente antes de usar o instalador; ele preserva a configuração atual e cria um backup antes de alterá-la. Desabilitar a preferência de um agente interrompe a recepção de seus eventos no Lúmen, mas não remove os hooks. Para removê-los, use `gjs -m integrations/manage-hooks.js disable <codex_cli|claude_code>`.

## Ver mensagens do GNOME Shell

```sh
journalctl --user -b -f | rg 'GNOME Shell|Lúmen|lumen-pet'
```

Interrompa o acompanhamento com `Ctrl+C`. Não compartilhe logs sem revisá-los para evitar divulgar dados de sessão.

## Sons

Abra `gnome-extensions prefs lumen-pet@meu-pet.local` e ajuste a opção **Sons**. Ela vem ativada por padrão nesta instalação. Os sons são locais e tocam apenas em eventos de permissão, pergunta, conclusão e falha.

## Restaurar a posição

A posição fica no GSettings da extensão. Para mover o pet, arraste-o para a posição desejada; não é preciso apagar configurações. Se apenas quiser restaurar os padrões, abra as preferências e reposicione o personagem manualmente.

## Caminhada ou conversas não aparecem

Em **Comportamento**, confira **Caminhar automaticamente**, **Pausar movimento**, **Modo discreto** e **Reduzir movimentos**. A preferência de animações do GNOME também limita a caminhada. O Lúmen interrompe a autonomia quando um agente está trabalhando ou aguarda atenção e durante o arraste ou a abertura do painel. **Explorar todos os monitores** permite a travessia apenas por áreas úteis contíguas.

Para conversas ao clicar, habilite **Conversas locais**. Os convites automáticos exigem também **Conversas ocasionais em repouso** e um período de inatividade do usuário. Um agente ativo, uma pausa ou o modo discreto suspendem esses convites. Confira **Interações com o mouse** se o clique não abrir o diálogo. Os avisos dos agentes continuam visíveis durante a pausa de movimento.

Se um aplicativo não receber cliques, teste primeiro fora da silhueta do Lúmen e dos balões abertos. Desabilite **Interações com o mouse** para liberar o mascote e registre o tipo de sessão, a versão do Shell, a disposição dos monitores e os passos de reprodução. Consulte o [relatório de qualidade](reports/2026-12-24-issue-26-quality.md) para os cenários já verificados.

## Remover

Desabilite e desinstale com os comandos do [README](../README.md). A desinstalação preserva as configurações GSettings a menos que sejam redefinidas separadamente.
