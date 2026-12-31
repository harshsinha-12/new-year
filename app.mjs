import { readCard, validateCard, cardURL, greetingTitle } from './wish.mjs';

const form = document.querySelector('#wish-form');
const to = document.querySelector('#to');
const from = document.querySelector('#from');
const recipient = document.querySelector('#recipient');
const sender = document.querySelector('#sender');
const content = document.querySelector('#greeting-content');
const message = document.querySelector('#form-message');
const reset = document.querySelector('#reset-wish');
const copy = document.querySelector('#copy-link');
const make = document.querySelector('#make-wish');
const copyLabel = document.querySelector('#copy-label');
const toast = document.querySelector('#toast');
const confetti = document.querySelector('#confetti');
const copyDialog = document.querySelector('#copy-dialog');
const shareInput = document.querySelector('#share-url');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const isPrivateCreator = document.body.dataset.siteMode === 'creator';
let shareURL = '';
let revision = 0;
let toastTimer, copyTimer, celebrationTimer;
let lastCelebration = 0;

function setMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
  to.setAttribute('aria-invalid', String(error && (!to.value.trim() || text.startsWith('To:'))));
  from.setAttribute('aria-invalid', String(error && (!from.value.trim() || text.startsWith('From:'))));
}
function announce(text) {
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4200);
}
function invalidate() {
  revision++;
  shareURL = '';
  copy.disabled = true;
  make.disabled = false;
  clearTimeout(copyTimer);
  copyLabel.textContent = 'Copy wish link';
  shareInput.value = '';
  if (copyDialog.open) copyDialog.close();
  toast.classList.remove('visible');
}
function render(wish, animate = false) {
  recipient.textContent = wish.to ? `${wish.to}${/[.!?…。！？]$/u.test(wish.to) ? '' : '.'}` : 'dear you.';
  const length = Array.from(wish.to).length;
  recipient.classList.toggle('long-name', length > 14);
  recipient.classList.toggle('very-long-name', length > 35);
  sender.textContent = wish.from ? `From ${wish.from}` : '';
  sender.hidden = !wish.from;
  reset.hidden = !to.value && !from.value && !location.search;
  document.title = greetingTitle(wish);
  if (animate && !reducedMotion.matches) {
    content.getAnimations().forEach(animation => animation.cancel());
    content.classList.remove('greeting-changing');
    void content.offsetWidth;
    content.classList.add('greeting-changing');
  }
}
function restore() {
  invalidate();
  const wish = readCard(location.search);
  to.value = wish.to;
  from.value = wish.from;
  render(wish);
  const valid = validateCard(wish);
  if (!isPrivateCreator && !valid.error && !wish.error) {
    shareURL = cardURL(location.href, valid);
    copy.disabled = false;
  }
  setMessage(wish.error || (shareURL ? 'Your wish is ready to copy. Or make one of your own.' : 'Two names. A little magic. A link to send.'), Boolean(wish.error));
}
function celebrate() {
  if (reducedMotion.matches || performance.now() - lastCelebration < 900) return;
  lastCelebration = performance.now();
  clearTimeout(celebrationTimer);
  confetti.replaceChildren();
  const colors = ['#e8c78e', '#b7654c', '#d1d9bd', '#e9e0bf', '#7f9a88'];
  for (let i = 0; i < 38; i++) {
    const piece = document.createElement('i');
    piece.style.cssText = `--x:${Math.random() * 100}%;--size:${4 + Math.random() * 4}px;--color:${colors[i % colors.length]};--duration:${2.8 + Math.random() * 1.4}s;--delay:${Math.random() * .45}s;--drift:${(Math.random() - .5) * 180}px;--rotation:${(Math.random() - .5) * 900}deg`;
    confetti.append(piece);
  }
  celebrationTimer = setTimeout(() => confetti.replaceChildren(), 4800);
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  invalidate();
  const wish = validateCard({ to: to.value, from: from.value });
  if (wish.error) {
    setMessage(wish.error, true);
    announce(wish.error);
    (wish.error.startsWith('To:') ? to : from).focus();
    return;
  }
  const version = revision;
  make.disabled = true;
  setMessage(isPrivateCreator ? 'Making your personal wish…' : 'Making your wish…');
  let url = cardURL(location.href, wish);
  try {
    if (isPrivateCreator) {
      const response = await fetch('/api/wishes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: wish.to, from: wish.from }) });
      if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in to your studio again to make your wish.' : 'Your wish link couldn’t be made. Please try again.');
      url = (await response.json()).url;
    }
    if (version !== revision) return;
    to.value = wish.to;
    from.value = wish.from;
    const previewURL = cardURL(location.href, wish);
    if (previewURL !== location.href) history.pushState(null, '', previewURL);
    shareURL = url;
    copy.disabled = false;
    render(wish, true);
    setMessage('Your wish is ready. Copy the link beside these names.');
    announce(`A little wish for ${wish.to}, from ${wish.from}. Ready to share!`);
    celebrate();
  } catch (error) {
    if (version !== revision) return;
    setMessage(error.message, true);
    announce(error.message);
  } finally {
    if (version === revision) make.disabled = false;
  }
});
for (const input of [to, from]) input.addEventListener('input', () => {
  invalidate();
  render({ to: to.value.trim(), from: from.value.trim() });
  setMessage('Names updated. Make a wish to refresh your link.');
});
reset.addEventListener('click', () => {
  history.pushState(null, '', cardURL(location.href, { to: '', from: '' }));
  restore();
  announce('A fresh page. Who shall we wish next?');
  to.focus();
});
copy.addEventListener('click', async () => {
  if (!shareURL) return;
  const url = shareURL;
  const version = revision;
  copy.disabled = true;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(url);
    if (version !== revision) return;
    copyLabel.textContent = 'Link copied ✓';
    announce('Wish link copied. Send a little joy!');
    copyTimer = setTimeout(() => { copyLabel.textContent = 'Copy wish link'; }, 4200);
  } catch {
    if (version !== revision) return;
    shareInput.value = url;
    copyDialog.showModal();
    shareInput.focus();
    shareInput.select();
  } finally {
    if (version === revision) copy.disabled = false;
  }
});
document.querySelector('#celebrate').addEventListener('click', () => {
  celebrate();
  announce('A little extra joy for your 2027. ✧');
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
