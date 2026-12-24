# Pesquisa de movimento em bordas e janelas

A issue #27 avalia efeitos opcionais inspirados em Shimeji. A caminhada do MVP continua com sua geometria e seus controles atuais. A pesquisa e a demonstração ficam fora da extensão e podem ser ignoradas na entrega do roadmap #14.

## Resultado

| Comportamento | Viabilidade no GNOME/Wayland | Limites |
| --- | --- | --- |
| Escalar uma borda, ficar pendurado e saltar | Viável como movimento local dentro de uma área útil conhecida pelo Shell | A borda da área útil pode ficar junto a um painel, dock ou outro monitor. É preciso definir a borda por monitor e respeitar seus limites, a pausa e a preferência de movimento. |
| Gravidade e pouso no chão | Viável com passos limitados e detecção de cruzamento da superfície | Mudanças de layout exigem recalcular ou interromper o movimento. A animação pode ficar pausada quando o personagem perde prioridade para um agente. |
| Pouso em janela | Possível com restrições dentro do Shell | Exige observar geometria e visibilidade de janelas reais. Um retângulo de moldura não representa a região visível ou clicável. Sobreposição, minimização, espaço de trabalho, tela cheia e decorações exigem tratamento próprio. |
| Acompanhar janela em movimento | Limitado e de maior risco | Sinais de posição, tamanho e remoção podem informar mudanças, mas eventos concorrentes, mudança de monitor e troca de espaço de trabalho tornam a continuidade incerta. A proposta inicial é soltar o personagem quando o suporte mudar. |
| Mover janelas, injetar entrada ou ler seu conteúdo | Fora do escopo | Nenhum desses recursos é usado ou proposto. O personagem não deve alterar foco, empilhamento, posição ou conteúdo de aplicativos. |

Um cliente Wayland comum não tem acesso geral à posição global nem às superfícies de outros clientes. O compositor decide a disposição e a entrega de entrada. Uma extensão do GNOME Shell roda dentro do compositor e pode consultar APIs privilegiadas do Mutter. Essa capacidade amplia o risco de privacidade e de incompatibilidade e não torna o mesmo recurso portátil para um cliente Wayland comum.

No GNOME, a área útil por monitor já é usada pela caminhada. Para uma borda de tela não é necessário observar janelas. Para um pouso em janela seria preciso verificar a janela gerenciada, seu espaço de trabalho, visibilidade e ordem de empilhamento, além de lidar com sua remoção. As APIs de moldura e os sinais de posição e tamanho não fornecem, sozinhos, uma superfície segura de pouso. Janelas sobrepostas, minimizadas, em tela cheia ou com geometria ambígua devem ser descartadas. A política de oclusão ainda requer validação em um futuro protótipo no compositor.

## Protótipo isolado

`research/edge-motion/` contém um modelo JavaScript puro e uma demonstração local em canvas. A área, a plataforma e o personagem são inteiramente simulados. O modelo sobe pela borda, espera, salta e cai sobre o piso ou uma plataforma de mão única. O passo é limitado a 50 ms e o pouso verifica o percurso descendente para evitar atravessar plataformas finas. Se a plataforma simulada mudar de altura ou deixar de sustentar o personagem, ele cai sem segui-la. A demonstração oferece pausa, avanço manual, reinício e seleção de borda. A preferência de movimento reduzido desliga a reprodução automática.

Para executar a demonstração a partir da raiz do repositório, use

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory research/edge-motion
```

Abra `http://127.0.0.1:8765/` e encerre o servidor com Ctrl+C. A demonstração recebe apenas os controles da própria página. Ela não consulta janelas, não registra entrada global, não acessa o D-Bus e não modifica a extensão. Não há instalação ou ativação automática.

Os testes em `tests/edge-motion-research.test.js` cobrem os dois lados, as fases, limites com coordenadas negativas, passos longos, entrada inválida, pouso no piso e na plataforma, liberação e mudança de área. A demonstração foi exercitada em Firefox headless com perfil temporário e controles locais. Isso verifica a página e o modelo, sem validar integração com o GNOME Shell ou hardware físico.

## Compatibilidade e observação

A pesquisa consultou as fontes oficiais abaixo em 24 de dezembro de 2026. A documentação online do Mutter e do Shell pode mostrar uma versão mais nova que a versão instalada. No ambiente Debian 13.8 com GNOME 48.7 e GJS 1.82.3, a introspecção local confirmou `Meta.Window.get_frame_rect` e os sinais `position-changed`, `size-changed` e `unmanaged`. Isso confirma a presença dos símbolos, sem executar consultas a janelas reais. O protótipo não depende dessas APIs.

