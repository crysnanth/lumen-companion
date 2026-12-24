# Interações do Lúmen

A issue [#20](https://github.com/crysnanth/lumen-companion/issues/20) cobre clique, hover, arraste, ações rápidas e acesso por teclado no GNOME Shell.

## Comportamento

- O clique principal mantém o painel e a opção de conversa local existentes. Quando o agente está livre, o Lúmen acena brevemente. Ações de agente e pausas de arraste ou tela cheia têm prioridade.
- O olhar acompanha a posição horizontal do ponteiro sobre o personagem. Movimentos são agrupados no próximo ciclo do Shell e só trocam a pose quando a direção muda.
- O botão direito abre ações rápidas quando a opção correspondente está ativa. É possível parar, andar quando permitido, sentar, acenar ou pedir carinho. Abrir o menu interrompe a ação autônoma atual. O menu não envia comandos aos agentes.
- **Ctrl+Alt+Tab** permite selecionar Lúmen no seletor do Shell. Enter ou Espaço abre o painel, Menu ou Shift+F10 abre as ações rápidas e Escape devolve o foco à janela. Um contorno indica o foco. A extensão não solicita foco ao aparecer ou durante a caminhada.
- O arraste interrompe a autonomia e a guarda de liberação impede um clique acidental no fim do gesto. Cliques repetidos dentro do intervalo e distância de clique duplo do Shell são ignorados.
- Apenas as bandas da silhueta capturam entrada. A área transparente continua disponível aos aplicativos abaixo. O overlay de arraste existe somente durante o gesto e é removido no término e na destruição. Desligar interações com o mouse oculta os alvos e o acesso do seletor, e desligar ações rápidas destrói o menu.

## Verificação automatizada

Execute `./tests/run-all.sh` e `git diff --check`. O teste `tests/interactions.test.js` cobre gestos repetidos, liberação de arraste, bloqueios por estado, direção do olhar, prioridade de alertas e limpeza dos timers. Os testes existentes cobrem geometria, silhuetas, monitores, animações e ciclo de vida. O compilador de schemas verifica a preferência de ações rápidas.

## Verificação em sessão GNOME

Em uma sessão GNOME Shell/Wayland, com um aplicativo atrás da área transparente, confira os seguintes cenários.

1. Passe o ponteiro pelos lados do personagem, entre e saia da silhueta e confirme a direção do olhar. Clique uma vez e depois rapidamente duas vezes. O painel deve alternar uma única vez e a pose de aceno deve terminar.
2. Abra o menu pelo botão direito e escolha cada ação. Verifique o item **Andar** com a caminhada permitida e bloqueada. Feche o menu com Escape e confirme que nenhum comando foi enviado ao agente.
3. Use Ctrl+Alt+Tab para focar Lúmen, abra o painel e o menu pelo teclado e retorne à janela com Escape. Confirme que a extensão não toma foco durante ações espontâneas.
4. Arraste durante uma caminhada e solte em outro monitor. Confirme posição persistida, ausência de clique ao soltar e prioridade de um alerta recebido durante o gesto. Clique em aplicativos nos espaços transparentes ao redor da silhueta.
5. Desative as interações e o menu nas preferências, depois desabilite e reabilite a extensão durante um gesto. Confira que não restam menus, overlays ou fontes ativos.

Os testes automatizados não simulam o compositor nem medem acesso por leitores de tela. A navegação real, o foco e a passagem de entrada precisam da verificação acima.

A regressão de retorno de alerta com hover estacionário é coberta em `tests/hover-recovery.test.js`. O teste verifica que a guarda compartilhada de abertura por mouse e teclado volta a permitir o menu em idle, permanece bloqueada durante a conclusão e não é liberada por uma conclusão antiga após um novo alerta.
