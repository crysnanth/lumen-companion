# Travessia e mudanças de monitor da issue #17

## Geometria e movimento

O caminhante usa os retângulos globais de `Main.layoutManager.monitors` e as áreas úteis informadas pelo Shell. As coordenadas já estão no espaço lógico usado pelos atores do GNOME. O valor de escala do monitor não é aplicado novamente às posições. Isso permite origens negativas e combinações de escalas sem converter o movimento para pixels físicos.

Uma borda só permite travessia quando os monitores são contíguos, há espaço compartilhado suficiente para o sprite e nenhuma reserva bloqueia a borda. Em uma disposição desalinhada, o mascote se aproxima gradualmente da parte utilizável da borda antes de atravessar. A distância por passo continua limitada pela velocidade. Sem uma passagem válida, ele inverte a direção. A opção de explorar todos os monitores e a proteção de tela cheia continuam sendo respeitadas.

## Mudanças de layout

O sinal `monitors-changed` interrompe a ação atual e reconcilia a posição **ao vivo** com o novo layout. O Shell substitui seus objetos de monitor antes de emitir o sinal, por isso a extensão conserva uma cópia da geometria anterior. A reconciliação preserva a posição relativa de um monitor identificado pela geometria, tamanho único ou índice com sobreposição. Uma posição que ainda está coberta por monitores e áreas úteis pode permanecer sobre uma borda compartilhada.

Quando o monitor desaparece, o mascote é colocado em uma área útil disponível. A posição anterior pode ser recuperada se o monitor voltar antes de um novo movimento real. Um passo de caminhada invalida esse retorno. Se uma mudança de layout interromper a caminhada após algum movimento, a extensão grava a posição ao vivo já reconciliada. Sem movimento, a colocação forçada pela remoção não sobrescreve a preferência salva. Se não houver monitores ou nenhum comportar o sprite, a apresentação é ocultada até existir uma área utilizável. Uma gravação pendente aguarda uma área utilizável.

Alterar o tamanho do mascote durante uma desconexão preserva o retorno pendente e a preferência salva. A seleção do monitor de origem usa o tamanho anterior ao deslocamento forçado. A posição recuperada é limitada ao espaço disponível para o novo tamanho.

Os alvos de clique são limitados às partes cobertas pelos monitores ativos. Durante o arraste, cada monitor recebe seu próprio alvo de soltura, removido ao terminar ou cancelar. Uma lacuna entre monitores não recebe uma região retangular de entrada.

## Verificação

`./tests/run-all.sh` e `git diff --check` passaram. Os testes cobrem travessia lateral e vertical nos dois sentidos, origens negativas, dimensões e escalas diferentes, alinhamento gradual de telas deslocadas, limites por passo e reservas na borda. Também cobrem reindexação, mudança de tamanho, desconexão, reconexão, ausência de área utilizável e recorte de bandas interativas em lacunas.

Os testes de estado de layout cobrem a sequência desconexão, caminhada e reconexão, além da interrupção com restauração da posição gravada. Uma mudança sem movimento preserva a preferência original.

As regressões também verificam desconexão, aumento ou redução do mascote e reconexão. Um dos casos começa sobre a borda compartilhada, onde a mudança de tamanho altera o monitor que contém o centro do sprite.

A identificação usa a geometria disponível no Shell. Monitores de mesmo tamanho trocados de posição ou substituídos podem ser ambíguos. A extensão escolhe uma posição segura nesses casos. A validação visual e de hotplug do candidato em uma sessão GNOME ainda é necessária. O roteiro para repetir os cenários está no [guia de desenvolvimento](../development.md#smoke-test-do-companion-autônomo).

## Referências

- [Atualização dos monitores no GNOME Shell 48.7](https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/48.7/js/ui/layout.js#L383)
- [Sinal `monitors-changed` no layout do Shell 48.7](https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/48.7/js/ui/layout.js#L603)
- [Geometria de monitor no Mutter](https://mutter.gnome.org/meta/method.Display.get_monitor_geometry.html) e [escala do monitor](https://mutter.gnome.org/meta/method.Display.get_monitor_scale.html)
