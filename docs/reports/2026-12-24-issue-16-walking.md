# Caminhada autônoma da issue #16

## Comportamento

O caminhante usa `PetView.setPosition()` em intervalos de 60 ms enquanto há uma caminhada ativa. A velocidade vem da preferência `walk-speed`, em pixels por segundo. O tamanho utilizado é o retângulo estável dos pixels visíveis do sprite. Os limites vêm de `Main.layoutManager.getWorkAreaForMonitor()` com margem de 12 pixels. A área útil informada pelo GNOME considera as reservas de espaço registradas pelo compositor.

Ao alcançar uma borda, o caminhante muda de direção. Uma posição manual fora da área útil ou uma mudança de painel ou dock durante o movimento é corrigida gradualmente. Se não houver espaço para o sprite se deslocar, a caminhada termina. A remoção de um monitor pode exigir restauração imediata para um monitor restante.

Arraste, abertura do painel, alerta de agente e desativação da caminhada cancelam a ação. A posição é gravada ao terminar ou interromper a caminhada. Não há gravação de preferências a cada passo. A apresentação do balão continua acompanhando a posição do mascote e permanece limitada ao monitor. A lógica de travessia entre monitores evita bordas com espaço reservado e mantém a verificação de espaço compartilhado.

## Verificação automatizada

`./tests/run-all.sh` passou nos 22 arquivos GJS e na validação estrita do schema. `git diff --check` passou.

`tests/autonomous-walker.test.js` exercita três resoluções, origem negativa nos dois eixos, reservas em diferentes bordas, velocidade, inversão de direção e recuperação gradual após mudança da área útil. Os testes também cobrem interrupção por arraste, painel, alerta e desativação, com uma única persistência por caminhada, além de cancelamento, remoção de monitor e travessia entre monitores.

A revisão encontrou um salto de 15 pixels em um passo de 3 pixels na entrada de outro monitor. A travessia agora mantém a posição alcançada e recupera a margem do destino gradualmente. Os testes verificam cada passo nas quatro direções, nas velocidades de 50, 115, 200 e 220 pixels por segundo.

## Custo e limites da medição

O microbenchmark opcional `tests/benchmark-walking.js` executa 100.000 passos simulados por rodada, sem Shell, renderização ou agendamento real. Em cinco rodadas nesta máquina após o ajuste da travessia, os tempos foram 25,79 ms, 29,34 ms, 26,41 ms, 24,69 ms e 25,11 ms, equivalentes a 0,25–0,29 µs por passo. O teste mede a lógica JavaScript e os callbacks simulados. Ele não mede o custo de composição, animação ou atualizações de atores.

Para executar em um caminho ASCII, use `gjs -m tests/benchmark-walking.js`. Em caminhos com caracteres não ASCII, crie um link simbólico temporário para o repositório e execute o arquivo pelo link, como faz `tests/run-all.sh`.

A [medição anterior da issue #57](2026-12-24-issue-57-ux.md) observou 2,83% de um núcleo para o processo inteiro do Shell durante seis segundos de caminhada no GNOME 48.7 headless, com dois monitores virtuais. A amostra é anterior a esta alteração e não isola o custo da extensão. A escolha de 60 ms mantém a frequência já observada e limita os passos a aproximadamente 17 por segundo enquanto a caminhada está ativa.

## Validação no GNOME

No GNOME 48.7 headless/Wayland isolado, com dois monitores virtuais, o candidato `f0fe432` caminhou dentro do monitor, parou imediatamente quando a caminhada foi desabilitada e manteve a posição gravada. O retorno gradual de uma posição inicial `[24, -65]` à área útil e a interrupção por alerta também foram observados. O ajuste posterior da margem na travessia foi verificado pelos testes por passo descritos acima. A continuidade visual da travessia após esse ajuste ainda precisa de nova verificação no Shell.

Na mesma sessão, a amostra de cinco segundos do processo inteiro do Shell registrou 0,40% de um núcleo em repouso e 3,40% durante a caminhada. As medianas de RSS foram 220476 KiB e 220348 KiB, respectivamente. As amostras são curtas e não isolam o custo da extensão ou uma diferença de memória.

Uma reserva que não seja informada ao compositor, como um dock que se sobreponha à área útil sem reservar espaço, não pode ser deduzida apenas pela geometria fornecida pelo GNOME. A validação em monitores físicos permanece pendente. O roteiro está no [guia de desenvolvimento](../development.md#smoke-test-do-companion-autônomo).

## Referências

- [Implementação de `getWorkAreaForMonitor` no GNOME Shell 48.7](https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/48.7/js/ui/layout.js#L987)
- [API de área útil do Mutter](https://mutter.gnome.org/meta/method.Workspace.get_work_area_for_monitor.html)
