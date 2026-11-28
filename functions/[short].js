import { invites, shortCode } from '../src/invite.mjs';

export async function onRequestGet({request,env,params,next}) {
  const short = params.short;
  if (!shortCode.test(short)) return next();
  const invite = await invites(env).lookup(short);
  const target = invite?.game === 'gnomes' ? '/games/game-of-gnomes/' : '/room/?invite=' + short;
  return new Response(null,{status:302,headers:{
    Location:new URL(target,request.url).href,
    'Cache-Control':'no-store'
  }});
}
