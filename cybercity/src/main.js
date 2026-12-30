import { Engine } from './engine/Engine.js';
import { SYSTEMS } from './systems/index.js';

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/neon-kaido/nk-sw.js', { scope: '/' }).catch(() => {});
}

const loading = document.getElementById('loading');
const fill = loading.querySelector('.fill');
const label = loading.querySelector('.label');

const engine = new Engine(document.getElementById('app'));
await engine.init(SYSTEMS, (p, name) => {
  fill.style.width = `${(p * 100).toFixed(0)}%`;
  label.textContent = name.toUpperCase();
  engine.ctx?.net?.setLoadProgress?.(p, name);
});
label.textContent = 'WARMING UP';
engine.ctx?.net?.setLoadProgress?.(0.99, 'WARMING UP');
for (let i = 0; i < 2; i++) { engine.postfx.render(); await new Promise((r) => requestAnimationFrame(r)); }
engine.ctx?.net?.setWorldReady?.();
loading.classList.add('done');
engine.start();
