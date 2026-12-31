import { readWish, validateName, wishURL } from './wish.mjs';

const form = document.querySelector('#wish-form');
const input = document.querySelector('#name');
const recipient = document.querySelector('#recipient');
const content = document.querySelector('#greeting-content');
const message = document.querySelector('#form-message');
const reset = document.querySelector('#reset-wish');
const copy = document.querySelector('#copy-link');
const copyLabel = document.querySelector('#copy-label');
const toast = document.querySelector('#toast');
const confetti = document.querySelector('#confetti');
const copyDialog = document.querySelector('#copy-dialog');
const shareInput = document.querySelector('#share-url');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const isPrivateCreator = document.body.dataset.siteMode === 'creator';
let currentName = '';
let toastTimer;
let copyTimer;
let celebrationTimer;
let lastCelebration = 0;

function setMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
  input.setAttribute('aria-invalid', String(error));
}

function announce(text) {
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4200);
}

function render(name, { animate = false, error = '' } = {}) {
  currentName = name;
  recipient.textContent = name ? `${name}${/[.!?…。！？]$/u.test(name) ? '' : '.'}` : 'dear you.';
  const length = Array.from(name).length;
  recipient.classList.toggle('long-name', length > 14);
  recipient.classList.toggle('very-long-name', length > 35);
  input.value = name;
  reset.hidden = !name && !location.search;
  document.title = name ? `Happy New Year, ${name}! ✦ 2027` : 'A little wish for 2027 ✦';
  setMessage(error || 'A name. A little magic. A link to send.', Boolean(error));
  clearTimeout(copyTimer);
  copyLabel.textContent = 'Copy wish link';
  if (animate && !reducedMotion.matches) {
    content.getAnimations().forEach(animation => animation.cancel());
    content.classList.remove('greeting-changing');
    // A fresh animation even when a second recipient follows quickly.
    void content.offsetWidth;
    content.classList.add('greeting-changing');
  }
}

function restore() {
  clearTimeout(toastTimer);
  toast.classList.remove('visible');
  toast.textContent = '';
  const wish = readWish(location.search);
  render(wish.name, { error: wish.error });
}

function celebrate() {
  if (reducedMotion.matches) return;
  const now = performance.now();
  if (now - lastCelebration < 900) return;
  lastCelebration = now;
  clearTimeout(celebrationTimer);
  confetti.replaceChildren();
  const colors = ['#e8c78e', '#b7654c', '#d1d9bd', '#e9e0bf', '#7f9a88'];
  const pieces = document.createDocumentFragment();
  for (let i = 0; i < 38; i++) {
    const piece = document.createElement('i');
    piece.style.cssText = `--x:${Math.random() * 100}%;--size:${4 + Math.random() * 4}px;--color:${colors[i % colors.length]};--duration:${2.8 + Math.random() * 1.4}s;--delay:${Math.random() * .45}s;--drift:${(Math.random() - .5) * 180}px;--rotation:${(Math.random() - .5) * 900}deg`;
    pieces.append(piece);
  }
  confetti.append(pieces);
  celebrationTimer = setTimeout(() => confetti.replaceChildren(), 4800);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const wish = validateName(input.value);
  if (wish.error) {
    setMessage(wish.error, true);
    announce(wish.error);
    input.focus();
    return;
  }
  const url = wishURL(location.href, wish.name);
  if (url !== location.href) history.pushState(null, '', url);
  render(wish.name, { animate: true });
  announce(`A little wish for ${wish.name}. Ready to share!`);
  celebrate();
  if (matchMedia('(max-width: 520px)').matches) {
    document.querySelector('#greeting-title').scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
  }
});

input.addEventListener('input', () => {
  if (input.getAttribute('aria-invalid') === 'true') setMessage('A name. A little magic. A link to send.');
});

reset.addEventListener('click', () => {
  const url = wishURL(location.href, '');
  if (url !== location.href) history.pushState(null, '', url);
  render('', { animate: true });
  announce('A fresh page. Who shall we wish next?');
  input.focus();
});

copy.addEventListener('click', async () => {
  let url = wishURL(location.href, currentName);
  if (isPrivateCreator && !currentName) {
    setMessage('Add a name to make a postcard for someone.', true);
    announce('Add a name to make a postcard for someone.');
    input.focus();
    return;
  }
  copy.disabled = true;
  if (isPrivateCreator) {
    try {
      const response = await fetch('/api/wishes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: currentName }) });
      if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in to your studio again, then copy your wish.' : 'Your wish link couldn’t be made. Please try again.');
      url = (await response.json()).url;
    } catch (error) {
      announce(error.message);
      copy.disabled = false;
      return;
    }
  }
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(url);
    copyLabel.textContent = 'Link copied ✓';
    announce('Wish link copied. Send a little joy!');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyLabel.textContent = 'Copy wish link'; }, 4200);
  } catch {
    // A usable, keyboard-accessible alternative for restricted clipboard contexts.
    shareInput.value = url;
    copyDialog.showModal();
    shareInput.focus();
    shareInput.select();
  } finally {
    copy.disabled = false;
  }
});

document.querySelector('#celebrate').addEventListener('click', () => {
  celebrate();
  announce(reducedMotion.matches ? 'A little extra joy for your 2027. ✧' : 'A little extra sparkle for your 2027. ✧');
});

reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) {
    clearTimeout(celebrationTimer);
    confetti.replaceChildren();
  }
});

window.addEventListener('popstate', restore);
window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
restore();
