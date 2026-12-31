// Recipient pages have no name editor, link issuance, or creator code.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const sparkle = document.querySelector('#celebrate');
const confetti = document.querySelector('#confetti');
const toast = document.querySelector('#toast');
let timer;
let last = 0;
sparkle?.addEventListener('click', () => {
  clearTimeout(timer);
  toast.textContent = 'A little extra joy for your 2027. ✧';
  toast.classList.add('visible');
  if (!motion.matches && performance.now() - last > 900) {
    last = performance.now();
    confetti.replaceChildren();
    for (let i = 0; i < 30; i++) {
      const piece = document.createElement('i');
      piece.style.cssText = `--x:${Math.random()*100}%;--size:${4+Math.random()*4}px;--color:${['#e8c78e','#b7654c','#d1d9bd'][i%3]};--duration:3.5s;--delay:${Math.random()*.4}s;--drift:${(Math.random()-.5)*160}px;--rotation:${Math.random()*600}deg`;
      confetti.append(piece);
    }
  }
  timer = setTimeout(() => { toast.classList.remove('visible'); confetti.replaceChildren(); }, 4400);
});
motion.addEventListener('change', () => { if (motion.matches) confetti.replaceChildren(); });
