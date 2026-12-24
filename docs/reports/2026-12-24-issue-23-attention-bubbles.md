# Pedidos de atenção nos balões

A issue [#23](https://github.com/crysnanth/lumen-companion/issues/23) apresenta `approval_required` e `input_required` em balões persistentes. O estado de maior prioridade continua selecionado pela máquina de estados. Uma resolução afeta somente a combinação de origem, sessão e tarefa correspondente. Se outra sessão ainda aguarda atenção, seu balão volta a ser mostrado. A autonomia permanece interrompida até que a prioridade permita a retomada.

## Identidade e privacidade

O balão identifica Codex CLI ou Claude Code e distingue permissão de resposta. A origem é a informada pelo emissor do evento. Sessões recebem números locais durante sua atividade, sem exibir IDs, títulos, mensagens ou nomes de ferramentas recebidos. O painel usa os mesmos números e resumos locais para todos os estados, incluindo tarefas concorrentes. Os balões de falha e conclusão também usam texto local e números de sessão. Fontes desconhecidas aparecem como **Agente**.

Os hooks documentados do [Codex](https://developers.openai.com/codex/hooks/) e do [Claude Code](https://code.claude.com/docs/en/hooks) fornecem identificadores de sessão e outros dados do evento. Os adaptadores atuais não estabelecem um vínculo verificável entre a sessão e uma janela do GNOME. Por isso, **Ver onde responder** expande instruções locais para voltar ao terminal ou à janela original. Em caso de várias sessões do mesmo agente, o usuário precisa conferir o pedido nas interfaces abertas. Nenhum comando, caminho ou identificador recebido é usado para abrir uma janela. O número local não permite localizar uma janela por conta própria.

O balão não oferece aprovação, recusa ou envio de respostas. A orientação não altera permissões e não se comunica com o agente. Um botão de uma apresentação anterior perde efeito quando outra sessão ou outro estado assume o destaque. A origem recebida via D-Bus também não constitui prova de identidade do processo emissor.

## Verificação

`./tests/run-all.sh` cobre a preempção da caminhada, os resumos e a orientação, dados privados em eventos diretos, sessões simultâneas de origens iguais e diferentes, prioridades, resolução individual, callbacks antigos e limpeza. A suíte usa uma apresentação simulada e um relógio controlado. `git diff --check` verifica a formatação do patch.

Para conferir na sessão GNOME/Wayland, envie pedidos simulados de fontes e sessões diferentes, selecione **Ver onde responder** e encerre somente uma delas. Confira que a outra continua visível e que os controles locais não oferecem decisões de permissão. A integração com uma janela específica permanece indisponível até existir identificação verificável pelo adaptador.
