import { CODE_LETTERS, GameError } from './room-game.mjs';
import { inviteOwner, invites, shortCode } from './invite.mjs';

const noCache = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const roomPattern = /^(?:[A-HJ-NP-Z2-9]{5}|[A-HJ-NP-Z2-9]{16})$/;
const bytesLimit = 16000;

function json(payload,status=200) {
  return Response.json(payload,{status,headers:noCache});
}

async function readRequest(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') || !request.body) {
    throw new GameError('Send a JSON game request.',400);
  }
  if (Number(request.headers.get('content-length')) > bytesLimit) throw new GameError('Game request is too large.',413);
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > bytesLimit) {
      await reader.cancel();
      throw new GameError('Game request is too large.',413);
    }
    text += decoder.decode(value,{stream:true});
  }
  try {
    const body = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new GameError('Invalid game request.',400);
  }
}

function makeCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), n => CODE_LETTERS[n & 31]).join('');
}

export async function routeRooms(request, env) {
  const url = new URL(request.url);
  const operation = url.pathname.split('/').at(-1);
  if (!['invite','create','join','action','state','close','watch'].includes(operation) || url.pathname !== '/api/' + operation) {
    return json({error:'Unknown game endpoint.'},404);
  }
  const readOnly = operation === 'state' || operation === 'watch';
  if (request.method !== (readOnly ? 'GET' : 'POST')) {
    return json({error:'Method not available.'},405);
  }
  try {
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin && requestOrigin !== url.origin) throw new GameError('Open the game on PlayAGame.ai to continue.',403);
    const data = readOnly ? {} : await readRequest(request);
    if (operation === 'invite' || (operation === 'create' && data.session !== undefined)) {
      const owner = await inviteOwner(data);
      if (!owner || (operation === 'create' && data.game === 'gnomes')) {
        throw new GameError('This game needs a valid browser session.',400);
      }
      const directory = invites(env);
      const invite = await directory.reserve(data.game,owner);
      if (!invite) throw new GameError('All invite numbers are in use. Try again soon.',503);
      if (operation === 'invite') return json({...invite,joinUrl:url.origin + '/' + invite.short});
      if (data.short !== undefined && data.short !== invite.short) {
        throw new GameError('That invite expired. Share the updated link and try again.',409);
      }
      const result = await env.ROOMS.getByName(invite.room).run({
        operation, code:invite.room, origin:url.origin,
        data:{game:data.game,name:data.name,rounds:data.rounds,remote:data.remote,invite:{short:invite.short,owner}}
      });
      if (result.closedInviteOwner) await directory.release(invite.room,result.closedInviteOwner);
      else if (result.status === 200) await directory.activate(invite.room,owner,result.inviteExpiry);
      return json(result.payload,result.status);
    }
    if (operation === 'create') {
      for (let attempt = 0; attempt < 4; attempt++) {
        const code = makeCode();
        const result = await env.ROOMS.getByName(code).run({operation,code,data,origin:url.origin});
        if (result.status !== 409) return json(result.payload,result.status);
      }
      throw new GameError('Couldn’t assign a room code. Try again.',503);
    }
    const raw = readOnly ? url.searchParams.get('room') : data.room;
    let code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (operation === 'join' && shortCode.test(code)) {
      const invite = await invites(env).lookup(code);
      if (!invite || invite.game === 'gnomes') throw new GameError('That room invite has expired or doesn’t exist.',404);
      if (!invite.started) throw new GameError('The game master is setting up the room. Try again in a moment.',409);
      code = invite.room;
    }
    if (!roomPattern.test(code)) throw new GameError('Enter a valid room code.',400);
    const token = request.headers.get('authorization')?.match(/^Bearer ([\da-f-]{72})$/i)?.[1] ?? '';
    if (operation !== 'join' && !token) {
      throw new GameError(operation === 'watch' ? 'Open the TV link shared by the game master.' : 'Join this room to see its game.',401);
    }
    const result = await env.ROOMS.getByName(code).run({operation,code,data,token,origin:url.origin});
    if (operation === 'close' && result.closedInviteOwner) await invites(env).release(code,result.closedInviteOwner);
    return json(result.payload,result.status);
  } catch (error) {
    if (error instanceof GameError) return json({error:error.message},error.status);
    console.error('Room service error',error.name);
    return json({error:'The room service is unavailable. Try again shortly.'},503);
  }
}
