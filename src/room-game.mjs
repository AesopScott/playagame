import admitCases from './admit-cases.json' with { type: 'json' };
import pressCases from './press-cases.json' with { type: 'json' };
import pressSolutions from './press-solutions.json' with { type: 'json' };
import pitchProducts from './pitch-products.json' with { type: 'json' };
import { plotDrafts } from './plot-drafts.mjs';
import { plotStories } from './plot-stories.mjs';
import { compactWriteIn, normalized, validReplacement } from '../site/assets/write-in.mjs';

const TITLES = { plot: 'Lost the Plot', admit: 'Admit It', press: 'Not My President', pitch: 'I’d Buy That!' };
const PLOT_UNDO_WINDOW = 45_000;
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;
const SUDDEN_DEATH_OPENING = 'At midnight, the lost-and-found bin rang like a telephone. The janitor answered it. A voice said, “We’d like our moon back.”';
const TRAITS = [[0,0], [0,1], [1,0], [0,2], [2,0], [1,2], [2,1], [2,2], [3,1], [1,3], [3,2], [2,3]];
const words = /\p{L}+(?:[’'-]\p{L}+)*/gu;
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

export function newRoom(code, {game, rounds, name, remote = false}, now) {
  const supportedRounds = game === 'plot' ? [1,3,5,6] : [1,3,6];
  if (!Object.hasOwn(TITLES, game) || !supportedRounds.includes(rounds)) {
    throw new GameError('Choose a game and a valid number of rounds.', 400);
  }
  if (typeof remote !== 'boolean') throw new GameError('Choose a valid play mode.',400);
  const plotStory = game === 'plot' ? shuffle(plotStories)[0] : null;
  const storyTitle = plotStory?.title ?? null;
  const originalStory = plotStory?.chapters[0].text ?? null;
  const deck = game === 'admit' ? admitCases
    : game === 'press' ? shuffle(pressCases)
      : game === 'pitch' ? shuffle(pitchProducts) : [];
  const room = {
    code, game, rounds:1, remote, storyTitle, originalStory, story: originalStory, history: [],
    players: {}, master: null, phase: 'lobby', number: 0, deadline: null,
    admitGroupVote: game === 'admit',
    pressCabinet: game === 'press',
    deck,
    scene: null, culprit: null, dossiers: [], entries: {}, order: [], votes: {}, result: null,
    expiresAt: now + ROOM_LIFETIME
  };
  return { room, token: joinRoom(room,name) };
}

export function joinRoom(room, value) {
  if (room.phase !== 'lobby') throw new GameError('That game has already started.');
  if (Object.keys(room.players).length >= MAX_PLAYERS) throw new GameError('This room is full.');
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || Array.from(name).length > 24) throw new GameError('Enter a name between 1 and 24 characters.',400);
  if (Object.values(room.players).some(player => normalized(player.name) === normalized(name))) {
    throw new GameError('That name is already taken in this room.');
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  room.players[token] = { name, id: publicId(), points: 0, deductions: 0 };
  if (partyRounds(room) || room.game === 'plot') room.rounds = Object.keys(room.players).length;
  room.master ??= token;
  return token;
}

function startRound(room, now, restart = false) {
  room.number++;
  delete room.removalNotice;
  room.entries = {};
  room.votes = {};
  room.order = [];
  room.result = null;
  if (room.game === 'pitch') {
    room.scene = room.deck[room.number - 1];
    room.pitch = {ready:{},hands:dealPitchHands(room.scene,Object.keys(room.players))};
    room.phase = room.remote ? 'pitch-write' : 'pitch-brief';
    room.deadline = null;
    return;
  }
  if (room.pressCabinet) {
    room.scene = room.deck[room.number - 1];
    room.press = {ready:{}};
    room.phase = 'press-story';
    room.deadline = null;
    return;
  }
  if (room.admitGroupVote) {
    room.scene = room.deck[room.number - 1];
    room.admit = {clue:0, ballots:room.scene.traits.map(() => ({})), predictions:{}, ready:{}};
  } else if (room.game === 'plot') {
    delete room.plotUndoUntil;
    if (!restart && room.plotReader) {
      const players = Object.keys(room.players);
      room.plotReader = players[(players.indexOf(room.plotReader) + 1) % players.length];
    }
    room.plotReadAloud = true;
    room.roundReady = {};
    const chapter = room.plotChapters?.[room.number - 1];
    if (room.plotChapters) {
      room.story = chapter
        ? room.plotChapters.slice(0,room.number).map(({text})=>text).join('\n\n')
        : SUDDEN_DEATH_OPENING;
    }
    const drafts = room.plotChapters ? plotDrafts : (room.plotDeck ??= shuffle(plotDrafts));
    const shift = ((chapter?.number ?? room.number) - 1) * 5;
    Object.values(room.players).forEach((player,i) => {
      const {objective,...draft} = drafts[(i + shift) % drafts.length];
      player.task = objective;
      player.plotDraft = draft;
      delete player.plotAnswers;
    });
  } else {
    room.scene = room.deck[room.number - 1];
    if (room.game === 'admit' && !room.admitGroupVote) {
      const rank = shuffle(Object.keys(room.players));
      room.culprit = rank[0];
      room.dossiers = Object.entries(room.players).map(([token,player]) => ({
        name: player.name,
        values: room.scene.fields.map((field,i) => field[TRAITS[rank.indexOf(token)][i]+1])
      }));
    }
  }
  room.phase = room.admitGroupVote ? 'admit-story' : 'write';
  room.deadline = room.plotReadAloud || room.admitGroupVote ? null : now + 90_000;
}

function tallyAdmit(room) {
  const players = Object.values(room.players);
  const {ballots,predictions} = room.admit;
  const tallies = Object.fromEntries(players.map(({id}) => [id,room.scene.traits.map(() => 0)]));
  ballots.forEach((ballot,index) => {
    for (const id of Object.values(ballot)) tallies[id][index]++;
  });
  const totals = players.map(({id}) => ({id,total:tallies[id].reduce((sum,count) => sum + count,0)}));
  const highScore = Math.max(...totals.map(({total}) => total));
  const leaders = totals.filter(({total}) => total === highScore);
  const culpritId = shuffle(leaders)[0].id;
  const questionLeaders = room.scene.traits.map((_,index) => {
    const mostVotes = Math.max(...players.map(({id}) => tallies[id][index]));
    return players.filter(({id}) => tallies[id][index] === mostVotes).map(({id}) => id);
  });
  const correct = [];
  const scores = {};
  for (const [token,prediction] of Object.entries(predictions)) {
    const player = room.players[token];
    const questionPoints = ballots.filter((ballot,index) => questionLeaders[index].includes(ballot[token])).length;
    const culpritPoints = prediction === culpritId ? 3 : 0;
    if (culpritPoints) correct.push(player.id);
    scores[player.id] = {questionPoints,culpritPoints};
  }
  room.result = {culpritId,tallies,questionLeaders,correct,scores,tied:leaders.length > 1};
  room.admit.clue = 0;
  room.phase = 'admit-reveal';
}

function roundReader(room) {
  if (room.game === 'plot' && room.plotReader) return room.plotReader;
  const players = room.readerPlan ?? Object.keys(room.players);
  return players[(room.number - 1) % players.length];
}

const member = (room, token) => room.players[token] ?? room.departed?.[token];
const partyRounds = room => room.admitGroupVote || room.pressCabinet || room.game === 'pitch';

function finishScoredGame(room, gameState) {
  const players = Object.values(room.players);
  const highScore = Math.max(...players.map(player => player.points));
  const leaders = players.filter(player => player.points === highScore);
  gameState.champion = shuffle(leaders)[0].id;
  gameState.finalTie = leaders.length > 1;
  room.phase = 'final';
}

function addAdmitAccusations(totals, tallies) {
  for (const [id,clues] of Object.entries(tallies)) {
    totals[id] = (totals[id] ?? 0) + clues.reduce((sum,count) => sum + count,0);
  }
}

function nextScoredRound(room, gameState, now) {
  if (room.admitGroupVote && room.result?.tallies) {
    const accusations = room.admitAccusations ??= {rounds:0,totals:{}};
    addAdmitAccusations(accusations.totals,room.result.tallies);
    accusations.rounds++;
  }
  if (room.number < room.rounds) startRound(room,now);
  else finishScoredGame(room,gameState);
}

function recordSolutionVote(room, token, choice, entryLabel) {
  if (Object.hasOwn(room.votes,token)) throw new GameError('Your vote is already locked.');
  if (typeof choice !== 'string' || !Object.hasOwn(room.entries,choice) || room.entries[choice].author === token) {
    throw new GameError('Vote for another player’s ' + entryLabel + '.',400);
  }
  room.votes[token] = choice;
  return Object.keys(room.votes).length;
}

function revealSolutionVotes(room) {
  const counts = Object.fromEntries(room.order.map(id => [id,0]));
  for (const id of Object.values(room.votes)) counts[id]++;
  for (const id of room.order) room.players[room.entries[id].author].points += counts[id];
  room.result = {counts};
  room.phase = 'result';
}

function actPitch(room, token, {action,choice}, now) {
  if (!room.pitch) throw new GameError('That action isn’t available.',403);
  const count = Object.keys(room.players).length;
  if ((action === 'pitch-open' && room.phase === 'pitch-brief') ||
      (action === 'pitch-ballot' && room.phase === 'pitch-read')) {
    if (token !== roundReader(room)) throw new GameError('Only the player in the hotseat can open this stage.',403);
    room.phase = action === 'pitch-open' ? 'pitch-write' : 'pitch-vote';
  } else if (action === 'pitch-vote' && room.phase === 'pitch-vote') {
    if (recordSolutionVote(room,token,choice,'pitch') === count) {
      revealSolutionVotes(room);
      for (const entry of Object.values(room.entries)) room.players[entry.author].points += entry.customEntries ?? 0;
    }
  } else if (action === 'pitch-ready' && room.phase === 'result') {
    room.pitch.ready[token] = true;
    if (Object.keys(room.pitch.ready).length === count) nextScoredRound(room,room.pitch,now);
  } else {
    throw new GameError('That action isn’t available at this stage.');
  }
}

function actPress(room, token, {action,choice,voteTogether}, now) {
  if (!room.pressCabinet || !room.press) throw new GameError('That action isn’t available.',403);
  const reader = roundReader(room);
  const count = Object.keys(room.players).length;
  if (action === 'press-open' && room.phase === 'press-story') {
    if (token !== reader) throw new GameError('Only the reader can open the crisis.',403);
    const additions = pressSolutions[room.scene.title];
    if (additions) {
      const deck = shuffle([...room.scene.reactions,...additions.map(markedReaction)]);
      room.press.solutionHands = Object.fromEntries(Object.keys(room.players).map((player,index) =>
        [player,deck.slice(index * 4,index * 4 + 4)]));
    }
    room.phase = 'press-write';
  } else if (action === 'press-cabinet' && room.phase === 'press-read') {
    if (token !== reader) throw new GameError('Only the reader can open the cabinet vote.',403);
    // A round leader on an older page still needs the separate reader ballot.
    room.press.voteTogether = voteTogether === true;
    room.phase = 'press-vote';
  } else if (action === 'press-vote' && ['press-vote','press-reader-vote'].includes(room.phase)) {
    if (!room.press.voteTogether && (token === reader) !== (room.phase === 'press-reader-vote')) {
      throw new GameError('The cabinet votes first, then the reader votes.',403);
    }
    const votes = recordSolutionVote(room,token,choice,'solution');
    if (votes === count) {
      revealSolutionVotes(room);
    } else if (!room.press.voteTogether && votes === count - 1) {
      room.phase = 'press-reader-vote';
    }
  } else if (action === 'press-ready' && room.phase === 'result') {
    room.press.ready[token] = true;
    if (Object.keys(room.press.ready).length < count) return;
    nextScoredRound(room,room.press,now);
  } else {
    throw new GameError('That action isn’t available at this stage.');
  }
}

function actAdmit(room, token, {action, clue, choice}, now) {
  if (!room.admitGroupVote || !room.admit) throw new GameError('That action isn’t available.',403);
  const session = room.admit;
  if (clue !== session.clue) throw new GameError('That clue has moved on.');
  const players = Object.values(room.players);
  const complete = picks => Object.keys(picks).length === players.length;
  const lastClue = session.clue === room.scene.traits.length - 1;
  const canPick = players.some(player => player.id === choice);

  if (action === 'admit-open' && ['admit-story','admit-clue-ready'].includes(room.phase)) {
    if (token !== roundReader(room)) throw new GameError('Only this round’s reader can open the next clue.',403);
    if (room.phase === 'admit-clue-ready') session.clue++;
    room.phase = complete(session.ballots[session.clue]) ? 'admit-clue-ready' : 'admit-vote';
  } else if (action === 'admit-back-to-story' && clue === 0 && ['admit-vote','admit-clue-ready'].includes(room.phase)) {
    if (token !== roundReader(room)) throw new GameError('Only this round’s reader can return to the story.',403);
    room.phase = 'admit-story';
    room.revision = (room.revision ?? 0) + 1;
  } else if (action === 'admit-pick' && room.phase === 'admit-vote') {
    const ballot = session.ballots[session.clue];
    if (!canPick) throw new GameError('Choose a player for this question.',400);
    if (Object.hasOwn(ballot,token)) throw new GameError('Your vote is already locked.');
    ballot[token] = choice;
    if (complete(ballot)) room.phase = lastClue ? 'admit-accusation' : 'admit-clue-ready';
  } else if (action === 'admit-accuse' && room.phase === 'admit-accusation') {
    if (!canPick) throw new GameError('Choose who you think will get the most votes.',400);
    if (Object.hasOwn(session.predictions,token)) throw new GameError('Undo your accusation before changing it.');
    session.predictions[token] = choice;
    if (complete(session.predictions)) tallyAdmit(room);
  } else if (action === 'admit-undo' && room.phase === 'admit-accusation') {
    delete session.predictions[token];
  } else if (action === 'admit-ready' && ['admit-reveal','result'].includes(room.phase)) {
    session.ready[token] = true;
    if (!complete(session.ready)) return;
    session.ready = {};
    if (room.phase === 'admit-reveal') {
      if (lastClue) {
        for (const player of players) {
          const {questionPoints,culpritPoints} = room.result.scores[player.id];
          player.points += questionPoints + culpritPoints;
        }
        room.phase = 'result';
      } else {
        session.clue++;
      }
    } else {
      nextScoredRound(room,session,now);
    }
  } else {
    throw new GameError('That action isn’t available at this stage.');
  }
}

function reveal(room) {
  const counts = Object.fromEntries(room.order.map(id => [id,0]));
  const points = room.plotReadAloud
    ? Object.fromEntries(Object.values(room.players).map(({id}) => [id,{funniest:0,guess:0,writeInBonus:0}]))
    : null;
  for (const [voter, ballot] of Object.entries(room.votes)) {
    if (points) {
      const author = room.players[room.entries[ballot.choice].author];
      counts[ballot.choice]++;
      points[author.id].funniest++;
      if (ballot.guess === author.id) points[room.players[voter].id].guess++;
    } else {
      counts[ballot]++;
    }
  }
  const best = Math.max(0, ...Object.values(counts));
  const winner = best ? shuffle(room.order.filter(id => counts[id] === best))[0] : null;
  if (winner) {
    const entry = room.entries[winner];
    const author = room.players[entry.author];
    if (points) points[author.id].writeInBonus = entry.writeIns ?? 0;
    else author.points += 3;
    if (room.game === 'plot') {
      if (room.plotChapters) {
        room.history.push({round:room.number,winner:author.name,response:entry.text});
      } else {
        room.story = entry.plotBeat ? room.story + '\n\n' + entry.text : entry.text;
        room.history.push({round:room.number,winner:author.name,story:room.story});
      }
    }
  }
  if (points) {
    for (const player of Object.values(room.players)) {
      const {funniest,guess,writeInBonus} = points[player.id];
      player.points += funniest + guess + writeInBonus;
    }
  }
  const culprit = room.game === 'admit' ? room.players[room.culprit] : null;
  if (culprit) {
    for (const entry of Object.values(room.entries)) {
      if (entry.author !== room.culprit && entry.suspect === culprit.id) room.players[entry.author].deductions++;
    }
  }
  room.result = { winner, culprit: culprit?.name ?? null, counts, points };
  room.phase = room.plotReadAloud && afterRound(room) === 'final' ? 'final' : 'result';
  room.deadline = null;
}

function openVote(room, now) {
  room.order = shuffle(Object.keys(room.entries));
  if (room.plotReadAloud) {
    room.phase = 'read';
    room.readIndex = 0;
  } else if (room.order.length < 2) {
    reveal(room);
  } else {
    room.phase = 'vote';
    room.deadline = now + 45_000;
  }
}

function readResponse(room, token, {action, response}) {
  if (room.phase !== 'read' || token !== roundReader(room)) {
    throw new GameError('Only this round’s reader can do that.',403);
  }
  if (response !== room.readIndex) throw new GameError('That response has moved on.');
  const last = room.order.length - 1;
  if (action === 'read-next' && room.readIndex < last) {
    room.readIndex++;
  } else if (action === 'read-back' && room.readIndex > 0) {
    room.readIndex--;
  } else if (action === 'open-ballot' && room.readIndex === last) {
    room.phase = 'vote';
  } else {
    throw new GameError('Read through all responses before opening the vote.');
  }
}

export function tick(room, now) {
  // Start the window for an already-open round saved before timed Undo existed.
  if (room.plotReadAloud && room.phase === 'write' && room.plotUndoUntil === undefined && Object.keys(room.entries).length) {
    room.plotUndoUntil = now + PLOT_UNDO_WINDOW;
    return true;
  }
  if (room.deadline === null || now < room.deadline) return false;
  if (room.phase === 'write') openVote(room, now);
  if (room.phase === 'vote' && now >= room.deadline) reveal(room);
  return true;
}

function plotChampion(room) {
  const players = Object.values(room.players);
  const highScore = Math.max(...players.map(player => player.points));
  const leaders = players.filter(player => player.points === highScore);
  return leaders.length === 1 ? leaders[0].name : null;
}

function afterRound(room) {
  if (room.number < room.rounds) return 'round';
  if (room.game === 'plot' && !plotChampion(room)) return 'sudden-death';
  return 'final';
}

function advance(room, now) {
  switch (room.phase) {
    case 'lobby':
      if (Object.keys(room.players).length < MIN_PLAYERS) throw new GameError('At least three players must join.');
      if (room.game === 'plot') {
        const {chapters} = plotStories.find(({title})=>title === room.storyTitle);
        const count = Object.keys(room.players).length;
        room.rounds = count;
        room.originalStory = chapters[0].text;
        room.plotChapters = Array.from({length:count},(_,index) => {
          const chapterIndex = Math.round(index * (chapters.length - 1) / (count - 1));
          return {...chapters[chapterIndex],number:chapterIndex + 1};
        });
      }
      startRound(room, now);
      break;
    case 'write':
      if (room.plotReadAloud) throw new GameError('The reader starts when everyone has submitted.');
      if (Object.keys(room.entries).length < 2) throw new GameError('At least two submissions are needed to open voting early.');
      openVote(room,now);
      break;
    case 'vote':
      if (room.game === 'plot') throw new GameError('Voting ends when everyone votes or the timer runs out.');
      reveal(room);
      break;
    case 'result': {
      const next = afterRound(room);
      if (next === 'final') {
        room.phase = 'final';
        break;
      }
      if (next === 'sudden-death' && room.completedStory === undefined) {
        room.completedStory = room.story;
        room.story = SUDDEN_DEATH_OPENING;
      }
      startRound(room,now);
      break;
    }
    default:
      throw new GameError('This game has ended.');
  }
}

function markedReaction(template) {
  const offsets = [];
  const text = template.replace(/\[([^\]]+)\]/g,(_,word,offset) => {
    offsets.push(offset - offsets.length * 2);
    return word;
  });
  const targets = [...text.matchAll(words)].flatMap((match,index) => offsets.includes(match.index) ? [index] : []);
  return {text,targets};
}

function pressReactions(room, token) {
  return room.press?.solutionHands?.[token] ?? room.scene.reactions;
}

function editReaction(room, token, {reaction,word,replacement}) {
  const reactions = pressReactions(room,token);
  if (!Number.isInteger(reaction) || reaction < 0 || reaction >= reactions.length || !Number.isInteger(word)) {
    throw new GameError('Pick a reaction and one word to replace.',400);
  }
  const line = reactions[reaction];
  if (room.pressCabinet && !line.targets.includes(word)) {
    throw new GameError('Choose one of the three words shown.',400);
  }
  const text = room.pressCabinet ? line.text : line;
  const match = Array.from(text.matchAll(words))[word];
  const substitute = compactWriteIn(replacement);
  if (!match || !validReplacement(substitute,match[0])) {
    throw new GameError('Enter a different word or short phrase that fits the sentence.',400);
  }
  return {
    text:text.slice(0,match.index) + substitute + text.slice(match.index + match[0].length),
    change:[match.index,substitute.length]
  };
}

function editPlotDraft(draft, replacements) {
  if (!Array.isArray(replacements) || replacements.length !== draft.edits.length) {
    throw new GameError('Choose a replacement for each of the three words.',400);
  }
  const changes = [];
  const answers = [];
  let writeIns = 0;
  let text = draft.lead;
  for (const [index, edit] of draft.edits.entries()) {
    const {choice, customWord} = replacements[index] ?? {};
    const replacement = choice === 'custom'
      ? compactWriteIn(customWord)
      : (typeof choice === 'string' && /^[0-3]$/.test(choice) ? edit.options[Number(choice)] ?? '' : '');
    if (!validReplacement(replacement,edit.target)) {
      throw new GameError('For word ' + (index + 1) + ', choose a replacement or write a short phrase that fits.',400);
    }
    if (choice === 'custom') writeIns++;
    answers.push(choice === 'custom' ? {choice,customWord:replacement} : {choice});
    changes.push([text.length,replacement.length]);
    text += replacement + edit.after;
  }
  return {text,changes,plotBeat:true,writeIns,answers};
}

function undoPlotSubmission(room, token, id, now) {
  if (!room.plotReadAloud || room.phase !== 'write') throw new GameError('The responses are already locked.');
  if (now >= room.plotUndoUntil) throw new GameError('The 45-second Undo window has closed.');
  if (!Object.hasOwn(room.entries,id)) {
    if (Object.values(room.entries).some(entry => entry.author === token)) throw new GameError('That response has changed.');
    return;
  }
  const entry = room.entries[id];
  if (entry.author !== token) throw new GameError('You can only undo your own response.',403);
  const player = room.players[token];
  player.plotAnswers = entry.answers ?? entry.changes.map(([start,length],index) => {
    const text = entry.text.slice(start,start+length);
    const option = player.plotDraft.edits[index].options.indexOf(text);
    return option === -1 ? {choice:'custom',customWord:text} : {choice:String(option)};
  });
  delete room.entries[id];
}

function dealPitchHands({audiences,campaigns,slogans}, players) {
  const pools = [audiences,campaigns,slogans].map(shuffle);
  // Each group of four gets disjoint hands. Rotate the four columns between groups
  // so a larger table gets unique hands while each card reaches at most three players.
  return Object.fromEntries(players.map((token,index) => {
    const seat = index % 4;
    const group = Math.floor(index / 4);
    const hand = pools.map(pool => shuffle(Array.from({length:4},(_,column) =>
      pool[column * 4 + (seat + group * column) % 4])));
    return [token,hand];
  }));
}

function buildPitch(room, token, {audience,campaign,slogan,customAudience,customCampaign,customSlogan}) {
  const writeIns = [customAudience,customCampaign,customSlogan];
  const hand = room.pitch.hands[token];
  let customEntries = 0;
  const pitch = [audience,campaign,slogan].map((choice,index) => {
    const options = hand[index];
    if (choice !== 'custom') return Number.isInteger(choice) ? options[choice] : undefined;
    const writeIn = compactWriteIn(writeIns[index]);
    if (!writeIn || writeIn.length > 120) throw new GameError('Write between 1 and 120 characters for each custom choice.',400);
    if (options.some(option => normalized(option) === normalized(writeIn))) {
      throw new GameError('That choice is already on your list. Write something different or select it from the list.',400);
    }
    customEntries++;
    return writeIn;
  });
  if (pitch.some(part => !part)) throw new GameError('Choose an audience, a campaign, and a slogan.',400);
  const text = pitch.join('\n');
  if (Object.values(room.entries).some(entry => normalized(entry.text) === normalized(text))) {
    throw new GameError('Someone already submitted that pitch. Change one part and try again.');
  }
  return {text,customEntries};
}

function submit(room, token, data, now) {
  const writePhase = room.pitch ? 'pitch-write' : room.pressCabinet ? 'press-write' : 'write';
  if (room.phase !== writePhase || Object.values(room.entries).some(entry => entry.author === token)) {
    throw new GameError('Submissions are closed or your entry is already locked.');
  }
  let entry;
  if (room.pitch) {
    entry = buildPitch(room,token,data);
  } else if (room.game === 'press') {
    entry = editReaction(room,token,data);
    const answer = normalized(entry.text);
    if (Object.values(room.entries).some(other => normalized(other.text) === answer)) {
      throw new GameError('Someone already submitted that answer. Try a different word or phrase.');
    }
  } else if (room.game === 'plot' && room.players[token].plotDraft) {
    entry = editPlotDraft(room.players[token].plotDraft,data.replacements);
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
  if (room.plotReadAloud) room.plotUndoUntil ??= now + PLOT_UNDO_WINDOW;
  if (Object.keys(room.entries).length === Object.keys(room.players).length) {
    if (room.pitch) {
      room.order = shuffle(Object.keys(room.entries));
      room.phase = room.remote ? 'pitch-vote' : 'pitch-read';
    } else if (room.pressCabinet) {
      room.order = shuffle(Object.keys(room.entries));
      room.phase = 'press-read';
    } else {
      openVote(room,now);
    }
  }
}

function vote(room,token,{choice,guess}) {
  if (room.phase !== 'vote' || Object.hasOwn(room.votes,token)) throw new GameError('Voting is closed or your vote is already locked.');
  if (typeof choice !== 'string' || !Object.hasOwn(room.entries,choice) || room.entries[choice].author === token) {
    throw new GameError('Vote for another player’s entry.',400);
  }
  if (room.plotReadAloud && (typeof guess !== 'string' ||
    !Object.values(room.players).some(player => player.id === guess && player !== room.players[token]))) {
    throw new GameError('Guess who wrote the response you voted for.',400);
  }
  room.votes[token] = room.plotReadAloud ? {choice,guess} : choice;
  if (Object.keys(room.votes).length === Object.keys(room.players).length) reveal(room);
}

function readyForRound(room, token, now) {
  if (!room.plotReadAloud || room.phase !== 'result') throw new GameError('The next round isn’t ready yet.');
  room.roundReady[token] = true;
  if (Object.keys(room.roundReady).length === Object.keys(room.players).length) advance(room,now);
}

function removePlayer(room, id, now) {
  if (room.phase === 'final') throw new GameError('This game has ended.');
  const before = Object.keys(room.players);
  const target = before.find(token => room.players[token].id === id);
  if (!target || target === room.master) throw new GameError('Choose another player in this room.',400);
  const {name} = room.players[target];
  const reader = room.phase === 'lobby' ? null : roundReader(room);
  const resolved = room.phase === 'result';
  room.departed ??= {};
  room.departed[target] = {id,name};
  delete room.players[target];
  room.revision = (room.revision ?? 0) + 1;
  const remaining = before.length - 1;

  if (room.phase === 'lobby') {
    if (partyRounds(room) || room.game === 'plot') room.rounds = remaining;
    room.removalNotice = {name,outcome:'left'};
    return;
  }

  if (remaining < MIN_PLAYERS) {
    for (const player of Object.values(room.players)) {
      player.points = 0;
      player.deductions = 0;
    }
    Object.assign(room,{
      phase:'lobby',number:0,deadline:null,story:room.originalStory,history:[],
      scene:null,result:null,entries:{},votes:{},order:[],admit:null,press:null,pitch:null,roundReady:{},
      culprit:null,dossiers:[],plotReadAloud:false
    });
    delete room.readerPlan;
    delete room.admitAccusations;
    delete room.plotReader;
    delete room.completedStory;
    delete room.plotChapters;
    if (partyRounds(room) || room.game === 'plot') room.rounds = remaining;
    room.removalNotice = {name,outcome:'lobby'};
    return;
  }

  if (partyRounds(room)) {
    room.readerPlan ??= before;
    const index = room.readerPlan.indexOf(target);
    if (index >= room.number - (resolved ? 0 : 1)) {
      room.readerPlan.splice(index,1);
      room.rounds--;
    }
  } else if (room.game === 'plot') {
    if (reader === target) {
      room.plotReader = before[(before.indexOf(target) + (resolved ? before.length - 1 : 1)) % before.length];
    } else {
      room.plotReader = reader;
    }
  }

  const gameState = room.admit ?? room.press ?? room.pitch;
  if (resolved) {
    const ready = gameState?.ready ?? room.roundReady;
    if (ready) {
      delete ready[target];
      if (Object.keys(ready).length === remaining) {
        if (gameState) nextScoredRound(room,gameState,now);
        else advance(room,now);
      }
    }
    room.removalNotice = {name,outcome:'left'};
  } else if (room.number > room.rounds && gameState) {
    room.number--;
    room.entries = {};
    room.votes = {};
    room.order = [];
    room.result = null;
    finishScoredGame(room,gameState);
    room.removalNotice = {name,outcome:'finished'};
  } else {
    room.number--;
    startRound(room,now,true);
    room.removalNotice = {name,outcome:'restarted'};
  }
}

export function roomAction(room, token, data, now) {
  const action = data.action;
  if (['advance','transfer','set-mode','remove-player','watch-link'].includes(action) && token !== room.master) {
    throw new GameError('Only the current game master can do that.',403);
  }
  if (action === 'watch-link') {
    room.watchKey ??= crypto.randomUUID() + crypto.randomUUID();
    return;
  }
  if (action === 'set-mode') {
    if (room.phase === 'final') throw new GameError('This game has ended.');
    if (typeof data.remote !== 'boolean') throw new GameError('Choose a valid play mode.',400);
    room.remote = data.remote;
    if (room.pitch && room.remote) {
      if (room.phase === 'pitch-brief') room.phase = 'pitch-write';
      else if (room.phase === 'pitch-read') room.phase = 'pitch-vote';
    }
    return;
  }
  if (action === 'remove-player') {
    removePlayer(room,data.player,now);
    return;
  }
  if (action === 'transfer') {
    const player = Object.keys(room.players).find(key => room.players[key].id === data.player);
    if (!player || player === room.master) throw new GameError('Choose another player in this room.',400);
    room.master = player;
    return;
  }
  if (data.phase !== room.phase || data.round !== room.number || (data.revision ?? 0) !== (room.revision ?? 0)) {
    throw new GameError('The round has moved on. The screen will refresh.');
  }
  switch (action) {
    case 'advance':
      if (partyRounds(room) && room.phase !== 'lobby') throw new GameError('The game moves on when the players are ready.');
      if (room.plotReadAloud && room.phase === 'result') throw new GameError('The next round starts when everyone is ready.');
      advance(room,now);
      break;
    case 'submit': submit(room,token,data,now); break;
    case 'plot-undo': undoPlotSubmission(room,token,data.entry,now); break;
    case 'vote': vote(room,token,data); break;
    case 'ready': readyForRound(room,token,now); break;
    case 'read-next':
    case 'read-back':
    case 'open-ballot': readResponse(room,token,data); break;
    case 'admit-open':
    case 'admit-back-to-story':
    case 'admit-pick':
    case 'admit-accuse':
    case 'admit-undo':
    case 'admit-ready': actAdmit(room,token,data,now); break;
    case 'press-open':
    case 'press-cabinet':
    case 'press-vote':
    case 'press-ready': actPress(room,token,data,now); break;
    case 'pitch-open':
    case 'pitch-ballot':
    case 'pitch-vote':
    case 'pitch-ready': actPitch(room,token,data,now); break;
    default: throw new GameError('That action isn’t available.',403);
  }
}

function mostAccused(room) {
  // Rooms finished before accusation tracking can still show their saved last round.
  let accusations = room.admitAccusations;
  if (!accusations && room.result?.tallies) {
    accusations = {rounds:1,totals:{}};
    addAdmitAccusations(accusations.totals,room.result.tallies);
  }
  if (!accusations) return null;
  const count = Math.max(0,...Object.values(accusations.totals));
  if (!count) return null;
  const people = [...Object.values(room.players),...Object.values(room.departed ?? {})];
  const names = people.filter(({id}) => accusations.totals[id] === count).map(({name}) => name);
  return {names,count,rounds:accusations.rounds};
}

function admitState(room, token) {
  const watching = token === null;
  const {clue,ballots,predictions,ready,champion,finalTie} = room.admit;
  const {title,place,report,traits,predictionPrompt} = room.scene;
  const reader = roundReader(room);
  const info = {
    clue, reader:member(room,reader)?.name, canRead:reader === token,
    count:Object.keys(ready).length, ready:Object.hasOwn(ready,token)
  };
  if ((watching && room.phase !== 'final') || (room.phase === 'admit-story' && (info.canRead || room.remote))) {
    info.story = {title,place,report};
  }
  switch (room.phase) {
    case 'admit-clue-ready':
      if (watching) info.question = traits[clue];
      break;
    case 'admit-vote':
      info.question = traits[clue];
      info.count = Object.keys(ballots[clue]).length;
      info.choice = ballots[clue][token];
      break;
    case 'admit-accusation':
      info.prompt = predictionPrompt;
      info.count = Object.keys(predictions).length;
      info.prediction = predictions[token];
      break;
    case 'admit-reveal':
      info.question = traits[clue];
      info.tallies = Object.fromEntries(Object.entries(room.result.tallies).map(([id,votes]) => [id,votes[clue]]));
      info.leaders = room.result.questionLeaders[clue];
      break;
    case 'result':
      info.prediction = predictions[token];
      info.culpritReveal = room.scene.culpritReveal ?? admitCases.find(item => item.title === title)?.culpritReveal;
      if (room.departed) {
        const people = [...Object.values(room.players),...Object.values(room.departed)];
        info.culpritName = people.find(player => player.id === room.result.culpritId)?.name;
        info.predictionName = people.find(player => player.id === info.prediction)?.name;
      }
      break;
    case 'final':
      info.champion = champion;
      info.finalTie = finalTie;
      info.mostAccused = mostAccused(room);
      break;
  }
  return info;
}

export function roomState(room, token, origin, now) {
  const revealed = ['result','final'].includes(room.phase);
  const watching = token === null;
  const canManage = token === room.master;
  const player = room.players[token];
  const chapter = room.plotChapters?.[room.number - 1];
  const [ownEntryId,ownEntry] = Object.entries(room.entries).find(([,entry]) => entry.author === token) ?? [];
  const me = watching ? null : {
    name: player.name, id: player.id,
    submitted: Boolean(ownEntry),
    voted: Object.hasOwn(room.votes,token),
    roundReady: Object.hasOwn(room.roundReady ?? {},token)
  };
  if (me && room.game === 'press' && ownEntry && !revealed) {
    me.pressSubmission = {text:ownEntry.text,change:ownEntry.change};
  }
  if (me && room.phase === 'write' && room.game === 'plot') {
    me.task = player.task;
    me.plotDraft = player.plotDraft;
    if (room.plotReadAloud) {
      if (ownEntry) me.plotSubmission = {id:ownEntryId,text:ownEntry.text,changes:ownEntry.changes,
        undoRemainingMs:Math.max(0,(room.plotUndoUntil ?? now) - now)};
      else me.plotAnswers = player.plotAnswers;
    }
  }
  if (me && room.phase === 'write' && room.game === 'admit' && !room.admitGroupVote) {
    me.task = token === room.culprit ? 'You did it. Confess or accuse someone else.' : 'You didn’t do it. Follow the clues, or make a funny false confession.';
  }
  let scene = null;
  if (room.scene && !partyRounds(room)) {
    const {title, place, report, president, country, reactions, fields, clues, prompt, reveal: ending} = room.scene;
    scene = watching ? {title,place,report,president,country} :
      room.game === 'press' ? {title,place,report,president,country,reactions} :
      {title,place,report,clues,prompt,fields:fields.map(field=>field[0]),dossiers:room.dossiers,reveal:revealed ? ending : undefined};
  }
  let reading = null;
  if (room.phase === 'read') {
    const reader = roundReader(room);
    reading = {active:reader === token};
    if (reading.active || room.remote || watching) {
      reading.index = room.readIndex;
      reading.count = room.order.length;
      reading.text = room.entries[room.order[room.readIndex]].text;
    }
  }
  if (me && room.plotReadAloud && room.votes[token]) {
    const {choice,guess} = room.votes[token];
    const guessed = [...Object.values(room.players),...Object.values(room.departed ?? {})].find(player=>player.id === guess);
    me.plotVote = {choice,guessedAuthor:guessed?.name};
    if (revealed) {
      const author = member(room,room.entries[choice].author);
      me.authorGuess = {correct:guess === author.id, author:author.name};
    }
  }
  let pitch = null;
  let press = null;
  let showEntries = !reading;
  if (room.pitch) {
    const reader = room.remote ? null : roundReader(room);
    const canRead = reader === token;
    const {ready,champion,finalTie} = room.pitch;
    pitch = {reader:member(room,reader)?.name,canRead,ready:Object.hasOwn(ready,token),readyCount:Object.keys(ready).length};
    if (room.phase === 'final') {
      Object.assign(pitch,{champion,finalTie});
    } else if (room.phase !== 'pitch-brief' || canRead || watching) {
      const {title,report} = room.scene;
      pitch.product = {title,report};
      if (room.phase === 'pitch-write' && me && !me.submitted) pitch.options = room.pitch.hands[token];
    }
    showEntries = ['pitch-vote','result'].includes(room.phase) || (room.phase === 'pitch-read' && (canRead || watching));
  }
  if (room.press) {
    const reader = roundReader(room);
    const canRead = reader === token;
    const {ready,champion,finalTie,voteTogether} = room.press;
    press = {reader:member(room,reader)?.name,canRead,ready:Object.hasOwn(ready,token),readyCount:Object.keys(ready).length,voteTogether:voteTogether ?? false};
    if ((room.phase === 'press-story' && (canRead || room.remote)) || (watching && room.phase !== 'final')) {
      const {title,place,president,country,report} = room.scene;
      press.story = {title,place,president,country,report};
    }
    if (room.phase === 'press-write' && !watching) press.reactions = pressReactions(room,token);
    if (room.phase === 'final') {
      press.champion = champion;
      press.finalTie = finalTie;
    }
    showEntries = room.phase === 'result' || (room.phase === 'press-read' && (canRead || room.remote || watching)) ||
      ((canRead || watching) && room.phase === 'press-reader-vote') ||
      (room.phase === 'press-vote' && (voteTogether || !canRead));
  }
  const entries = (showEntries ? room.order : []).map((id,i) => {
    const entry = room.entries[id];
    const visible = {id, letter:String.fromCharCode(65+i), text:entry.text, label:entry.label ?? null, change:entry.change ?? null, own:entry.author === token};
    if (entry.changes) visible.changes = entry.changes;
    if (revealed) {
      visible.author = member(room,entry.author).name;
      visible.votes = room.result.counts[id];
      if (room.pitch) visible.customEntries = entry.customEntries ?? 0;
    }
    return visible;
  });
  return {
    code:room.code, game:room.game, title:TITLES[room.game], masterId:room.players[room.master].id,
    canManage, phase:room.phase, round:room.number, rounds:room.rounds, remote:room.remote ?? false,
    watchUrl:canManage && room.watchKey ? origin + '/room/?tv=1&room=' + room.code + '#' + room.watchKey : undefined,
    revision:room.revision ?? 0, removalNotice:room.removalNotice ?? null,
    timeLeft:room.deadline === null ? null : Math.max(0,Math.ceil((room.deadline-now)/1000)),
    ready:Object.keys(room.entries).length, voted:Object.keys(room.votes).length,
    readyForRound:Object.keys(room.roundReady ?? {}).length,
    me, scene, entries, result:room.admitGroupVote && !revealed ? null : room.result, reading, plotReadAloud:room.plotReadAloud ?? false,
    admitGroupVote:room.admitGroupVote ?? false,
    admit:room.admit ? admitState(room,token) : null,
    pressCabinet:room.pressCabinet ?? false, press, pitch,
    story:room.phase === 'final' ? room.completedStory ?? room.story : room.story,
    fixedPlot:Boolean(room.plotChapters),
    plotChapter:chapter ? {number:chapter.number,title:chapter.title,total:room.plotChapters.at(-1).number} : null,
    next:room.phase === 'result' ? afterRound(room) : null,
    suddenDeath:room.game === 'plot' && room.number > room.rounds,
    champion:room.phase === 'final' && room.game === 'plot' ? plotChampion(room) : null,
    players:Object.values(room.players).map(({id,name,points,deductions})=>partyRounds(room) && room.phase !== 'final' && !(watching && revealed)
      ? {id,name} : {id,name,points,deductions}),
    joinUrl:origin + (room.invite ? '/' + room.invite.short : '/room/?room=' + room.code),
    storyTitle:room.phase === 'final' ? room.storyTitle : null,
    history:room.phase === 'final' ? room.history : [],
    originalStory:room.phase === 'final' ? room.originalStory : null
  };
}
