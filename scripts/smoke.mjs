import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const origin = new URL(process.argv[2] ?? 'http://localhost:8788').origin;
const version = (await readFile(new URL('../VERSION', import.meta.url),'utf8')).trim();

async function request(path, {data,token} = {}) {
  return fetch(origin + path,{
    method:data ? 'POST' : 'GET',
    headers:{...(data ? {'Content-Type':'application/json'} : {}), ...(token ? {Authorization:'Bearer '+token} : {})},
    ...(data ? {body:JSON.stringify(data)} : {}),
    signal:AbortSignal.timeout(6500)
  });
}

async function ready() {
  for (let attempt=0;attempt<25;attempt++) {
    try {
      const response = await request('/version.json');
      if (response.ok && (await response.json()).version === version) return;
    } catch { /* Wait for the server or Pages edge to finish starting. */ }
    await delay(1500);
  }
  throw new Error('Expected version ' + version + ' did not become available.');
}

async function api(path,data,token,status=200) {
  const response = await request('/api/'+path,{data,token});
  const result = await response.json();
  assert.equal(response.status,status,JSON.stringify(result.error ?? {operation:path}));
  assert.equal(response.headers.get('cache-control'),'no-store');
  return result;
}

await ready();
const homepage = await (await request('/')).text();
for (const title of ['Lost the Plot','Admit It','Not My President','Game of Gnomes']) {
  assert.ok(homepage.includes(title),title+' is missing from Game Night');
}
for (const [slug,title] of [['lost-the-plot','Lost the Plot'],['admit-it','Admit It'],['not-my-president','Not My President'],['game-of-gnomes','Game of Gnomes'],['room','Join a room']]) {
  const response=await request(slug==='room'?'/room/':'/games/'+slug+'/');
  assert.equal(response.status,200,slug);
  assert.ok((await response.text()).includes(title),slug);
}
const legacy = await request('/assemble-your-team.html');
assert.equal(legacy.status,200,'Legacy game link resolves');
assert.match(new URL(legacy.url).pathname,/^\/games\/game-of-gnomes\/assemble-your-team(?:\.html)?$/);
assert.match(await (await request('/games/game-of-gnomes/ui-shared.js')).text(),/gogGameStateV2/);
console.log('Verified Game Night, four game pages, join screen, and legacy Game of Gnomes links.');

for (const game of ['plot','admit','press']) {
  const {token:first,state:initial} = await api('create',{game,rounds:1,name:'Release Check A'});
  const room=initial.code;
  const {token:second,state:other} = await api('join',{room,name:'Release Check B'});
  const {token:third} = await api('join',{room,name:'Release Check C'});
  assert.equal(initial.canManage,true);
  assert.equal(other.canManage,false);
  assert.equal(new URL(initial.joinUrl).origin,origin);
  const state=token=>api('state?room='+room,undefined,token);
  const action=(token,action,phase,round,data={},status)=>api('action',{room,action,phase,round,...data},token,status);
  await api('state?room='+room,undefined,undefined,401);
  await action(first,'advance','lobby',0);
  await action(first,'transfer','write',1,{player:other.me.id});
  await action(first,'advance','write',1,{},403);
  assert.equal((await state(second)).canManage,true);
  const tokens=[first,second,third];
  const drafts=await Promise.all(tokens.map(state));
  if (game==='plot') assert.equal(new Set(drafts.map(item=>item.me.task)).size,3);
  if (game==='admit') assert.equal(drafts.filter(item=>item.me.task.startsWith('You did it.')).length,1);
  if (game==='press') await action(first,'submit','write',1,{reaction:0,word:1,replacement:'two words'},400);
  await Promise.all(tokens.map((token,index)=>action(token,'submit','write',1,game==='press'?
    {reaction:index,word:1,replacement:'turnip'}:{text:'Release check entry '+index,suspect:initial.me.id})));
  const ballots=await Promise.all(tokens.map(state));
  assert.ok(ballots.every(item=>item.entries.length===3 && item.entries.every(entry=>!('author' in entry))));
  await action(first,'vote','vote',1,{choice:ballots[0].entries.find(entry=>entry.own).id},400);
  await Promise.all(tokens.map((token,index)=>action(token,'vote','vote',1,{choice:ballots[index].entries.find(entry=>!entry.own).id})));
  const result=await state(second);
  assert.equal(result.phase,'result');
  assert.ok(result.entries.every(entry=>entry.author));
  assert.equal(result.players.reduce((sum,player)=>sum+player.points,0),3);
  if (game==='admit') assert.ok(result.result.culprit);
  if (game==='press') assert.ok(result.entries.every(entry=>entry.text.includes('turnip')));
  await action(second,'advance','result',1);
  assert.equal((await state(third)).phase,'final');
  console.log('Verified '+game+' room through final standings, including a game-master handoff.');
}
console.log('Verified release '+version+' at '+origin);
