# Balões interativos e responsivos

A issue [#21](https://github.com/crysnanth/lumen-companion/issues/21) reúne a apresentação de falas locais e notificações de agentes no GNOME Shell.

## Comportamento

- `SpeechBubble` reúne título, mensagem, metadados e até três ações em um único ator. Fala casual, pergunta, alerta e erro têm indicação textual e cor próprias.
- O balão prefere a posição acima do personagem e tenta abaixo ou ao lado. A posição e o tamanho são limitados à área útil do monitor do personagem, fornecida pelo Shell, incluindo os limites reservados por painéis e docks. O layout é recalculado na mudança de monitor, área útil e tamanho do mascote.
- O conteúdo rola quando ultrapassa a altura disponível. Os botões são dispostos em coluna quando não cabem lado a lado. Título, texto e metadados quebram linha.
- Somente o retângulo do balão recebe entrada. Fora dele permanecem as regiões de entrada da silhueta do personagem, descritas na issue #20. O seletor **Ctrl+Alt+Tab → Balão do Lúmen** oferece acesso explícito ao texto e aos controles. Tab alcança os botões, Page Up e Page Down percorrem o conteúdo e Escape devolve o foco à janela.
- Fala casual expira após cinco segundos ou pode ser fechada. A pergunta local permanece até escolha ou fechamento explícito. Alertas e perguntas de agentes ficam sob controle da máquina de estados e orientam o usuário a responder no aplicativo original. Falhas seguem a política de expiração de tarefas descrita na issue #15.
- O texto é tratado como texto simples, limitado a 80 caracteres no título, 600 no corpo, 180 nos metadados e 32 por ação. Controles e caracteres de controle bidirecional são removidos. Snapshots idênticos de alertas preservam a posição de leitura.

## Verificação

`./tests/run-all.sh` executa as regressões de posicionamento em quatro cantos, tamanhos 96/128/160, áreas úteis, coordenadas negativas, remoção de monitor e áreas pequenas. Os testes de mensagem cobrem sanitização, limites, ações, tipos de evento, persistência e cancelamento local. `git diff --check` verifica o patch.

Em GNOME/Wayland, confirme com um aplicativo aberto atrás do balão:

1. Mova o personagem pelos quatro cantos e entre monitores. Verifique texto, controles e limites de painéis/docks, inclusive após remover um monitor.
2. Abra uma pergunta local com texto longo. Use o botão de fechar, as ações, a roda, Ctrl+Alt+Tab, Tab, Page Up/Page Down e Escape. Verifique que fechar cancela apenas a pergunta local.
3. Envie `approval_required`, `input_required` e `task_failed`. Confirme que os alertas não são fechados localmente, que o painel não os oculta e que um evento terminal correlacionado os resolve. Confira também a expiração de falhas definida pela máquina de estados.
4. Clique no aplicativo fora do retângulo do balão e desabilite a extensão com um balão visível. Confira passagem de entrada e limpeza de atores e sinais.

Os testes GJS verificam a lógica pura e a integração dos controladores. A navegação de foco, a rolagem e as regiões reais de entrada dependem do compositor GNOME.

A revisão do PR identificou duas regressões de interação. Cliques adicionais no personagem agora preservam a pergunta aberta, inclusive depois do cooldown. Eventos sem prioridade e mensagens locais também preservam a pergunta. A navegação por Tab e Shift+Tab percorre explicitamente o texto, o botão de fechar quando disponível e cada ação visível. O controle focado é revelado na área rolável. Os testes `tests/bubble-focus.test.js`, `tests/bubble-message.test.js` e `tests/dialogue-controller.test.js` cobrem esses caminhos.
