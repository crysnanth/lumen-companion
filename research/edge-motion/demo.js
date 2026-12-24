import {createEdgeMotion, stepEdgeMotion} from './geometry.js';

const canvas = document.querySelector('#scene');
const ctx = canvas.getContext('2d');
const side = document.querySelector('#side');
const platform = document.querySelector('#platform');
const play = document.querySelector('#play');
const step = document.querySelector('#step');
const reset = document.querySelector('#reset');
const status = document.querySelector('#status');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const area = {x: 40, y: 40, width: 820, height: 440};
const size = {width: 26, height: 30};
const modeLabels = {climb: 'Escalando', hang: 'Pendurado', jump: 'Saltando', fall: 'Caindo', landed: 'Pousou'};
let state;
let frame = null;
let previous = null;
let animationTime = 0;
let playing = false;
let lastLabel = '';

function platforms() {
    return platform.checked ? [{id: 'fixture', x: 150, y: 313, width: 600}] : [];
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#141a23';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#20303c';
    ctx.fillRect(area.x, area.y, area.width, area.height);
    ctx.strokeStyle = '#72eff0';
    ctx.lineWidth = 2;
    ctx.strokeRect(area.x, area.y, area.width, area.height);
    ctx.font = '14px system-ui';
    ctx.fillStyle = '#b8c9d4';
    ctx.fillText('Área de trabalho simulada', area.x + 12, area.y + 22);
    for (const p of platforms()) {
        ctx.fillStyle = '#436375';
        ctx.fillRect(p.x, p.y, p.width, 10);
        ctx.fillStyle = '#b8c9d4';
        ctx.fillText('Plataforma simulada', p.x + 8, p.y + 28);
    }
    // A small local pixel drawing, unrelated to the extension's sprite cache.
    const x = Math.round(state.x);
    const y = Math.round(state.y);
    const phase = Math.floor(animationTime * 8) % 2;
    ctx.fillStyle = '#52f5f5';
    ctx.fillRect(x + 4, y + 4, 18, 17);
    ctx.fillRect(x + 2, y, 6, 8);
    ctx.fillRect(x + 18, y, 6, 8);
    ctx.fillRect(x + 5, y + 21, 6, 7 + (state.mode === 'climb' ? phase * 2 : 0));
    ctx.fillRect(x + 15, y + 21, 6, 7 + (state.mode === 'climb' ? (1 - phase) * 2 : 0));
    ctx.fillStyle = '#14212c';
    ctx.fillRect(x + 8, y + 10, 3, 3);
    ctx.fillRect(x + 16, y + 10, 3, 3);
    const label = modeLabels[state.mode];
    if (label !== lastLabel) {
        status.textContent = label;
        lastLabel = label;
    }
}

function stop() {
    playing = false;
    previous = null;
    if (frame !== null)
        cancelAnimationFrame(frame);
    frame = null;
    play.textContent = 'Iniciar';
}

function advance(seconds) {
    animationTime += Math.min(seconds, 0.05);
    state = stepEdgeMotion(state, seconds, area, size, platforms());
    draw();
    if (state.mode === 'landed')
        stop();
}

function tick(timestamp) {
    frame = null;
    if (!playing)
        return;
    if (previous !== null)
        advance((timestamp - previous) / 1000);
    previous = timestamp;
    if (playing)
        frame = requestAnimationFrame(tick);
}

function restart() {
    stop();
    animationTime = 0;
    state = createEdgeMotion(area, size, side.value);
    lastLabel = '';
    draw();
}

function updateMotionPreference() {
    if (reduced.matches)
        stop();
    play.disabled = reduced.matches;
}

play.addEventListener('click', () => {
    if (playing) {
        stop();
        return;
    }
    if (state.mode === 'landed')
        restart();
    playing = true;
    play.textContent = 'Pausar';
    frame = requestAnimationFrame(tick);
});
step.addEventListener('click', () => {
    stop();
    if (state.mode === 'landed')
        restart();
    advance(0.05);
});
reset.addEventListener('click', restart);
side.addEventListener('change', restart);
platform.addEventListener('change', restart);
reduced.addEventListener('change', updateMotionPreference);
restart();
updateMotionPreference();
