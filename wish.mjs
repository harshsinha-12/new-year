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
