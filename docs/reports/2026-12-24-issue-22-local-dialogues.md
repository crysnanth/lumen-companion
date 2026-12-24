# Conversas locais

A issue [#22](https://github.com/crysnanth/lumen-companion/issues/22) adiciona roteiros locais ao sistema de balões da issue #21.

## Catálogo e escolhas

O catálogo contém seis roteiros em português para pausa, saudação, curiosidade, piada, exploração e descanso. Cada roteiro oferece duas ou três respostas. O controlador valida IDs, duração do cooldown e efeitos contra a lista de comportamentos existentes. As escolhas efetivamente exibidas são as únicas aceitas. Caminhar é retirado quando a exploração está desativada e a permissão é verificada outra vez na escolha.

Nenhuma fala chama modelos, rede, shell ou comandos de sistema. Uma escolha produz apenas uma resposta de texto e, quando aplicável, o ID de uma ação local. O controlador seleciona os roteiros em rodízio e pula os que ainda estão em cooldown. O intervalo global padrão é 30 segundos e cada roteiro tem seu próprio intervalo de 45 segundos a 4 minutos, contados desde a abertura.

## Convites em repouso

**Conversas locais** habilita o clique. **Conversas ocasionais em repouso** habilita convites adicionais e permanece desligado por padrão. A espera configurável é de 20, 10 ou 5 minutos de inatividade do usuário. O modo discreto também suspende os convites.

O [Meta.IdleMonitor](https://mutter.gnome.org/meta/class.IdleMonitor.html) do Shell fornece a inatividade do compositor. O [idle watch](https://mutter.gnome.org/meta/method.IdleMonitor.add_idle_watch.html) considera a inatividade anterior e os inibidores de idle. O [active watch](https://mutter.gnome.org/meta/method.IdleMonitor.add_user_active_watch.html) identifica a retomada. Há no máximo um convite por episódio de inatividade. Ao habilitar a opção com o usuário já inativo, o Lúmen aguarda uma nova atividade antes de convidar. A extensão remove os watches ao desabilitar ou alterar a configuração e não mantém polling.

Convites são falas casuais com **Conversar** e **Fechar**. Expiram após 20 segundos sem interação. Clicar no convite ou no mascote abre a pergunta persistente, que permanece até uma escolha, fechamento ou evento prioritário. A resposta casual expira após cinco segundos. O timeout opcional de diálogos limitados também é testado e protegido contra callbacks antigos.

## Prioridade e retorno

O convite é ignorado quando há tarefas, alerta, ação ativa, hover, pausa, tela bloqueada ou visão geral. Um evento de agente que muda a apresentação cancela a conversa local imediatamente. Eventos sem prioridade preservam a pergunta. Um teste de integração recebido durante uma conversa ou convite confirma o recebimento sem substituir o balão. Assim, o convite mantém o callback de expiração que libera a pausa. O modo discreto ou a desativação dos convites fecha apenas uma conversa originada em repouso.

Ao encerrar uma conversa, o controlador libera a pausa. Uma ação anterior marcada como retomável pode voltar com a duração restante dentro da janela de retomada. Uma escolha explícita substitui a ação anterior. Alertas e outras pausas continuam prioritários.

## Verificação

`./tests/run-all.sh` cobre catálogo, respostas filtradas, efeitos permitidos, cooldown global e por roteiro, seleção, cancelamento, timeout, retorno, prioridade e ciclo dos watches. Os testes incluem a desativação com watches de inatividade e atividade pendentes, a reativação com outro intervalo, callbacks antigos e o teste de integração durante um convite. O desligamento remove os watches antes de descartar o restante da extensão. `git diff --check` verifica o patch. Os testes automatizados usam relógios e um monitor de inatividade simulados.

Em GNOME/Wayland, habilite as duas opções, selecione a espera de 5 minutos e deixe a sessão sem entrada. Confirme um convite, a expiração sem resposta e a abertura por clique ou **Conversar**. Verifique as escolhas, o fechamento, a desativação de convites e a preempção por `approval_required`. Observe também que uma sessão de agente ativa ou o modo discreto impedem novos convites. A validação visual e a integração com o relógio de inatividade do compositor exigem uma sessão GNOME real.
