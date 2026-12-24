# Catálogo e pacotes de sprites

O Lúmen inclui um catálogo de animações em `gnome-extension/lib/animation-manifest.js` e imagens em `gnome-extension/assets/sprites/`. O catálogo é distribuído junto da extensão. Ele não carrega pacotes externos em tempo de execução.

## Formato das imagens

- Cada arquivo é um PNG de 64 × 64 pixels com canal alfa. A origem é o canto superior esquerdo e o ponto de apoio é `(32, 64)`, na borda inferior do canvas.
- Mantenha os pés ou a base do personagem próximos à mesma linha em todos os quadros. Os pixels transparentes fazem parte do canvas e não devem ser removidos por recorte.
- Desenhe na grade original. O ator usa os filtros `NEAREST` para ampliar a imagem aos tamanhos de 96, 128 e 160 pixels. Os fatores 1,5 e 2,5 podem produzir blocos de largura alternada, como esperado ao ampliar pixels por uma razão não inteira.
- As imagens de cada estado podem ter nomes diferentes. Guarde os arquivos diretamente em `assets/sprites/` e liste-os explicitamente no catálogo.

## Metadados de uma animação

Cada entrada declara `id`, `files`, `delays`, `loop` e `fallback`. `files` contém os nomes na ordem de exibição e `delays` contém a duração correspondente em milissegundos. A quantidade de quadros pode variar. Quando `loop` é `false`, o controlador volta ao estado de retomada informado pelo chamador ao concluir a sequência.

```js
{
    id: 'waving',
    files: ['waving-0.png', 'waving-1.png', 'waving-0.png', 'waving-2.png'],
    delays: [150, 160, 130, 160],
    loop: true,
    fallback: 'idle',
    mirrorX: [false, false, false, false],
}
```

`mirrorX` é opcional e, quando presente, tem uma opção booleana para cada passo. Use-o para reaproveitar uma pose simétrica. `fallbackFiles` pode fornecer um PNG sem inversão por passo para instalações com os arquivos antigos. Se a imagem principal não estiver disponível, o controlador tenta esse arquivo e depois o estado `fallback`. Uma cadeia circular termina em uma busca pelos quadros de `idle`. Arquivos corrompidos também seguem esse caminho. `speedScaled` é opcional e aplica a velocidade de caminhada às durações declaradas.

Os identificadores usados pela interface e pelo controlador de comportamentos precisam continuar presentes. Uma aparência pode trocar os arquivos mantendo esses identificadores. Para adicionar um comportamento com um identificador novo, também é necessário integrá-lo ao controlador que o solicita.

## Preparação e validação

1. Coloque os PNGs em `gnome-extension/assets/sprites/` e atualize o catálogo. Preserve os arquivos legados usados em `fallbackFiles`.
2. Gere os limites visíveis e as regiões de entrada com `./scripts/generate-ux-sprites.sh --geometry-only`. Esse modo lê o catálogo e preserva os PNGs. Confira `gnome-extension/lib/sprite-hitboxes.js` e o diff visual dos arquivos.
3. Execute `./tests/run-all.sh` e `git diff --check`. Os testes verificam dimensões, transparência, quadros distintos, ancoragem, cobertura das regiões de entrada, fallback, espelhamento e ampliação sem mistura de cores.
4. Teste no GNOME/Wayland os tamanhos disponíveis, clique fora da silhueta, arraste, bordas e transições de estados. Se a nova arte ultrapassar os limites estáveis de `sprite-geometry.js`, revise também essa geometria e as consequências para posições salvas.

O comando `./scripts/generate-ux-sprites.sh` sem argumentos recria os quadros derivados da arte padrão e as regiões de entrada. Use `--geometry-only` para preservar arte criada manualmente. Ao empacotar, inclua `--extra-source=lib --extra-source=assets` conforme o [guia de desenvolvimento](development.md).

## Carregamento e memória

O ator exibe um quadro por vez. O cache da extensão mantém até seis conteúdos de imagem recentemente usados, criados sob demanda, e libera suas referências quando a extensão é desabilitada. O arraste mantém uma referência temporária ao quadro exibido. Os conteúdos usam texturas próprias, evitando a política permanente do cache global de ícones do Shell. A coleta de objetos e a liberação de recursos gráficos podem ocorrer posteriormente.

Execute `./scripts/benchmark-sprite-memory.sh` para medir imagens decodificadas em processos GJS separados. O teste informa os bytes dos pixels e o RSS do processo para um quadro, seis quadros e o catálogo completo. Ele usa GdkPixbuf e não mede memória de GPU ou o consumo incremental da extensão dentro do Shell. O [relatório da issue #18](reports/2026-12-24-issue-18-sprites.md) registra uma amostra e suas limitações.
