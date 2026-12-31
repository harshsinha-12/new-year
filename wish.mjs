export const MAX_NAME_LENGTH = 80;

// The entire query is the name. A literal + is a plus, never an encoded space.
export function cleanName(value) {
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

export function validateName(value) {
  const name = cleanName(value);
  if (!name) return { name: '', error: 'Add a name and we’ll make a little magic.' };
  if (Array.from(name).length > MAX_NAME_LENGTH) {
    return { name: '', error: 'A little shorter, please. Try a name of 80 characters or fewer.' };
  }
  // Text from damaged links or programmatic input can contain lone surrogates.
  try { encodeURIComponent(name); } catch {
    return { name: '', error: 'This name contains an unreadable character. Please type it again.' };
  }
  return { name, error: '' };
}

export function readWish(search) {
  if (!search || search === '?') return { name: '', error: '' };
  let decoded;
  try { decoded = decodeURIComponent(search.replace(/^\?/, '')); } catch {
    return { name: '', error: 'This wish link got a little tangled. Type a name to make a fresh one.' };
  }
  if (!cleanName(decoded)) return { name: '', error: '' };
  return validateName(decoded);
}

export function wishURL(base, name) {
  const url = new URL(base);
  url.search = name ? `?${encodeURIComponent(name)}` : '';
  url.hash = '';
  return url.href;
}

export function validateCard(value) {
  const to = typeof value?.to === 'string' ? validateName(value.to) : { error: 'Add a recipient in To.' };
  const from = typeof value?.from === 'string' ? validateName(value.from) : { error: 'Add your name in From.' };
  return { to: to.name || '', from: from.name || '', error: to.error ? `To: ${to.error}` : from.error ? `From: ${from.error}` : '' };
}

// Structured two-name links coexist with the original bare ?Name format.
export function readCard(search) {
  if (!/^\?(?:to|from)=/.test(search)) {
    const wish = readWish(search);
    return { to: wish.name, from: '', error: wish.error };
  }
  try { decodeURIComponent(search); } catch { return { to: '', from: '', error: 'This wish link got a little tangled.' }; }
  const params = new URLSearchParams(search);
  if ([...params.keys()].some(key => !['to', 'from'].includes(key)) || params.getAll('to').length !== 1 || params.getAll('from').length !== 1) {
    return { to: '', from: '', error: 'This wish link needs one To and one From.' };
  }
  return validateCard({ to: params.get('to'), from: params.get('from') });
}

export function cardURL(base, { to, from }) {
  const url = new URL(base);
  url.search = to || from ? `?to=${encodeURIComponent(to)}&from=${encodeURIComponent(from)}` : '';
  url.hash = '';
  return url.href;
}

export function greetingTitle({ to, from }) {
  return to ? `Happy New Year, ${to}!${from ? ` From ${from}.` : ''} ✦ 2027` : 'A little wish for 2027 ✦';
}
