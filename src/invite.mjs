export const shortCode = /^[1-9]\d{2}$/;
const games = new Set(['plot','admit','press','pitch','gnomes']);
const namespace = 'active-invites';

export async function inviteOwner({ game, session }) {
  if (!games.has(game) || typeof session !== 'string' || !/^[\da-f]{64}(?:\.[\da-f]{32})?$/.test(session)) return null;
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(game + ':' + session));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function invites(env) {
  return env.INVITES.getByName(namespace);
}
