# Respostas a perguntas de agentes

A issue [#24](https://github.com/crysnanth/lumen-companion/issues/24) investiga respostas pelo balão. A pesquisa de 24/12/2026 não encontrou um canal comprovado e autorizado para anexar o Lúmen às sessões de CLI que os adaptadores atuais apenas observam. Os dois adaptadores declaram `can_reply_to_input: false`. O balão continua oferecendo **Ver onde responder**, que mostra a orientação para a interface original. Ele não abre uma janela cuja identidade não foi verificada, não envia respostas e não decide permissões.

## Capacidades verificadas

| Integração | Observar | Abrir origem | Responder texto ou escolha | Aprovar permissões |
| --- | --- | --- | --- | --- |
| Codex CLI com os hooks atuais | Eventos de ciclo de vida, trabalho e permissão mapeados. | Orientação para o terminal original. O hook não identifica uma janela verificável. | Desabilitado. O mapeador não recebe um canal de resposta de solicitação. | Somente a interface original. O hook `PermissionRequest` aceita decisões em sua própria execução, e o Lúmen não emite essas decisões. |
| Codex App Server, cliente que hospeda ou conecta a sessão | Fluxo bidirecional de threads, turnos e itens no transporte configurado. | Depende de o host conhecer e controlar a conexão e a interface. | O protocolo oferece `item/tool/requestUserInput` para o cliente daquela solicitação. O Lúmen não implementa esse cliente. | Há solicitações oficiais de aprovação para o host. O Lúmen não as encaminha nem decide. |
| Claude Code com os hooks atuais | Eventos de ciclo de vida, permissão e notificações mapeados. | Orientação para a janela ou terminal original, sem vínculo verificável. | Desabilitado. Hooks podem responder a algumas interações durante sua própria execução, inclusive `Elicitation` e `PreToolUse` em fluxos documentados. O adaptador atual somente envia uma notificação e encerra. | O protocolo de hooks permite decisões em eventos de permissão. O adaptador não emite decisões. |
| Claude Agent SDK, aplicação que executa a consulta | O host recebe mensagens da consulta e callbacks. | Depende da aplicação que mantém a consulta. | `canUseTool` pode receber `AskUserQuestion`; o host coleta respostas e devolve a entrada apropriada. O modo de streaming também aceita mensagens na sessão controlada pelo SDK. | O callback também participa do fluxo de permissões. O Lúmen não o usa para aprovar ferramentas. |

### Limites de identidade e protocolo

No Codex App Server, uma conexão configurada pelo host pode atender solicitações do servidor. `turn/steer` exige `expectedTurnId` e envia entrada a um turno ativo. Ele não substitui uma resposta ao pedido JSON-RPC pendente. `item/tool/requestUserInput` pode representar também uma aprovação de ferramenta ou MCP. O nome do método e o estado visual `input_required` não demonstram que se trata de uma pergunta de esclarecimento.

O host precisa correlacionar o identificador da conexão e da thread, o turno, o item e o ID da requisição JSON-RPC original. O ID da requisição pode ser string ou inteiro e deve conservar seu tipo no mapeamento. O `itemId` não substitui o ID JSON-RPC. `serverRequest/resolved` com `threadId` e `requestId` também pode indicar limpeza por interrupção ou término. Ele sozinho não confirma que uma resposta do Lúmen foi recebida. O host deve invalidar pedidos resolvidos ou expirados e distinguir falha confirmada de entrega incerta.

No Claude Agent SDK, `canUseTool` pertence à consulta mantida pela aplicação. A resposta de `AskUserQuestion` usa as perguntas originais e as respostas selecionadas. A permissão para executar outra ferramenta segue o fluxo próprio do SDK e fica fora deste projeto. O fato de uma sessão poder ser retomada pelo SDK não demonstra que seja possível anexar um cliente à consulta de um CLI já em execução. Os hooks não estabelecem essa conexão nem identificam a janela original de forma verificável.

Os hooks de ambos os agentes podem ter efeitos de controle quando configurados para isso. Os adaptadores do Lúmen não retornam saídas de controle. A integração atual não recebe um ID de solicitação verificável, um canal autenticado de resposta ou uma associação confiável entre sessão e janela. Uma notificação D-Bus local não prova a identidade do emissor.

## Contrato separado de comandos

`integrations/common/input-reply-contract.js` define um contrato prospectivo de validação. Ele não transporta dados nem executa comandos. `NotifyEvent` continua aceitando somente notificações v1 e não é um canal de respostas. O estado `input_required` não concede capacidade de resposta. `can_reply_to_input` pertence ao descritor local do adaptador, começa falso e nunca é lido de um evento recebido.

Um futuro host verificado deverá fornecer um pedido atual `input_request` com `source`, `connection_id`, `session_id`, `task_id` e `request_id` correlacionados, finalidade `clarification`, estado `pending`, sensibilidade explicitamente falsa, formato permitido e prazo monotônico ou `null` quando a ausência de prazo for confirmada. Identificadores de sessão ou tarefa inferidos de hooks não satisfazem esse requisito. O host atribui um identificador à conexão verificada e mantém o mapeamento para a requisição original. O contrato atual representa uma única pergunta por pedido. Pedidos com várias perguntas devem permanecer na interface original até haver um contrato que preserve sua atomicidade.

`request_id` preserva o tipo original como string ou inteiro seguro de JavaScript. O número `7` e a string `"7"` produzem chaves distintas na mesma conexão. Números fracionários, não finitos ou fora do intervalo de inteiros seguros são rejeitados. O host não deve converter IDs numéricos para strings nem aceitar IDs cuja precisão tenha sido perdida.

O comando `input_reply` repete a identidade completa e exige confirmação explícita do usuário, além de uma resposta textual curta de até 500 caracteres ou IDs de opções oferecidas. O contrato rejeita campos extras, finalidade desconhecida, dados sensíveis, prazo vencido, identidade divergente e escolhas ausentes. `reserveInputReply` reserva a combinação de origem, conexão, sessão, tarefa e requisição em um conjunto do host antes de qualquer envio futuro. Uma reserva repetida é rejeitada mesmo se o texto mudar. O conjunto precisa ser mantido pelo host enquanto a entrega puder estar pendente ou incerta.

A validação local não autentica uma conexão, não prova que o usuário confirmou e não garante entrega. O host futuro deve obter esses dados de fontes confiáveis, revalidar o pedido imediatamente antes do envio e impedir corridas e duplicatas no transporte. O campo de confirmação deve ser produzido exclusivamente pela ação explícita na interface confiável. O contrato não armazena o texto no conjunto de reservas. O host deve remover reservas após a resolução confirmada ou o encerramento da conexão e limitar o armazenamento sem descartar pedidos ainda incertos.

## UX proposta para uma integração futura

1. Exibir a ação de responder somente quando o adaptador, a conexão e o tipo específico de pedido forem comprovadamente suportados. Na ausência disso, manter **Ver onde responder**.
2. Mostrar agente, sessão, tarefa e pergunta confirmados pelo host, usando rótulos locais para as identidades. Permitir texto curto ou as opções oferecidas. Se houver dados sensíveis, classificação incerta ou solicitação de aprovação, direcionar à interface original.
3. Mostrar a resposta escolhida e pedir confirmação explícita. Cancelar não envia nada. Uma mudança de sessão, pedido ou prazo invalida a confirmação.
4. Ao confirmar, reservar o pedido e mostrar **Enviando**. Bloquear nova submissão enquanto estiver em andamento. Mostrar **Recebido** apenas após confirmação do transporte para a requisição exata.
5. Em falha confirmada, mostrar **Erro** e exigir nova confirmação depois de consultar o estado do host. Somente após confirmar que a entrega não ocorreu e que o pedido continua pendente o host pode liberar a reserva. Em entrega incerta, manter bloqueado até reconciliar a requisição. Uma resolução ou expiração remota invalida a interface, sem enviar novamente.

Nenhuma dessas ações de envio está habilitada nesta versão. A extensão mantém sua limpeza e prioridades atuais. Nenhum terminal é automatizado e nenhuma aprovação remota é implementada.

## Fontes e verificação

- [Codex App Server](https://learn.chatgpt.com/docs/app-server) descreve o transporte, `turn/steer`, pedidos de entrada e `serverRequest/resolved`.
- [Hooks do Codex](https://learn.chatgpt.com/docs/hooks) descreve os eventos, saídas e decisões de permissão.
- [Claude Agent SDK — entrada e permissões](https://code.claude.com/docs/en/agent-sdk/user-input) descreve `canUseTool` e `AskUserQuestion`.
- [Claude Code — hooks](https://code.claude.com/docs/en/hooks) descreve `Elicitation`, `PreToolUse` e `PermissionRequest`.
- [Claude Agent SDK — mensagens em sessão](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode) descreve a entrada em streaming no host.
- O schema gerado pelo Codex CLI local `0.177.0-alpha.2.1` confirmou os campos de `ToolRequestUserInputParams`, `ToolRequestUserInputResponse` e `ServerRequestResolvedNotification`. O schema identifica o pedido como experimental. O CLI Claude não estava instalado neste ambiente e não houve sessão de SDK gerenciada para teste de envio.

`tests/input-reply-contract.test.js` verifica o bloqueio dos adaptadores atuais, identidade completa, prazo, confirmação, tipos de resposta, opções, duplicidade e recusa de aprovações e dados sensíveis. `tests/attention-bubbles.test.js` verifica que um evento externo que declara capacidade de resposta continua mostrando apenas orientação. Os testes usam um descritor sintético e não enviam mensagens a agentes reais.
