# Motor de comportamentos da issue #15

## Organização

O motor existente permanece em `behavior-controller.js`. Ele recebe o estado efetivo do agente e publica uma ação autônoma ou `null` para a integração. A máquina em `state-machine.js` continua responsável pela seleção de tarefas e prioridades entre sessões. `PetController` conecta os dois e entrega o resultado à interface.

O repouso é representado por `null`. Caminhar, observar, sentar e dormir possuem duração e cancelamento próprios. O catálogo inclui também alongar, acenar e a reação a toque. Hover dura enquanto o ponteiro permanece na região interativa e encerra ao sair.

## Arbitragem e recuperação

- Somente o estado efetivo `idle` permite ações autônomas. Trabalho, pensamento, conclusão, pedido de permissão, pergunta, falha e estados desconhecidos impedem autonomia. A prioridade entre agentes é resolvida antes pela máquina de estados.
- Ao receber um estado diferente de `idle`, o motor cancela a ação e seu timeout antes de a interface apresentar o estado do agente. A conclusão transitória retorna à arbitragem do estado de destino.
- Observar, sentar e dormir podem retomar o tempo restante após um novo intervalo ocioso, se a interrupção tiver ocorrido há até 60 segundos. Uma pausa do usuário, desativação da autonomia, ação desabilitada ou nova interação descarta a retomada. Caminhada e ações breves começam novamente apenas pela seleção normal, sem reutilizar um trajeto antigo.
- A ação ativa e o agendamento de ociosidade compartilham uma única fonte. A geração da fonte impede que um callback antigo altere um agendamento posterior. A destruição cancela a fonte e não permite novos agendamentos.
- A expiração de falhas usa um único timeout para o prazo mais próximo. Sem falhas pendentes, o controlador não mantém fonte de expiração. Resolução ou remoção de uma falha recalcula o prazo.
- Eventos terminais de outra tarefa que mantêm o estado efetivo em `idle` preservam a apresentação da ação ativa. Um alerta efetivo continua cancelando a ação e assumindo a apresentação.
- Quando todas as ações estão desabilitadas, não há fonte de ociosidade. Habilitar uma ação volta a avaliar o agendamento.

## Verificação

`./tests/run-all.sh` passou nos 22 arquivos GJS e na validação estrita do schema. `git diff --check` passou.

- `tests/behavior-controller.test.js` cobre interrupção imediata, estados desconhecidos, retomada limitada, expiração da janela de retomada, pausa, desativação, caminhada sem retomada e callbacks antigos.
- `tests/pet-controller.test.js` cobre a ordem entre cancelamento e apresentação, sessões simultâneas, conclusão transitória, expiração sem polling e limpeza de fontes.
- Os relógios, o agendador e a fonte de aleatoriedade são injetáveis nos testes do motor. A integração pode ser verificada pelo [roteiro do companion](../development.md#smoke-test-do-companion-autônomo).

Os testes também cobrem eventos terminais durante sono, caminhada e hover, além da desativação e reabilitação de todas as ações. A validação visual específica desta alteração depende de uma sessão GNOME. Os testes acima exercitam a lógica com relógios controlados.

## Referências

- [GLib.get_monotonic_time](https://docs.gtk.org/glib/func.get_monotonic_time.html) fornece o relógio usado para durações e cooldowns do motor.
- [GLib.timeout_add](https://docs.gtk.org/glib/func.timeout_add.html) e [GLib.Source.remove](https://docs.gtk.org/glib/type_func.Source.remove.html) descrevem o agendamento e a remoção das fontes.
