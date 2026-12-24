# Issue #18 — catálogo de sprites

## Entrega

O catálogo declara quadros, duração, repetição, fallback e inversão por estado. A caminhada usa seis passos e reaproveita a imagem da direita por inversão para a esquerda. Olhar, sentar, alongar, acenar, receber carinho e cochilar têm quadros derivados da arte original. Os estados de agentes conservam os arquivos existentes. O gerador também atualiza as regiões de entrada e os limites visíveis usados no posicionamento.

`PetView` exibe um único ator de imagem, carrega texturas sob demanda e conserva até seis conteúdos no cache da extensão. O conteúdo direto evita o cache global permanente de ícones do Shell. A ampliação usa `NEAREST` nos dois sentidos de escala. Arquivos ausentes ou inválidos seguem a cadeia de fallback.

O formato e o procedimento para outras aparências estão em [Catálogo e pacotes de sprites](../sprite-packs.md).

## Verificações automatizadas

Em 24 de dezembro de 2026, no ambiente Debian 13 com GJS e GdkPixbuf, passaram os 23 arquivos de teste GJS e a validação estrita do schema, executados por `./tests/run-all.sh`. Também passaram `git diff --check` e as duas formas de geração, com e sem `--geometry-only`.

Os testes verificam que as imagens têm 64 × 64 pixels e alfa, que as poses possuem dados distintos e apoio consistente, que as regiões de entrada cobrem os pixels visíveis e que o espelhamento é considerado. Verificam também os caminhos de fallback, inclusive PNG inválido, a limpeza e o limite do cache. A ampliação de amostras a 96, 128 e 160 pixels com `NEAREST` preservou a paleta original no teste GdkPixbuf. O teste de paleta não substitui a observação da saída do compositor.

## Medição de memória

O comando `./scripts/benchmark-sprite-memory.sh` executa cada modo em um processo GJS separado. A amostra abaixo mede os pixels RGBA decodificados com GdkPixbuf e o RSS do processo. O catálogo referencia 62 arquivos distintos, incluindo fallbacks legados.

| Modo | Imagens retidas | Pixels decodificados | RSS antes | RSS depois |
| --- | ---: | ---: | ---: | ---: |
| Quadro atual | 1 | 16.384 B | 26.568 KiB | 28.168 KiB |
| Cache | 6 | 98.304 B | 26.500 KiB | 29.052 KiB |
| Catálogo completo | 62 | 1.015.808 B | 26.552 KiB | 29.132 KiB |

Os valores de RSS variam com o alocador e a coleta de objetos. O modo de cache percorre o catálogo e pode deixar memória liberada retida pelo processo. A medição contabiliza os pixels e o processo de teste, sem medir a memória gráfica nem atribuir uma diferença de RSS do Shell exclusivamente à extensão.

## Limites da validação

Os testes automatizados não verificam a saída visual do compositor. O roteiro no GNOME inclui os tamanhos disponíveis, as poses, o arraste, os cliques fora da silhueta e a alternância dos estados de agente. A validação em monitores físicos e em diferentes escalas de hardware permanece pendente.
