import decks from './party-scenarios.json' with { type: 'json' };

const TITLES = { plot: 'Lost the Plot', admit: 'Admit It', press: 'Not My President' };
const OBJECTIVES = [
  'Introduce an absurd misunderstanding.', 'Make an ordinary object suspicious.',
  'Introduce an incompetent villain.', 'Add a ridiculous family secret.',
  'Make someone dramatically overreact.', 'Introduce an unexpected visitor.',
  'Turn a small inconvenience into a huge problem.', 'Reveal a completely unexpected motive.',
  'Make the narrator unreliable.', 'Introduce a bizarre rule everyone follows.',
  'Add an unexpected plot twist.', 'Introduce an utterly impractical gadget.'
];
const STORIES = [
  ['The Sunday Dinner Incident', 'Grandma invited the family over for Sunday dinner. Everything was going according to plan until someone knocked on the door.'],
  ['The Last Act', 'The neighborhood held its annual talent show. Nobody expected the final contestant to arrive with a mysterious suitcase.'],
  ['Breakfast at the Quiet Hotel', 'A family checked into a quiet hotel for the weekend. At breakfast, the manager made a very unusual announcement.']
];
const TRAITS = [[0,0], [0,1], [1,0], [0,2], [2,0], [1,2], [2,1], [2,2], [3,1], [1,3], [3,2], [2,3]];
const words = /\p{L}+(?:[’'-]\p{L}+)*/gu;
const wordOnly = /^(?:\p{L}[\p{L}\p{M}]*)(?:[’'-]\p{L}[\p{L}\p{M}]*)*$/u;
const normalized = value => value.normalize('NFC').toLowerCase().replaceAll('’', "'");
const publicId = () => crypto.randomUUID().replaceAll('-', '').slice(0,16);
export const ROOM_LIFETIME = 6 * 60 * 60 * 1000;
export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class GameError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function newRoom(code, {game, rounds, name}, now) {
  if (!Object.hasOwn(TITLES, game) || ![1,3,6].includes(rounds)) {
    throw new GameError('Choose a game and a valid number of rounds.', 400);
  }
  const [storyTitle, originalStory] = game === 'plot' ? shuffle(STORIES)[0] : [null, null];
  const room = {
    code, game, rounds, storyTitle, originalStory, story: originalStory, history: [],
    players: {}, master: null, phase: 'lobby', number: 0, deadline: null,
    deck: game === 'plot' ? [] : shuffle(decks[game]).slice(0,rounds),
    scene: null, culprit: null, dossiers: [], entries: {}, order: [], votes: {}, result: null,
    expiresAt: now + ROOM_LIFETIME
  };
  return { room, token: joinRoom(room,name) };
}

export function joinRoom(room, value) {
  if (room.phase !== 'lobby') throw new GameError('That game has already started.');
  if (Object.keys(room.players).length >= 12) throw new GameError('This room is full.');
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || Array.from(name).length > 24) throw new GameError('Enter a name between 1 and 24 characters.',400);
  if (Object.values(room.players).some(player => normalized(player.name) === normalized(name))) {
    throw new GameError('That name is already taken in this room.');
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  room.players[token] = { name, id: publicId(), points: 0, deductions: 0 };
  room.master ??= token;
  return token;
}

function startRound(room, now) {
  room.number++;
  room.entries = {};
  room.votes = {};
  room.order = [];
  room.result = null;
  if (room.game === 'plot') {
    const tasks = shuffle(OBJECTIVES);
    Object.values(room.players).forEach((player,i) => { player.task = tasks[i]; });
  } else {
    room.scene = room.deck[room.number - 1];
    if (room.game === 'admit') {
      const rank = shuffle(Object.keys(room.players));
      room.culprit = rank[0];
      room.dossiers = Object.entries(room.players).map(([token,player]) => ({
        name: player.name,
        values: room.scene.fields.map((field,i) => field[TRAITS[rank.indexOf(token)][i]+1])
      }));
    }
  }
  room.phase = 'write';
  room.deadline = now + 90_000;
}

function reveal(room) {
  const counts = Object.fromEntries(room.order.map(id => [id,0]));
  for (const id of Object.values(room.votes)) counts[id]++;
  const best = Math.max(0, ...Object.values(counts));
  const winner = best ? shuffle(room.order.filter(id => counts[id] === best))[0] : null;
  if (winner) {
    const entry = room.entries[winner];
    const author = room.players[entry.author];
    author.points += 3;
    if (room.game === 'plot') {
      room.story = entry.text;
      room.history.push({ round: room.number, winner: author.name, story: room.story });
    }
  }
  const culprit = room.game === 'admit' ? room.players[room.culprit] : null;
  if (culprit) {
    for (const entry of Object.values(room.entries)) {
      if (entry.author !== room.culprit && entry.suspect === culprit.id) room.players[entry.author].deductions++;
    }
  }
  room.result = { winner, culprit: culprit?.name ?? null, counts };
  room.phase = 'result';
  room.deadline = null;
}

function openVote(room, now) {
  room.order = shuffle(Object.keys(room.entries));
  if (room.order.length < 2) {
    reveal(room);
  } else {
    room.phase = 'vote';
    room.deadline = now + 45_000;
  }
}

export function tick(room, now) {
  if (room.deadline === null || now < room.deadline) return false;
  if (room.phase === 'write') openVote(room, now);
  if (room.phase === 'vote' && now >= room.deadline) reveal(room);
  return true;
}

function advance(room, now) {
  switch (room.phase) {
    case 'lobby':
      if (Object.keys(room.players).length < 3) throw new GameError('At least three players must join.');
      startRound(room, now);
      break;
    case 'write':
      if (Object.keys(room.entries).length < 2) throw new GameError('At least two submissions are needed to open voting early.');
      openVote(room,now);
      break;
    case 'vote':
      reveal(room);
      break;
    case 'result':
      if (room.number === room.rounds) room.phase = 'final';
      else startRound(room,now);
      break;
    default:
      throw new GameError('This game has ended.');
  }
}

function editReaction(room, {reaction, word, replacement}) {
  if (!Number.isInteger(reaction) || reaction < 0 || reaction >= 4 || !Number.isInteger(word) || typeof replacement !== 'string') {
    throw new GameError('Pick a reaction and one word to replace.',400);
  }
  const original = room.scene.reactions[reaction];
  const match = Array.from(original.matchAll(words))[word];
  const substitute = replacement.trim();
  if (!match || substitute.length > 35 || !wordOnly.test(substitute) || normalized(substitute) === normalized(match[0])) {
    throw new GameError('Enter one word that differs from the original.',400);
  }
  return {
    text: original.slice(0,match.index) + substitute + original.slice(match.index + match[0].length),
    change: [match.index, substitute.length]
  };
}

function submit(room, token, data, now) {
  if (room.phase !== 'write' || Object.values(room.entries).some(entry => entry.author === token)) {
    throw new GameError('Submissions are closed or your entry is already locked.');
  }
  let entry;
  if (room.game === 'press') {
    entry = editReaction(room,data);
  } else {
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    if (!text || text.length > (room.game === 'plot' ? 1500 : 220)) throw new GameError('Write a response within the character limit.',400);
    entry = { text };
    if (room.game === 'admit') {
      const suspect = Object.values(room.players).find(player => player.id === data.suspect);
      if (!suspect) throw new GameError('Choose a suspect or admit it.',400);
      entry.suspect = suspect.id;
      entry.label = suspect === room.players[token] ? 'Confession · I did it' : 'Accusation · ' + suspect.name + ' did it';
    }
  }
  room.entries[publicId()] = { author: token, ...entry };
  if (Object.keys(room.entries).length === Object.keys(room.players).length) openVote(room,now);
}

function vote(room,token,choice) {
  if (room.phase !== 'vote' || Object.hasOwn(room.votes,token)) throw new GameError('Voting is closed or your vote is already locked.');
  if (typeof choice !== 'string' || !Object.hasOwn(room.entries,choice) || room.entries[choice].author === token) {
    throw new GameError('Vote for another player’s entry.',400);
  }
  room.votes[token] = choice;
  if (Object.keys(room.votes).length === Object.keys(room.players).length) reveal(room);
}

export function roomAction(room, token, data, now) {
  const action = data.action;
  if (['advance','transfer'].includes(action) && token !== room.master) {
    throw new GameError('Only the current game master can do that.',403);
  }
  if (action === 'transfer') {
    const player = Object.keys(room.players).find(key => room.players[key].id === data.player);
    if (!player || player === room.master) throw new GameError('Choose another player in this room.',400);
    room.master = player;
    return;
  }
  if (data.phase !== room.phase || data.round !== room.number) throw new GameError('The round has moved on. The screen will refresh.');
  switch (action) {
    case 'advance': advance(room,now); break;
    case 'submit': submit(room,token,data,now); break;
    case 'vote': vote(room,token,data.choice); break;
    default: throw new GameError('That action isn’t available.',403);
  }
}

export function roomState(room, token, origin, now) {
  const revealed = ['result','final'].includes(room.phase);
  const player = room.players[token];
  const me = {
    name: player.name, id: player.id,
    submitted: Object.values(room.entries).some(entry => entry.author === token),
    voted: Object.hasOwn(room.votes,token)
  };
  if (room.phase === 'write' && room.game === 'plot') me.task = player.task;
  if (room.phase === 'write' && room.game === 'admit') {
    me.task = token === room.culprit ? 'You did it. Confess or accuse someone else.' : 'You didn’t do it. Follow the clues, or make a funny false confession.';
  }
  let scene = null;
  if (room.scene) {
    const {title, place, report, president, country, reactions, fields, clues, prompt, reveal: ending} = room.scene;
    scene = room.game === 'press' ? {title,place,report,president,country,reactions} :
      {title,place,report,clues,prompt,fields:fields.map(field=>field[0]),dossiers:room.dossiers,reveal:revealed ? ending : undefined};
  }
  const entries = room.order.map((id,i) => {
    const entry = room.entries[id];
    const visible = {id, letter:String.fromCharCode(65+i), text:entry.text, label:entry.label ?? null, change:entry.change ?? null, own:entry.author === token};
    if (revealed) {
      visible.author = room.players[entry.author].name;
      visible.votes = room.result.counts[id];
    }
    return visible;
  });
  return {
    code:room.code, game:room.game, title:TITLES[room.game], masterId:room.players[room.master].id,
    canManage:token === room.master, phase:room.phase, round:room.number, rounds:room.rounds,
    timeLeft:room.deadline === null ? null : Math.max(0,Math.ceil((room.deadline-now)/1000)),
    ready:Object.keys(room.entries).length, voted:Object.keys(room.votes).length,
    me, scene, entries, result:room.result, story:room.story,
    players:Object.values(room.players).map(({id,name,points,deductions})=>({id,name,points,deductions})),
    joinUrl:origin + '/room/?room=' + room.code,
    storyTitle:room.phase === 'final' ? room.storyTitle : null,
    history:room.phase === 'final' ? room.history : [],
    originalStory:room.phase === 'final' ? room.originalStory : null
  };
}
