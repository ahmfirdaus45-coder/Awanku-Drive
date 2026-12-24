// Token login "Tautkan perangkat" dari link TDLib (tg://login?token=<base64url>) jadi base64 biasa.
export function loginToken(link) {
  const m = /[?&]token=([A-Za-z0-9_-]+)/.exec(String(link || ''));
  if (!m) throw new Error('Link login tidak valid');
  let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  return b;
}
