/* Sons sintetizados (sem arquivos de áudio). */
(() => {
'use strict';
let ac, ultimo;
const mudo = () => { try { return localStorage.getItem('valk:snd') === '0'; } catch (e) { return false; } };
function nota(f, t, d, tipo, v, f2) {
  const o = ac.createOscillator(), g = ac.createGain(), i = ac.currentTime + t;
  o.type = tipo; o.frequency.setValueAtTime(f, i);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, i + d);
  g.gain.setValueAtTime(v, i); g.gain.exponentialRampToValueAtTime(0.0001, i + d);
  o.connect(g); g.connect(ac.destination); o.start(i); o.stop(i + d);
}
const sons = {
  hover: () => nota(1100, 0, .035, 'square', .008),
  click: () => { nota(190, 0, .06, 'square', .05, 90); nota(900, 0, .025, 'triangle', .03); },
  ok: () => [660, 880, 1320].forEach((f, n) => nota(f, n * .07, .18, 'triangle', .06)),
  err: () => [220, 165].forEach((f, n) => nota(f, n * .12, .16, 'square', .04)),
  abrir: () => [392, 523, 659, 784, 1047].forEach((f, n) => nota(f, n * .06, .22, 'triangle', .05))
};
function tocar(nome) {
  if (mudo() || !ac) return;
  if (ac.state === 'suspended') ac.resume();
  sons[nome]();
}
const ligar = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} };
addEventListener('pointerdown', ligar, true);
addEventListener('keydown', ligar, true);
document.addEventListener('pointerover', e => {
  const b = e.target.closest && e.target.closest('button,.btn,.mcard');
  if (b && b !== ultimo && e.pointerType === 'mouse') tocar('hover');
  ultimo = b;
});
window.ValkFX = {tocar};
})();
