# Qualidade do companion autônomo

A issue [#26](https://github.com/crysnanth/lumen-companion/issues/26) reúne verificações de desempenho, estabilidade e entrada no GNOME/Wayland. A revisão avaliada parte de `a2a66e8`, após a issue #25. As mudanças desta entrega acrescentam testes integrados, um coletor de processos e instruções de reprodução. A extensão continua executando dentro do processo do GNOME Shell.

## Testes automatizados

`./tests/run-all.sh` executou 34 arquivos GJS, a validação estrita do schema e oito testes Python do coletor e das cores. `git diff --check` passou. Os testes de geometria, gestos, sprites, estado, comportamento e preferências existentes são executados junto com `tests/companion-quality.test.js`.

O novo teste integra o caminhante, o controlador de comportamento, a máquina de estados e a apresentação simulada. Ele verifica a travessia de uma borda entre monitores, a interrupção por aviso de agente, a resolução independente de sessões concorrentes, a pausa e a retomada, a política de tela cheia, a posição do balão e as escolhas locais permitidas. O relógio controlado permite verificar que não restam fontes após interrupção e destruição. Os testes de geometria e layout existentes incluem origens negativas, escalas lógicas diferentes, monitor removido e reconectado, limites por passo e mudança de tamanho durante a desconexão.

A inspeção dos controladores mostra uma fonte de caminhada somente enquanto a ação está ativa, uma fonte de agendamento de ações e watches de inatividade do Mutter para os convites. O caminho de caminhada não inicia processos auxiliares. A verificação de limpeza inclui cancelamento e callbacks tardios. Os testes simulados não reproduzem o compositor, o grab ou o processamento real de entrada.

## Método de medição

Execute o coletor em Linux com o PID do Shell de teste. O comando abaixo lê o processo durante 30 segundos, com amostras a cada dois segundos.

```sh
pgrep -a -x gnome-shell
SHELL_PID=12345  # substitua pelo PID correto
python3 scripts/measure-shell-process.py --pid "$SHELL_PID" \
  --seconds 30 --interval 2 --label 'revisão, cenário' > /tmp/lumen-scenario.json
```

Registre o estado desabilitado, repouso, caminhada, balão aberto e múltiplas tarefas de agentes no mesmo Shell. Use as mesmas durações e condições em revisões comparadas. Repita e intercale o estado desabilitado se possível. O JSON preserva as amostras de RSS e de ticks de CPU, o tempo monotônico decorrido, a identificação de início do processo e a PSS nas extremidades quando disponível. O percentual de CPU é relativo a um núcleo. O coletor não altera o Shell nem cria processos residentes.

Cada leitura de `stat` recebe o ponto médio entre duas consultas ao relógio monotônico. A primeira leitura de PSS ocorre depois do primeiro `stat` e seu tempo entra na janela de CPU. A última leitura de PSS ocorre depois do último `stat` e fica fora da janela. A resolução dos ticks é dada por `SC_CLK_TCK`, normalmente 100 por segundo. A leitura de `stat` ainda tem uma pequena incerteza temporal.

O RSS inclui páginas compartilhadas e pode oscilar com coleta de lixo. A PSS distribui páginas compartilhadas entre processos e pode estar indisponível por permissões. Ambas incluem o Shell inteiro, não somente o Lúmen. A CPU também inclui a atividade do compositor e de outras extensões. Diferenças entre amostras não estabelecem custo incremental preciso. A memória de GPU não é medida. A [linha de base da Fase 9](2026-10-23-fase-9-desempenho.md) usou outro ambiente e períodos curtos, com RSS de aproximadamente 225–233 MiB e PSS de 127–135 MiB. Esses valores históricos não são diretamente comparáveis aos da sessão atual.

## Contraste e teclado

O teste `tests/test_bubble_contrast.py` lê as cores fixas do código e calcula a luminância relativa. Para o fundo translúcido, considera a composição sobre branco. Nesse caso conservador, o texto principal do balão tem contraste de 16,52:1, os metadados 10,43:1 e o rótulo de menor contraste 7,56:1. O texto do botão tem 10,18:1 e a borda branca de foco contra o fundo do botão tem 10,93:1. O teste verifica os valores de texto de 4,5:1 e do indicador de foco de 3:1 como referências dos critérios [1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) e [1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) da WCAG 2.2.

Esse cálculo verifica as cores declaradas e as hipóteses de composição. O foco sobre o desktop depende do conteúdo atrás do ator. A navegação por teclado e o foco visível foram observados no Shell. Leitores de tela, fontes e saídas físicas ainda precisam de avaliação própria.

## Medições no GNOME

O laboratório executou Debian 13.8, GNOME Shell 48.7 headless/Wayland, com monitores virtuais de 800 × 600 e 1024 × 768, sem aplicativos de usuário. Após 15 segundos de aquecimento inicial, foram feitas duas repetições de 15 segundos por cenário, com intervalo de amostragem de dois segundos. A revisão `2875a4f` precede a issue #25 e `a2a66e8` contém a implementação dela. Cada revisão usou um processo novo do Shell, mantido entre os cenários e as duas repetições. O cenário de múltiplas tarefas começou com sete e terminou com treze sessões.

As amostras sanitizadas estão em [measurements.json](assets/issue-26/measurements.json). Elas preservam os tempos, ticks relativos e RSS sem publicar identificadores de processo. Para cada revisão, a tabela mostra a primeira e a segunda repetição. A CPU é relativa a um núcleo e a PSS é medida nas extremidades.

| Revisão | Cenário | CPU, rep. 1 / 2 | RSS mediana, rep. 1 / 2 (KiB) | PSS início → fim, rep. 1 / 2 (KiB) |
| --- | --- | --- | --- | --- |
| `2875a4f` | Desabilitada, início | 0,333% / 0,067% | 224260 / 223916 | 176429 → 178807 / 176280 → 178867 |
| `2875a4f` | Repouso | 0,200% / 0,133% | 224580 / 224032 | 179117 → 179383 / 179060 → 179012 |
| `2875a4f` | Caminhada | 2,867% / 2,933% | 223912 / 224088 | 179402 → 178285 / 179120 → 179146 |
| `2875a4f` | Balão aberto | 0,667% / 0,733% | 224048 / 224420 | 178532 → 178895 / 179582 → 179358 |
| `2875a4f` | Múltiplas tarefas | 0,800% / 0,800% | 224100 / 224412 | 179018 → 179106 / 179518 → 179410 |
| `2875a4f` | Desabilitada, fim | 0,067% / 0,067% | 223892 / 224300 | 176583 → 178913 / 179583 → 179339 |
| `a2a66e8` | Desabilitada, início | 0,333% / 0,067% | 224996 / 224436 | 177105 → 179620 / 177094 → 179664 |
| `a2a66e8` | Repouso | 0,200% / 0,200% | 225160 / 224536 | 179725 → 179785 / 179865 → 179777 |
| `a2a66e8` | Caminhada | 2,933% / 2,733% | 225256 / 224684 | 180077 → 179592 / 179777 → 180027 |
| `a2a66e8` | Balão aberto | 0,733% / 0,733% | 224788 / 225060 | 180111 → 179737 / 180405 → 178909 |
| `a2a66e8` | Múltiplas tarefas | 0,867% / 0,733% | 224636 / 223816 | 179772 → 179856 / 179022 → 178998 |
| `a2a66e8` | Desabilitada, fim | 0,200% / 0,133% | 224524 / 223724 | 177173 → 179731 / 176477 → 178963 |

A coleta de lixo, o aquecimento e a atividade do Shell interferem na comparação entre revisões. Os números incluem todo o processo e não demonstram uma regressão ou economia incremental atribuível ao Lúmen. A preferência `movement-paused` ainda não existia na revisão anterior. A caminhada e os demais estados foram conferidos durante a coleta.

Uma coleta adicional de 30 segundos de caminhada usou um processo separado por revisão, após 15 segundos de aquecimento. Os dois monitores e as configurações eram iguais, com mouse desligado, caminhada restrita ao monitor atual e animações ligadas. Os registros `walk-warmed` estão no mesmo arquivo JSON.

| Revisão | CPU de um núcleo | RSS mediana (KiB) | PSS início → fim (KiB) |
| --- | --- | --- | --- |
| `2875a4f` | 2,800% | 224504 | 179459 → 179591 |
| `a2a66e8` | 2,833% | 223894 | 179097 → 179121 |

Essa amostra adicional contém uma observação por revisão. A diferença de 0,033 ponto percentual de CPU abrange o Shell inteiro e é insuficiente para atribuição causal.

## QA integrado no GNOME

O laboratório de QA usa Debian 13, GNOME Shell 48.7, Wayland e monitores virtuais em sessão isolada. Os resultados abaixo reúnem verificações do ciclo das issues anteriores. O roteiro para repetir em uma sessão própria está no [guia de desenvolvimento](../development.md#smoke-test-do-companion-autônomo).

No candidato `a2a66e8`, o QA em Debian 13.8/GNOME 48.7 Wayland alterou a escala de um monitor virtual de 1 para 1,24878, passando de 1024 para aproximadamente 820 pixels lógicos. A inversão da disposição horizontal e sua restauração mantiveram o mascote visível e limitado à área disponível. A conexão e remoção de um terceiro monitor durante a caminhada preservaram a posição e a persistência.

Uma janela GTK maximizada recebeu cliques fora da silhueta e no canto transparente. O sprite recebeu cliques quando as interações estavam ligadas e os deixou passar quando foram desligadas. A ocultação em tela cheia foi verificada em um monitor, com o mascote visível no outro e restaurado ao sair da tela cheia. Um arraste real interrompeu a caminhada e terminou sem captura residual. Em cinco ciclos de desativação e reativação, dois durante arraste, o serviço D-Bus desapareceu e voltou, a opacidade retornou a 255 e não restaram pausas. Os logs analisados não apresentaram `JS ERROR` ou `CRITICAL` do Lúmen.

Em uma sessão com um monitor virtual de 1024 × 768, o mascote caminhou e um pedido de aprovação interrompeu a caminhada e exibiu o estado de atenção. Desabilitar e reabilitar a extensão restaurou a visibilidade e a opacidade.

- **Entrada:** no [QA da #20](https://github.com/crysnanth/lumen-companion/pull/64), uma janela GTK recebeu cliques nas áreas transparentes. Clique duplo e arraste não produziram clique residual. O acesso pelo seletor do Shell, menu e ação por teclado teve foco visível.
- **Balões:** o [QA da #21](https://github.com/crysnanth/lumen-companion/pull/65) verificou foco, rolagem e escolhas por teclado, incluindo a preservação de uma pergunta até ação explícita. O balão acompanha a área útil do monitor.
- **Layout e movimento:** o [QA da #17](https://github.com/crysnanth/lumen-companion/pull/61) verificou remoção, reconexão, caminhada, persistência e redimensionamento com três telas virtuais. Uma travessia a 50 px/s no [QA da #16](https://github.com/crysnanth/lumen-companion/pull/60) teve 337 amostras em 5,5 s, com maior passo de 3 px.
- **Tela cheia e ciclo de vida:** o [QA da #57](2026-12-24-issue-57-ux.md) verificou Firefox em página e vídeo WebM sintéticos locais em tela cheia, com o comportamento de ocultação ligado e desligado. O arraste entre dois monitores, cancelamento e desativação durante arraste foram testados. Uma VM QEMU/KVM com Debian 13 reiniciou o kernel e confirmou a restauração da posição. O encerramento com sono ativo e os ciclos de desativação e reativação foram verificados sem erros JavaScript da extensão no log analisado.
- **Preferências e acessibilidade:** o [QA da #25](https://github.com/crysnanth/lumen-companion/pull/68) verificou a janela Adwaita, sincronização GSettings, pausa, modo discreto, movimento reduzido, animações do GNOME e caminhada. Com o mouse desativado, o seletor de foco abriu o menu e o painel. Avisos de agentes continuaram visíveis durante a pausa.
- **Prioridade e privacidade:** o [QA da #23](https://github.com/crysnanth/lumen-companion/pull/67) verificou três sessões concorrentes, orientação e resolução individual. Canários em campos arbitrários não apareceram no painel ou nos balões examinados. O [QA da #22](https://github.com/crysnanth/lumen-companion/pull/66) verificou convite após inatividade real, expiração, preempção por agente e limpeza dos watches.

## Limites e reprodução manual

Os testes de GNOME usam monitores virtuais. Repetir com um e dois monitores físicos, escalas fracionárias reais e docks que reservem áreas pode revelar diferenças de hardware ou driver. O comportamento em jogos e em vídeo remoto do YouTube não foi verificado. O teste de Firefox local cobre os sinais de tela cheia do compositor naquele ambiente, sem validar jogos, GPU ou desempenho de vídeo. Verificações de foco e navegação não substituem uma avaliação com leitor de tela ou medição de contraste visual. Os testes de paleta e foco são automatizados, e o foco visível foi observado no Shell.

Para reproduzir o teste de entrada, abra um aplicativo de teste atrás do mascote, clique dentro e fora da silhueta e do balão, alterne a tela cheia e remova um monitor durante a caminhada. Desative a extensão durante um arraste ou sono. Confira o aplicativo abaixo, a posição restaurada e os logs do Shell. Repita com a animação do GNOME desligada e navegue com Ctrl+Alt+Tab, Tab, Shift+Tab, Menu e Escape. Registre a topologia e as limitações observadas.
