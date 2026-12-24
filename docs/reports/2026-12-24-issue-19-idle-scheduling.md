# Issue #19 — agendamento de ações espontâneas

## Funcionamento

`BehaviorController` mantém no máximo uma fonte de timeout para a próxima escolha ociosa ou para o fim da ação atual. Os eventos de agente, pausas e alterações de configuração reavaliam essa fonte. Sem ações espontâneas habilitadas, sem monitor visível ou durante uma pausa, o controlador não mantém uma fonte de ociosidade.

O intervalo entre ações é sorteado dentro da faixa de frequência. A frequência baixa usa 45–90 s, a padrão usa 18–45 s e a alta usa 10–22 s. O modo discreto usa 60–120 s e impede caminhada. Quando todas as ações candidatas estão em cooldown, o próximo timeout espera até a primeira elegibilidade. O intervalo de repouso continua sendo respeitado.

| Ação | Peso | Duração sorteada | Cooldown desde o início |
| --- | ---: | ---: | ---: |
| Olhar | 3 | 2,2–3,2 s | 18 s |
| Sentar | 2 | 4–8 s | 24 s |
| Alongar | 2 | 2,6–3,2 s | 30 s |
| Caminhar | 2 | 3,5–7 s | 30 s |
| Acenar | 1 | 1,8–3 s | 45 s |
| Cochilar | 1 | 9–18 s | 60 s |

A caminhada depende da preferência de caminhar e é bloqueada pelo modo discreto e pela redução de movimentos. A reação a carinho fica disponível para escolha manual no diálogo local. Ações com peso zero não entram no sorteio. Após duas escolhas espontâneas consecutivas da mesma ação, outra ação habilitada tem preferência, mesmo que seja necessário esperar seu cooldown. Se houver uma única ação elegível no repertório, ela pode voltar após o próprio cooldown.

O limite geral de duração é de 18 s. Uma ação estacionária marcada para retomada pode continuar pelo tempo restante após um novo intervalo ocioso, desde que o evento do agente tenha ocorrido há até 60 s. Caminhada nunca retoma um trajeto antigo. Pedido de permissão, pergunta, trabalho, falha e qualquer estado não ocioso cancelam imediatamente a ação. Pausas de arraste, painel, diálogo e tela cheia oculta bloqueiam novas ações até todas terminarem.

Alterar frequência durante uma ação preserva seu prazo. Alterar a frequência em repouso substitui a fonte pendente. A desativação, as pausas e a destruição invalidam callbacks antigos. A extensão mantém o controle de caminhada separado das demais ações espontâneas.

As sequências sem loop de alongamento e carinho usam a duração da ação como linha do tempo. Os atrasos entre quadros são proporcionais ao manifesto, e o último quadro permanece até o controlador encerrar ou interromper a ação. Ao reativar animações, a apresentação usa o tempo decorrido desde o início da ação. Se o ponteiro entrou durante uma ação, o hover pode começar ao término sem exigir uma nova entrada.

Quando o agente ou uma pausa libera a apresentação e o ponteiro continua sobre o mascote, o hover é restaurado antes de agendar ações espontâneas. A animação de conclusão conserva a prioridade até terminar. Um novo estado de agente invalida a retomada pendente. O hover é uma interação manual e permanece disponível com ações espontâneas desativadas.

## Verificação

`./tests/run-all.sh` passou com 26 arquivos GJS e o schema estrito. `tests/idle-scheduling.test.js` usa relógio e fonte de aleatoriedade injetáveis para verificar limites de pesos, intervalos, duração máxima, cooldown sem despertares periódicos, repetição, pausa, urgência, troca de preferências, callbacks antigos e reprodução com a mesma semente. `tests/behavior-animation.test.js` integra os controladores para verificar o prazo visual de alongamento e carinho, hover, interrupção e alternância de animações. `tests/hover-recovery.test.js` cobre entrada e saída do ponteiro durante alertas, retomada após pausas, desativação e prioridade da conclusão. `tests/behavior-controller.test.js` e `tests/pet-controller.test.js` cobrem retomada, prioridade entre agentes e limpeza da integração.

Os testes de relógio não avaliam a percepção visual de naturalidade. Para essa avaliação, use o [roteiro do companion](../development.md#smoke-test-do-companion-autônomo) em uma sessão GNOME/Wayland e observe períodos de repouso, ações e interrupções.

## Referências

- [GLib.get_monotonic_time](https://docs.gtk.org/glib/func.get_monotonic_time.html) fornece o relógio monotônico usado nos prazos.
- [GLib.timeout_add](https://docs.gtk.org/glib/func.timeout_add.html) descreve a entrega de timeouts no loop principal, que pode sofrer atrasos.
- [GLib.Source.remove](https://docs.gtk.org/glib/type_func.Source.remove.html) remove uma fonte pendente.