Para uma implementação futura, a versão mínima suportada deve ser testada no Shell real. A geometria de moldura é um retângulo de referência e pode diferir da área visível em presença de decorações, sombras, recortes e oclusão. Uma implementação também teria de considerar janelas em outros espaços de trabalho, mudanças de escala, hotplug e a corrida entre sinais e destruição. A lista de atores não deve ser tratada como uma ordem de empilhamento garantida. Nenhum título, conteúdo, captura ou entrada de janela é necessário para esta pesquisa.

## Custo estimado

O microbenchmark executado em Debian 13.8, x86_64, Intel Core i5-10210U, GJS 1.82.3, usa cinco rodadas de um milhão de passos por cenário. O processo é aquecido antes da coleta. O tempo de CPU vem de `/proc/self/stat` com `getconf CLK_TCK` igual a 100, e RSS e pico de RSS vêm de `/proc/self/status`. O relógio monotônico mede o tempo decorrido. O cenário de layout alterna duas áreas e plataformas sintéticas a cada seis passos de 1/60 s, equivalentes a 10 mudanças por segundo na projeção.

| Cenário | CPU por passo, mínimo a máximo | CPU projetada a 60 passos/s, um núcleo | RSS após rodada |
| --- | --- | --- | --- |
| Borda e piso | 0,61–0,69 µs | 0,0037–0,0041% | 34.136–37.264 KiB |
| Plataforma sintética | 0,68–0,81 µs | 0,0041–0,0049% | 34.156–36.384 KiB |
| Layout sintético a 10 Hz | 0,70–0,82 µs | 0,0042–0,0049% | 34.656–36.980 KiB |

O pico acumulado do processo chegou a 39.936 KiB. Os valores incluem o runtime GJS, o laço, alocações, coleta de lixo e checksum. O intervalo de ticks de 10 ms limita a precisão. A projeção é a média do laço acelerado multiplicada por 60 e não uma medição de quadros em tempo real. RSS e pico não representam memória incremental da extensão. O cenário de mudanças não mede sinais do Mutter, composição, GPU, desenho ou interação com outros aplicativos. Uma versão integrada precisaria de medições comparativas no processo Shell com a extensão desligada e ligada, durante movimento e mudanças reais de layout.

Para reproduzir a coleta no Linux com GJS e `getconf`, use

```sh
./scripts/benchmark-edge-motion.sh
```

O argumento opcional define a quantidade de passos por rodada, por exemplo `./scripts/benchmark-edge-motion.sh 100000`. A saída JSON inclui tempos, memória e checksum. O benchmark só roda por comando explícito e não cria processo residente.

## Critérios para propostas futuras

Uma proposta separada de movimento em bordas de tela pode ser considerada depois de validar a geometria em monitores reais, inclusive mudança de escala e área útil, com pausa, movimento reduzido, drag e prioridade de agentes. O efeito deve ser opcional, manter click-through e encerrar seus timers ao desativar a extensão. A aprovação depende de comparação de CPU e memória com a extensão desligada e de verificação visual no Shell.

Uma proposta de pouso em janelas exige primeiro uma avaliação de privacidade, visibilidade e empilhamento nas versões suportadas. Se essa avaliação passar, um protótipo opt-in poderia observar apenas geometria e ciclo de vida das janelas necessárias, agrupar eventos frequentes e remover sinais e fontes na desativação. O teste deve cobrir remoção, minimização, tela cheia, troca de espaço de trabalho e mudanças de monitor. Se a geometria ficar incerta ou o custo afetar a responsividade do Shell, o efeito deve ser abandonado. Nenhuma dessas propostas habilita observação de janelas ou altera o MVP hoje.

## Fontes

- [Protocolo Wayland e modelo de superfícies](https://wayland.freedesktop.org/docs/book/Protocol.html)
- [Mutter — `Meta.Window.get_frame_rect`](https://mutter.gnome.org/meta/method.Window.get_frame_rect.html)
- [Mutter — sinal `position-changed`](https://mutter.gnome.org/meta/signal.Window.position-changed.html), [`size-changed`](https://mutter.gnome.org/meta/signal.Window.size-changed.html) e [`unmanaged`](https://mutter.gnome.org/meta/signal.Window.unmanaged.html)
- [Mutter — área útil por monitor](https://mutter.gnome.org/meta/method.Workspace.get_work_area_for_monitor.html) e [visibilidade no espaço de trabalho](https://mutter.gnome.org/meta/method.Window.showing_on_its_workspace.html)
- [GNOME Shell — atores de janelas](https://gnome.pages.gitlab.gnome.org/gnome-shell/shell/method.Global.get_window_actors.html)
- [GLib — `timeout_add`](https://docs.gtk.org/glib/func.timeout_add.html) e [diretrizes de revisão de extensões GNOME](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
