import { encode } from './uqr.mjs';

const storageKey = 'playagame-browser-session-v1';
const roomPrefix = 'playagame-room-';
export const roomKey = code => roomPrefix + code;

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), value => value.toString(16).padStart(2,'0')).join('');
}

function browserSession() {
  let key = localStorage.getItem(storageKey);
  if (!key || !/^[\da-f]{64}$/.test(key)) {
    key = randomHex(32);
    localStorage.setItem(storageKey,key);
  }
  return key;
}

const session = browserSession();

export function rotateInvite(game) {
  localStorage.setItem(storageKey + '-' + game,randomHex(16));
}

export async function reserveInvite(game) {
  const rotation = localStorage.getItem(storageKey + '-' + game);
  const proof = rotation ? session + '.' + rotation : session;
  const response = await fetch('/api/invite',{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({game,session:proof}),
    signal:AbortSignal.timeout(10000)
  });
  const invite = await response.json();
  if (!response.ok) throw new Error(invite.error || 'Couldn’t get an invite.');
  return { ...invite, proof };
}

function inviteCanvas(url) {
  const {data,size} = encode(url,{border:4,ecc:'M'});
  const canvas = document.createElement('canvas');
  const pixels = 6;
  canvas.width = canvas.height = size * pixels;
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label','QR code for ' + new URL(url).host + new URL(url).pathname);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = '#000';
  data.forEach((row,y) => row.forEach((cell,x) => {
    if (cell) ctx.fillRect(x*pixels,y*pixels,pixels,pixels);
  }));
  return canvas;
}

export function showInvite(parent,url,title) {
  const address = new URL(url,location.href);
  const link = document.createElement('a');
  link.className = 'invite-link';
  link.href = address.href;
  link.textContent = address.host + address.pathname + address.search;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button secondary';
  button.textContent = 'Share invite';
  const feedback = document.createElement('span');
  feedback.className = 'invite-feedback';
  feedback.setAttribute('role','status');
  button.addEventListener('click',async () => {
    try {
      if (navigator.share) await navigator.share({title,url:address.href});
      else {
        await navigator.clipboard.writeText(address.href);
        feedback.textContent = 'Invite copied.';
      }
    } catch (error) {
      if (error.name !== 'AbortError') feedback.textContent = 'Press and hold the link to copy it.';
    }
  });
  const actions = document.createElement('div');
  actions.className = 'invite-actions';
  actions.append(link,button,feedback);
  parent.replaceChildren(inviteCanvas(address.href),actions);
  parent.classList.add('invite-content');
}

function savedRooms() {
  const keys = Array.from({length:localStorage.length},(_,index) => localStorage.key(index));
  return keys.filter(key => key?.startsWith(roomPrefix)).map(key => ({
    key, code:key.slice(roomPrefix.length), token:localStorage.getItem(key)
  })).filter(({code,token}) => token && /^(?:[A-HJ-NP-Z2-9]{5}|[A-HJ-NP-Z2-9]{16})$/.test(code));
}

async function endHostedRoom({key,code,token}) {
  const response = await fetch('/api/close',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token},
    body:JSON.stringify({room:code}),
    signal:AbortSignal.timeout(10000)
  });
  if (response.status === 403) return false;
  if (!response.ok && ![401,404].includes(response.status)) throw new Error('Room close failed.');
  if (localStorage.getItem(key) === token) localStorage.removeItem(key);
  return response.ok;
}

const endGames = document.querySelector('[data-end-games]');
if (endGames) endGames.addEventListener('click', async () => {
  const feedback = document.querySelector('[data-end-games-status]');
  const rooms = savedRooms();
  if (!rooms.length) {
    feedback.textContent = 'You have no open games in this browser.';
    return;
  }
  if (!window.confirm('End all multiplayer games you host from this browser? Everyone in those rooms will be disconnected.')) return;

  endGames.disabled = true;
  feedback.textContent = 'Ending your games…';
  try {
    const results = await Promise.allSettled(rooms.map(endHostedRoom));
    const ended = results.filter(result => result.status === 'fulfilled' && result.value).length;
    const failed = results.some(result => result.status === 'rejected');
    const summary = ended ? 'Ended ' + ended + (ended === 1 ? ' game.' : ' games.') : '';
    feedback.textContent = failed ? (summary + ' Some games may still be open. Try again.').trim()
      : summary || 'You have no open games in this browser.';
  } finally {
    endGames.disabled = false;
  }
});
