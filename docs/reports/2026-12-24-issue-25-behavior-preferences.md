# Preferências de comportamento

A issue [#25](https://github.com/crysnanth/lumen-companion/issues/25) reúne os controles de comportamento na página **Comportamento**. Aparência e integrações mantêm suas páginas. As alterações são gravadas pelo GSettings da extensão e aplicadas na sessão em execução.

## Movimento e prioridades

Por padrão, a caminhada e as conversas locais estão desligadas. A frequência de ações é baixa, a exploração fica restrita ao monitor atual e a ocultação em tela cheia está ligada. Valores explicitamente gravados antes da atualização são preservados pelo GSettings. Quem usava os antigos padrões sem gravar uma preferência passa a receber os novos padrões.

**Pausar movimento** cancela a ação em curso e impede novas ações locais e animações até a retomada. O estado do agente continua sendo processado e seus alertas permanecem disponíveis. O arraste manual continua disponível quando as interações com o mouse estão ligadas. O modo discreto desliga a caminhada e as animações, amplia o intervalo entre ações e suspende convites de repouso. **Reduzir movimentos** também impede a caminhada e usa quadros estáticos. A política respeita `St.Settings.enable-animations` do GNOME 48 em tempo real. A preferência de animações da extensão controla os quadros, enquanto a caminhada possui seu próprio controle.

Desabilitar o mouse cancela um arraste em curso, remove a reação de hover e libera a área para os aplicativos. O acesso por teclado permanece disponível. A opção de ações rápidas controla o menu, inclusive seu acesso por teclado.

O gesto é acompanhado desde o pressionamento. Antes do limiar, `fakeRelease()` libera a captura do arraste. Durante um arraste, a extensão usa o caminho de cancelamento do DND do GNOME 48 e libera o grab modal. A opacidade, os overlays e a pausa local são restaurados imediatamente, mesmo quando o Shell entrega `drag-end` depois. Essa parte depende dos métodos internos `_cancelDrag` e `_ungrabEvents` do DND do GNOME 48. A atualização para outra versão do Shell exige conferir esses métodos. O teclado usa um ator de foco próprio, reativo e excluído do picking, para não capturar cliques sobre os aplicativos.

## Persistência e limpeza

Chaves booleanas usam bindings do GSettings. Os seletores de tamanho, velocidade e frequência sincronizam alterações nos dois sentidos, inclusive quando outro processo modifica as preferências. As conexões de mudança e o sinal das configurações do Shell são desconectados ao desabilitar a extensão. A janela desconecta os seletores ao fechar. A política de movimento usa valores simples e pode ser reaproveitada por outra plataforma. O JSON portátil das integrações permanece separado.

As decisões de binding seguem [Gio.Settings](https://docs.gtk.org/gio/class.Settings.html) e a documentação de [preferências do GNOME](https://gjs.guide/extensions/development/preferences.html). A preferência do Shell é descrita em [St.Settings](https://gnome.pages.gitlab.gnome.org/gnome-shell/st/class.Settings.html). A implementação usa a propriedade disponível no GNOME 48.

## Verificação

`./tests/run-all.sh` valida a política de movimento, a pausa durante uma ação e um alerta, callbacks antigos, limpeza, defaults e sincronização de dois objetos GSettings com um backend de memória. Os testes de interação cobrem o acesso por teclado com o mouse desabilitado e a liberação da captura antes e depois do início do arraste, incluindo callbacks tardios. `git diff --check` verifica o patch. A entrega de eventos de teclado e o grab do compositor requerem também QA numa sessão GNOME real. O [roteiro de desenvolvimento](../development.md#smoke-test-do-companion-autônomo) descreve a validação visual de controles, arraste, tela cheia e acessibilidade.
