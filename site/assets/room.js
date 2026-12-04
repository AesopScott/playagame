'use strict';

import { reserveInvite, rotateInvite, roomKey, showInvite } from './browser-session.mjs';
import { compactWriteIn, maxReplacementLength, validReplacement } from './write-in.mjs';

(() => {
  const root = document.querySelector('#game');
  const query = new URLSearchParams(location.search);
  const loadedRelease = new URL(import.meta.url).searchParams.get('v');
  const definitions = {
    plot: ['Lost the Plot', 'Change three words, read the responses aloud, then vote for the funniest and guess who wrote it.'],
    admit: ['Admit It', 'Match three strange clues to people in the room, then predict who’ll get the most accusations.'],
    press: ['Not My President', 'Read a ridiculous crisis, replace a word in the president’s solution, and vote for the funniest.'],
    pitch: ['I’d Buy That!', 'Pick an audience, a campaign, and a slogan for a ridiculous product. Vote for the funniest pitch.']
  };
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
  const dataGame = document.body.dataset.game;
  const shortKey = code => 'playagame-invite-room-' + code;
  const short = query.get('invite') || '';
  const watching = query.get('tv') === '1';
  const remember = (code, token) => localStorage.setItem(roomKey(code), token);
  let code = query.get('room')?.toUpperCase() || (short && localStorage.getItem(shortKey(short))) || '';
  let token = watching ? location.hash.slice(1) : code ? localStorage.getItem(roomKey(code)) : '';
  let setupInvite;
  let setupTimer;
  let state;
  let displayed;
  let displayedManagement;
  let displayedMode;
  let pending = false;
  let polling = false;
  let version = 0;
  let nextReleaseCheck = 0;
  let updateNotice;
  let draft;
  let admitAccusationOpen = false;
  let roomAudio;
  let lastAdmitCue;
  let lastPressCue;
  let chiefBuffer;
  let chiefSource;
  let plotProgress;
  let plotUndoEndsAt = 0;
  let plotWaitBuffer;
  let plotWaitSource;
  let plotWaitMuted = false;
  let plotRevealBuffer;
  let lastPlotRevealCue;
  let pitchDraft;
  const admitCue = [147,185,165,131,196,208];
  const pressCue = [262,330,392,523];

  const actionButton = (label, action, extra = '') => `<button class="button" type="button" data-control="${action}" ${extra}>${label}</button>`;
  const heading = (eyebrow, title, extra = '') =>
    `<header class="round-top"><div><p class="eyebrow">${eyebrow}</p><h1>${safe(title)}</h1></div>${extra}</header>`;
  const box = (title, body) => `<section class="panel stack"><h2>${title}</h2>${body}</section>`;

  function startPage() {
    const [title, description] = definitions[dataGame];
    const fixedRounds = {
      plot: '<p class="helper">One story round per player, ending with the final chapter.</p><input type="hidden" name="rounds" value="1">',
      admit: '<p class="helper">1 round per player</p><input type="hidden" name="rounds" value="1">',
      press: '<p class="helper">1 round per player</p><input type="hidden" name="rounds" value="1">',
      pitch: '<p class="helper">1 round per player</p><input type="hidden" name="rounds" value="1">'
    };
    const rounds = fixedRounds[dataGame] ?? '<label class="field">Rounds<select name="rounds"><option>1</option><option>3</option><option selected>6</option></select></label>';
    return `<div class="setup-grid">
      <section class="setup-hero">
        <div class="setup-art art-${dataGame}"></div>
        <div class="setup-copy"><p class="eyebrow">3–12 players · Play on your phone</p>
          <h1>${title}</h1><p class="hero-description">${description}</p>
        </div>
      </section>
      <section class="panel">
        <h2>Start a room</h2>
        <p class="helper">You’ll join as the first player and become the game master. Share the room link to invite friends.</p>
        <form class="setup-form" data-room-form="create">
          <label class="field">Your name<input name="name" maxlength="24" required autocomplete="nickname" placeholder="Nickname"></label>
          <label class="field">Play mode<select name="mode" aria-describedby="play-mode-help">
            <option value="in-person">In person</option><option value="remote">Remote</option>
          </select></label>
          <p class="helper" id="play-mode-help">Remote shows the stories and responses on everyone’s screen.</p>
          ${rounds}
          <button class="button" type="submit" disabled>Create room →</button>
        </form>
        <div class="setup-invite" data-setup-invite aria-live="polite"><p class="helper">Preparing your invite…</p></div>
        <p class="helper"><a href="../../room/index.html">Joining a room?</a></p>
      </section>
    </div>`;
  }

  function joinPage() {
    return `${heading('PlayAGame.ai','Join a room')}
      <section class="panel join-panel">
        <form class="stack" data-room-form="join">
          <label class="field">Room code<input name="room" maxlength="16" required value="${safe(short || code)}"
            placeholder="Three-digit code" autocapitalize="characters" autocomplete="off"></label>
          <label class="field">Your name<input name="name" maxlength="24" required autocomplete="nickname" placeholder="Nickname"></label>
          <button class="button" type="submit">Join game →</button>
        </form>
      </section>`;
  }

  function scenePanel(s) {
    if (s.game === 'plot') {
      const title = s.phase === 'final' ? s.storyTitle : 'Story';
      const chapter = s.phase !== 'final' && s.plotChapter
        ? `<p class="eyebrow">Chapter ${s.plotChapter.number} of ${s.plotChapter.total} · ${safe(s.plotChapter.title)}</p>` : '';
      const parts = s.story.split('\n\n');
      const earlier = s.phase !== 'final' && parts.length > 1
        ? `<details class="plot-history"><summary>Earlier in the story</summary><p class="story-line">${safe(parts.slice(0,-1).join('\n\n'))}</p></details>` : '';
      const visible = earlier ? parts.at(-1) : s.story;
      return `<aside class="brief">${chapter}<h2>${safe(title)}</h2><p class="story-line">${safe(visible)}</p>${earlier}</aside>`;
    }
    const scene = s.scene;
    let extras;
    if (s.game === 'press') {
      extras = `<p class="president"><strong>${safe(scene.president)}</strong><span>${safe(scene.country)}</span></p>`;
    } else if (!s.admitGroupVote) {
      extras = `<section class="evidence"><details>
        <summary>Read the clues</summary>
        ${scene.clues.map(([label, clue]) => `<p><strong>${safe(label)}.</strong> ${safe(clue)}</p>`).join('')}
        <table><caption>Suspect records</caption><thead><tr><th scope="col">Player</th>${scene.fields.map(field => `<th scope="col">${safe(field)}</th>`).join('')}</tr></thead>
          <tbody>${scene.dossiers.map(({name, values}) => `<tr><th scope="row">${safe(name)}</th>${values.map(value => `<td>${safe(value)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </details></section>`;
    }
    return `<aside class="brief"><p class="eyebrow">${safe(scene.place)}</p><h2>${safe(scene.title)}</h2>
      <p class="report">${safe(scene.report)}</p>${extras ?? ''}</aside>`;
  }

  function roster(s) {
    return `<ul class="room-roster">${s.players.map(player => `<li>
      <span>${safe(player.name)}${player.id === s.me.id ? ' (you)' : ''}</span>
      ${player.id === s.masterId ? '<small class="helper">Game master</small>' : ''}
      ${s.canManage && player.id !== s.me.id ? `<button class="button secondary" type="button"
        data-control="remove-lobby-player" data-player="${safe(player.id)}" aria-label="Remove ${safe(player.name)}">Remove</button>` : ''}
    </li>`).join('')}</ul>`;
  }

  function lobby(s) {
    const invite = '<div data-live-invite></div>';
    return `${heading(safe(s.me.name) + ' · Lobby', s.title)}
      <div class="round-grid">
        ${box('Invite players', invite)}
        ${box('Players', roster(s) + `<p class="helper">${s.players.length} joined · 3 to start</p>`)}
      </div>`;
  }

  function management(s) {
    if (s.phase === 'final' || (s.phase === 'read' && !s.reading.active)) return '';
    if ((s.admitGroupVote || s.pressCabinet || s.pitch) && !['lobby','result'].includes(s.phase)) return '';
    if (!s.canManage) {
      const master = s.players.find(player => player.id === s.masterId);
      return `<p class="helper">Game master · <strong>${safe(master.name)}</strong></p>`;
    }
    const next = s.next ?? (s.round === s.rounds ? 'final' : 'round');
    const nextLabel = {
      final: 'Show final standings →',
      round: 'Start next round →',
      'sudden-death': s.suddenDeath ? 'Play another tiebreaker →' : 'Start sudden death →'
    }[next];
    const controls = {
      lobby: actionButton('Start game →','advance',s.players.length < 3 ? 'disabled' : ''),
      write: s.plotReadAloud ? '' : actionButton('Open voting early','advance','data-min-ready'),
      vote: s.game === 'plot' ? '' : actionButton('Reveal votes early','advance'),
      result: s.plotReadAloud || s.admitGroupVote || s.pressCabinet || s.pitch ? '' : actionButton(nextLabel,'advance')
    };
    const targets = s.players.filter(player => player.id !== s.me.id);
    const transfer = targets.length ? `<details class="master-transfer">
      <summary>Transfer game master</summary>
      <form class="stack" data-room-form="transfer">
        <label class="field">New game master<select name="player" required>
          <option value="">Choose a player</option>
          ${targets.map(player => `<option value="${safe(player.id)}">${safe(player.name)}</option>`).join('')}
        </select></label>
        <button class="button secondary" type="submit">Hand over controls</button>
      </form></details>` : '';
    const progress = ['write','vote'].includes(s.phase) ? '<p class="helper" data-progress></p>' : '';
    return `<details class="panel master-tools" ${['lobby','result'].includes(s.phase) ? 'open' : ''}>
      <summary>Game-master controls</summary>
      <div class="stack">${progress}${controls[s.phase] ?? ''}${transfer}</div>
    </details>`;
  }

  function roomSettings(s) {
    if (!s.canManage) return '';
    const tv = s.watchUrl
      ? `<a class="button secondary" href="${safe(s.watchUrl)}" target="_blank" rel="noopener noreferrer">Open TV view ↗</a>
        <button class="button secondary" type="button" data-control="share-tv-link">Share TV link</button>
        <span class="helper" data-tv-link-status role="status"></span>`
      : '<button class="button secondary" type="button" data-control="watch-link">Watch on TV</button>';
    const tvTools = `<div class="room-tv-tools">${tv}</div>`;
    if (s.phase === 'final') return tvTools;
    const players = s.players.filter(player => player.id !== s.me.id);
    const removalHelp = players.length < 3 ? '<p class="helper">With fewer than three players left, the room returns to the lobby for a new game.</p>'
      : s.phase === 'result' ? '' : '<p class="helper">The current round restarts. Scores from completed rounds are kept.</p>';
    const removal = s.phase !== 'lobby' && players.length ? `<details class="room-player-tools">
      <summary>Remove a player</summary>
      <form class="stack" data-room-form="remove-player">
        <label class="field">Player<select name="player" required><option value="">Choose a player</option>
          ${players.map(player=>`<option value="${safe(player.id)}">${safe(player.name)}</option>`).join('')}
        </select></label>
        ${removalHelp}<button class="button secondary" type="submit">Remove player</button>
      </form>
    </details>` : '';
    return `<div class="room-mode">
      <p class="helper">Play mode · <strong>${s.remote ? 'Remote' : 'In person'}</strong></p>
      <button class="button secondary" type="button" data-control="set-mode">
        ${s.remote ? 'Switch to in-person play' : 'Switch to remote play'}
      </button>
    </div>${removal}${tvTools}`;
  }

  function playerRemovalNotice(notice) {
    const message = {
      left: ' was removed from the room.',
      restarted: ' was removed. This round has restarted.',
      lobby: ' was removed. Start a new game when more players join.',
      finished: ' was removed. The remaining scores have been tallied.'
    }[notice.outcome];
    return `<p class="role-note room-removal" role="status"><strong>${safe(notice.name)}</strong>${message}</p>`;
  }

  function writing(s) {
    if (s.me.submitted && s.plotReadAloud) {
      const submission = s.me.plotSubmission;
      return box('Response submitted', `${submission ? `<p class="story-line plot-draft" data-plot-submission>${entryText(submission)}</p>` : ''}
        <p class="helper" data-plot-undo-status></p><p class="room-count" data-progress></p>
        <div class="row">${submission ? actionButton('Undo','plot-undo',`data-entry="${safe(submission.id)}" ${submission.undoRemainingMs ? '' : 'hidden'}`) : ''}
          <button class="button secondary" type="button" data-control="plot-wait-music">Play waiting music</button></div>`);
    }
    if (s.me.submitted) return box('Entry locked', pressOwnSolution(s) +
      '<p class="helper">Voting opens here when everyone has submitted or time runs out.</p><p class="room-count" data-progress></p>');
    const task = s.me.task ? `<p class="role-note"><strong>Private instruction.</strong> ${safe(s.me.task)}</p>` : '';
    if (s.game === 'plot' && s.me.plotDraft) return plotChoices(s.me);
    if (s.game === 'plot') return `<section class="panel"><form class="stack" data-room-form="submit">
      <h2>Rewrite the story</h2>${task}
      <label class="field">Your version<textarea name="text" maxlength="1500" required>${safe(s.story)}</textarea></label>
      <button class="button" type="submit">Submit rewrite →</button></form></section>`;
    if (s.game === 'admit') return `<section class="panel"><form class="stack" data-room-form="submit">
      <h2>Who did it?</h2>${task}
      <fieldset><legend>Choose a suspect or confess</legend><div class="choice-list">
        ${s.players.map(player => `<label class="choice"><input type="radio" name="suspect" required value="${safe(player.id)}">
          <span>${player.id === s.me.id ? '<strong>Admit it. I did it.</strong>' : 'Accuse <strong>' + safe(player.name) + '</strong>'}</span>
        </label>`).join('')}
      </div></fieldset>
      <label class="field">Your funny explanation<textarea name="text" required maxlength="220" placeholder="${safe(s.scene.prompt)}"></textarea></label>
      <button class="button" type="submit">Lock in my story →</button></form></section>`;
    return pressForm(s.scene.reactions);
  }

  function pressForm(reactions, staged = false) {
    return `<section class="panel"><form class="stack" data-room-form="submit"><h2>${staged ? 'Pick a solution' : 'You have the floor'}</h2>
      <fieldset><legend>${staged ? 'Four solutions' : 'Pick one of four reactions'}</legend><div class="choice-list">
        ${reactions.map((line,index) => `<button type="button" class="reaction" data-control="pick-reaction"
          data-index="${index}" aria-pressed="false"><span class="letter">${String.fromCharCode(65+index)}</span>
          <span>${safe(staged ? line.text : line)}</span></button>`).join('')}
      </div></fieldset>
      <div id="word-editor" class="stack"><p class="helper">Choose a reaction to edit one word.</p></div>
      <button class="button" type="submit" disabled>${staged ? 'Mission Accomplished' : 'Submit statement →'}</button>
    </form></section>`;
  }

  const words = text => [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)];
  const mark = (text,start,length) => safe(text.slice(0,start)) + '<mark>' + safe(text.slice(start,start+length)) + '</mark>' + safe(text.slice(start+length));

  function plotSentence(draft) {
    return safe(draft.lead) + draft.edits.map((edit,index) => {
      const answer = plotProgress.answers[index];
      const word = answer?.choice === 'custom' ? answer.customWord : edit.options[answer?.choice];
      const text = safe(word || edit.target);
      return (index === plotProgress.step ? '<mark>' + text + '</mark>' : text) + safe(edit.after);
    }).join('');
  }

  function plotChoices(me) {
    const draft = me.plotDraft;
    const {step,answers} = plotProgress;
    if (step < 0) {
      return `<section class="panel stack" data-plot-panel>
        <h2 tabindex="-1">Mission <small>(Secret Objective)</small></h2>
        <p class="role-note">${safe(me.task)}</p>
        <h2>Response</h2><p class="preview plot-draft">${plotSentence(draft)}</p>
        ${state.plotReadAloud ? '<p class="helper">If your response is voted funniest, you get 1 bonus point per write-in.</p>' : ''}
        ${actionButton('REWRITE','plot-rewrite')}
      </section>`;
    }
    const edit = draft.edits[step];
    const answer = answers[step];
    const ownWord = answer?.choice === 'custom';
    const lastWord = step === draft.edits.length - 1;
    return `<section class="panel" data-plot-panel><form class="stack" data-room-form="plot-step" data-plot-choices>
      <h2 tabindex="-1">Word ${step + 1} of ${draft.edits.length}</h2>
      <p class="role-note"><strong>Secret objective</strong><br>${safe(me.task)}</p>
      <p class="preview plot-draft" data-plot-preview>${plotSentence(draft)}</p>
      <fieldset><legend>Replace “${safe(edit.target)}”</legend><div class="choice-list">
        ${edit.options.map((word,index) => `<label class="choice plot-choice">
          <input type="radio" name="choice" value="${index}" required ${answer?.choice === String(index) ? 'checked' : ''}><span>${safe(word)}</span></label>`).join('')}
        <label class="choice plot-choice"><input type="radio" name="choice" value="custom" required ${ownWord ? 'checked' : ''}>
          <span>Write my own word or phrase</span></label>
      </div></fieldset>
      <label class="field" data-plot-custom ${ownWord ? '' : 'hidden'}>Your replacement<input name="customWord" type="text" maxlength="${maxReplacementLength}"
        autocomplete="off" autocapitalize="off" placeholder="A word or short phrase" value="${safe(answer?.customWord)}" ${ownWord ? 'required' : 'disabled'}></label>
      <div class="row">
        <button class="button secondary" type="button" data-control="plot-back">BACK</button>
        <button class="button" type="submit">${lastWord ? 'Submit twist' : 'Next word'} →</button>
      </div>
    </form></section>`;
  }

  function changePlotStep(step) {
    plotProgress.step = step;
    root.querySelector('[data-plot-panel]').outerHTML = plotChoices(state.me);
    root.querySelector('[data-plot-panel] h2').focus();
  }

  function choosePlotWord(values, button) {
    const {step,answers} = plotProgress;
    const {edits} = state.me.plotDraft;
    const customWord = compactWriteIn(values.customWord);
    error('');
    if (values.choice === 'custom' && !validReplacement(customWord,edits[step].target)) {
      error('Enter a different word or short phrase that fits the sentence.');
      root.querySelector('[name="customWord"]').focus();
      return;
    }
    answers[step] = {choice:values.choice,customWord};
    if (step < edits.length - 1) changePlotStep(step + 1);
    else {
      enableRoomAudio().then(syncPlotWaitMusic);
      act('action',actionData('submit',{replacements:answers}),button);
    }
  }

  function pressEditor() {
    const editor = root.querySelector('#word-editor');
    const reaction = (state.pressCabinet ? state.press.reactions : state.scene.reactions)[draft.reaction];
    const line = state.pressCabinet ? reaction.text : reaction;
    const matches = words(line);
    const choices = state.pressCabinet ? reaction.targets : matches.map((_,index) => index);
    const picked = matches[draft.word];
    editor.innerHTML = `<fieldset><legend tabindex="-1">${state.pressCabinet ? 'Choose one of these three words to change' : 'Tap the word to replace'}</legend><div class="room-words">
      ${choices.map(index => `<button type="button" class="word" data-control="pick-word"
          data-index="${index}" aria-pressed="${draft.word === index}">${safe(matches[index][0])}</button>`).join('')}
      </div></fieldset>${picked ? `<label class="field">Replace “${safe(picked[0])}” with
        <input name="replacement" type="text" placeholder="A word or short phrase" maxlength="${maxReplacementLength}" required autocomplete="off" aria-describedby="room-error">
      </label><p class="preview" data-word-preview>${mark(line,picked.index,picked[0].length)}</p>` : ''}`;
    editor.closest('form').querySelector('[type="submit"]').disabled = !picked || state.pressCabinet;
    if (picked) editor.querySelector('[name="replacement"]').focus();
    else if (state.pressCabinet) editor.querySelector('legend').focus();
  }

  function entryText(entry) {
    let line;
    if (entry.changes) {
      let cursor = 0;
      line = entry.changes.map(([start,length]) => {
        const part = safe(entry.text.slice(cursor,start)) + '<mark>' + safe(entry.text.slice(start,start+length)) + '</mark>';
        cursor = start + length;
        return part;
      }).join('') + safe(entry.text.slice(cursor));
    } else {
      line = entry.change ? mark(entry.text,entry.change[0],entry.change[1]) : safe(entry.text);
    }
    return `${entry.label ? `<strong>${safe(entry.label)}</strong>` : ''}<span>${line}</span>`;
  }

  function voting(s) {
    if (s.me.voted) return box('Vote locked', (s.plotReadAloud ? plotVoteSummary(s) : pressOwnSolution(s)) +
      '<p class="helper">The results will appear here when voting ends.</p><p class="room-count" data-progress></p>');
    if (s.plotReadAloud) return plotBallot(s);
    const list = s.entries.map(entry => {
      if (entry.own) return '';
      const text = `<span class="letter">${entry.letter}</span><span class="ballot-line">${entryText(entry)}</span>`;
      return `<label class="choice">
        <input name="choice" type="radio" required value="${safe(entry.id)}">${text}</label>`;
    }).join('');
    return `<section class="panel"><form class="stack" data-room-form="vote">
      <h2>Which entry is funniest?</h2>${pressOwnSolution(s) || '<p class="helper">Your entry is hidden on this ballot.</p>'}
      <div class="choice-list">${list}</div><button class="button" type="submit">Cast my vote →</button>
    </form></section>`;
  }

  function reading(s) {
    const {index,count,text,active} = s.reading;
    const instructions = s.me === null ? '' : s.remote
      ? active ? 'Give everyone time to read before moving on.' : 'The round leader will move on when everyone has had time to read.'
      : 'Read this response out loud.';
    return `<section class="panel stack" data-reader>
      <h2 tabindex="-1">Response ${index + 1} of ${count}</h2>
      ${instructions ? `<p class="helper">${instructions}</p>` : ''}
      <p class="story-line plot-draft">${safe(text)}</p>
      ${active ? `<div class="row">
        ${index ? '<button class="button secondary" type="button" data-control="read-back">BACK</button>' : ''}
        ${index + 1 < count ? actionButton('NEXT','read-next') : actionButton('VOTE','open-ballot')}
      </div>` : ''}
    </section>`;
  }

  function plotBallot(s, picked) {
    if (picked) {
      const players = s.players.filter(player => player.id !== s.me.id);
      return `<section class="panel stack" data-plot-ballot>
        <h2 tabindex="-1">Who wrote it?</h2>
        <p class="story-line"><strong>Response ${picked.letter}</strong><br>${safe(picked.text)}</p>
        <div class="choice-list">${players.map(player => `<button class="button" type="button"
          data-control="plot-guess" data-choice="${safe(picked.id)}" data-player="${safe(player.id)}">${safe(player.name)}</button>`).join('')}</div>
        <div><button class="button secondary" type="button" data-control="plot-ballot-back">BACK</button></div>
      </section>`;
    }
    return `<section class="panel stack" data-plot-ballot>
      <h2 tabindex="-1">Which response is funniest?</h2>
      <ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
        <strong>Response ${entry.letter}${entry.own ? ' · Your response' : ''}</strong>
        <p class="story-line">${safe(entry.text)}</p>
        <div>${actionButton('FUNNIEST','plot-funniest',`data-choice="${safe(entry.id)}" aria-label="FUNNIEST, response ${entry.letter}" ${entry.own ? 'disabled' : ''}`)}</div>
      </li>`).join('')}</ol>
    </section>`;
  }

  function showPlotBallot(choice) {
    const picked = state.entries.find(entry => entry.id === choice && !entry.own);
    root.querySelector('[data-plot-ballot]').outerHTML = plotBallot(state,picked);
    root.querySelector('[data-plot-ballot] h2').focus();
  }

  function plotVoteSummary(s) {
    const picked = s.entries.find(entry => entry.id === s.me.plotVote?.choice);
    if (!picked) return '';
    const {guessedAuthor} = s.me.plotVote;
    const authorGuess = s.me.authorGuess;
    return `<div class="role-note stack" data-plot-vote-summary>
      <h3>You picked Response ${safe(picked.letter)}</h3>
      <p class="story-line plot-draft">${entryText(picked)}</p>
      ${guessedAuthor ? `<p>Your author guess was <strong>${safe(guessedAuthor)}</strong>.</p>` : ''}
      ${authorGuess ? `<p>${authorGuess.correct ? 'You got it! ' : ''}<strong>${safe(authorGuess.author)}</strong> wrote the response you picked.</p>` : ''}
    </div>`;
  }

  function results(s) {
    const winner = s.entries.find(entry => entry.id === s.result.winner);
    const title = s.phase === 'final' ? 'Final standings' : winner
      ? safe(winner.author) + (s.plotReadAloud ? ' wrote the funniest response' : ' wins the round') : 'No winner this round';
    const winningResponse = s.plotReadAloud && winner ? `<div class="stack">
      ${s.phase === 'final' ? `<p><strong>${safe(winner.author)}</strong> wrote the funniest response this round.</p>` : ''}
      <p class="story-line plot-draft">${entryText(winner)}</p>
    </div>` : '';
    const revealSound = winningResponse && roomAudio?.state !== 'running'
      ? actionButton('Play reveal sound','plot-reveal-sound') : '';
    const clue = s.result.culprit ? `<div class="role-note"><strong>Who actually did it?</strong> ${safe(s.result.culprit)}.<br>${safe(s.scene.reveal)}</div>` : '';
    const score = `<table class="scores"><caption>Scoreboard</caption><thead><tr><th scope="col">Player</th><th scope="col">${s.plotReadAloud ? 'Total points' : 'Comedy points'}</th>
      ${s.game === 'admit' ? '<th scope="col">Culprits found</th>' : ''}</tr></thead><tbody>
      ${[...s.players].sort((a,b) => b.points-a.points || b.deductions-a.deductions).map(player => `<tr><th scope="row">${safe(player.name)}</th>
        <td>${player.points}</td>${s.game === 'admit' ? `<td>${player.deductions}</td>` : ''}</tr>`).join('')}
    </tbody></table>`;
    const entries = s.phase === 'result' && !s.plotReadAloud ? `<ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
      <div class="entry-meta"><strong>${entry.letter} · ${safe(entry.author)}</strong><span>${entry.votes} ${entry.votes === 1 ? 'vote' : 'votes'}</span></div>
      <div class="ballot-line">${entryText(entry)}</div></li>`).join('')}</ol>` : '';
    const save = s.game === 'plot' && s.phase === 'final' ? actionButton('Save story','save') : '';
    const again = s.phase === 'final' && dataGame in definitions ? actionButton('Create a new room','new-room') : '';
    const standings = s.champion
      ? `<p class="role-note"><strong>${safe(s.champion)} wins Lost the Plot!</strong></p>`
      : s.next === 'sudden-death' ? '<p class="role-note">First place is tied. Keep playing until someone takes the lead.</p>' : '';
    const roundPoints = s.result.points?.[s.me.id];
    const myScore = s.players.find(player => player.id === s.me.id).points;
    const earned = roundPoints ? `<div class="role-note">
      <p><strong>Your score · ${myScore} ${myScore === 1 ? 'point' : 'points'}</strong><br>
        This round · ${roundPoints.funniest} from funniest votes · ${roundPoints.guess} from your guess
        ${roundPoints.writeInBonus ? ' · ' + roundPoints.writeInBonus + ' write-in bonus' : ''}</p>
    </div>` : '';
    const readyLabel = s.next === 'sudden-death' ? 'READY for SUDDEN DEATH' : 'READY for ROUND ' + (s.round + 1);
    const ready = s.plotReadAloud && s.phase === 'result' ? `<div class="stack">
      ${s.me.roundReady ? '<p>Waiting for the other players…</p>' : actionButton(readyLabel,'ready')}
      <p class="helper" data-round-ready></p>
    </div>` : '';
    return box(title, winningResponse + revealSound + standings + earned + plotVoteSummary(s) + ready + clue + entries + score + save + again);
  }

  function admitPlayers(s, action) {
    return `<div class="choice-list">${s.players.map(player => `<button class="button secondary admit-pick"
      type="button" data-control="${action}" data-player="${safe(player.id)}">
      ${safe(player.name)}${player.id === s.me.id ? ' (you)' : ''}
    </button>`).join('')}</div>`;
  }

  const admitCount = label => `<p class="helper" data-admit-count="${label}"></p>`;
  const admitContinue = (s,label) => s.admit.ready
    ? '<p>Waiting for the other players…</p>' + admitCount('ready')
    : actionButton(label,'admit-ready') + admitCount('ready');

  function admitScreen(s) {
    const {clue,canRead,story,question,choice,prompt,prediction} = s.admit;
    const backToStory = canRead && clue === 0
      ? '<button class="button secondary" type="button" data-control="admit-back-to-story">Back to story</button>' : '';
    switch (s.phase) {
      case 'admit-story':
        if (canRead || s.remote) return box(safe(story.title), `<p class="eyebrow">${safe(story.place)}${s.remote ? '' : ' · Read aloud'}</p>
          <div class="stack">${story.report.split('\n\n').map(paragraph => `<p class="story-line">${safe(paragraph)}</p>`).join('')}</div>
          ${canRead ? actionButton('Show the Clues','admit-open') : `<p class="helper">${safe(s.admit.reader)} will open the clues.</p>`}`);
        return box('Listen to the clues',`<p>${safe(s.admit.reader)} is reading the case aloud.</p>`);
      case 'admit-clue-ready':
        if (canRead) return box('Everyone has voted',actionButton('CLUE #' + (clue + 2),'admit-open') + backToStory);
        return box(s.remote ? 'Everyone has voted' : 'Listen to the clues',`<p>${safe(s.admit.reader)} will open the next clue.</p>`);
      case 'admit-vote':
        return box('Question #' + (clue + 1), `<p class="role-note">${safe(question[1])}</p><h3>${safe(question[2])}</h3>
          ${choice ? '<p>Vote locked.</p>' : admitPlayers(s,'admit-pick')}${admitCount('voted')}${backToStory}`);
      case 'admit-accusation':
        if (prediction) {
          const player = s.players.find(({id}) => id === prediction);
          return box('Accusation submitted', `<p>You picked <strong>${safe(player.name)}</strong>.</p>
            ${actionButton('UNDO','admit-undo','aria-label="Undo your accusation"')}${admitCount('accused')}`);
        }
        return box('Solve the Crime', `<p>${safe(prompt)}</p>${admitAccusationOpen
          ? admitPlayers(s,'admit-accuse') : actionButton('ACCUSATION','admit-show-accusation')}${admitCount('accused')}`);
      case 'admit-reveal': {
        const players = [...s.players].sort((a,b) => s.admit.tallies[b.id] - s.admit.tallies[a.id]);
        const label = clue === 2 ? 'SHOW THE CULPRIT!' : 'Next result';
        return box('Clue #' + (clue + 1) + ' results', `<h3>${safe(question[0])}</h3>
          <p>${safe(question[2])}</p>
          <ol class="room-entries">${players.map(({id,name}) => {
            const votes = s.admit.tallies[id];
            return `<li class="room-result entry-meta"><strong>${safe(name)}</strong>
              <span>${votes} ${votes === 1 ? 'vote' : 'votes'}${s.admit.leaders.includes(id) ? ' · Most votes' : ''}</span></li>`;
          }).join('')}</ol>
          ${admitContinue(s,label)}
          ${clue === 0 && roomAudio?.state !== 'running' ? '<button class="button secondary" type="button" data-control="admit-sound">Play reveal sound</button>' : ''}`);
      }
      case 'result': return admitResults(s);
      case 'final': return admitFinal(s);
    }
  }

  function admitResults(s) {
    const {culpritId,tallies,correct,scores,tied} = s.result;
    const culprit = s.admit.culpritName ?? s.players.find(player => player.id === culpritId)?.name;
    const prediction = s.admit.predictionName ?? s.players.find(player => player.id === s.admit.prediction)?.name;
    const {questionPoints,culpritPoints} = scores[s.me.id];
    const correctNames = s.players.filter(player => correct.includes(player.id)).map(player => player.name);
    const players = s.players.map(player => ({
      ...player,
      score: scores[player.id].questionPoints + scores[player.id].culpritPoints,
      total: tallies[player.id].reduce((sum,count) => sum + count,0)
    })).sort((a,b) => b.score - a.score);
    const culpritTotal = tallies[culpritId].reduce((sum,count) => sum + count,0);
    return box(safe(culprit + ' ' + (s.admit.culpritReveal ?? 'is the culprit')), `<div class="role-note stack">
      <p>${culpritTotal} accusations across all three clues.</p>
      ${tied ? '<p>A draw among the tied players decided the culprit.</p>' : ''}
      <p><strong>Your score · ${questionPoints + culpritPoints} of 6 points</strong><br>
        ${questionPoints} of 3 for the questions · ${culpritPoints} of 3 for the culprit</p>
      ${prediction ? `<p>You picked <strong>${safe(prediction)}</strong>.${culpritPoints ? ' +3 points' : ''}</p>` : ''}
      <p><strong>Correct predictions</strong><br>${correctNames.length ? safe(correctNames.join(', ')) : 'Nobody guessed correctly.'}</p>
    </div>
    <h3>Points this round</h3>
    <ol class="room-entries">${players.map(player => `<li class="room-result">
      <div class="entry-meta"><strong>${safe(player.name)}</strong>
        <span>${player.score} ${player.score === 1 ? 'point' : 'points'}</span></div>
      <p class="helper">${player.total} ${player.total === 1 ? 'accusation' : 'accusations'}</p>
    </li>`).join('')}</ol>${admitContinue(s,s.round < s.rounds ? 'NEXT PLOT' : 'MASTER DETECTIVE')}`);
  }

  function admitFinal(s) {
    const champion = s.players.find(({id}) => id === s.admit.champion);
    const players = [...s.players].sort((a,b) => b.points-a.points || Number(b.id===champion.id)-Number(a.id===champion.id));
    const again = dataGame in definitions ? actionButton('Create a new room','new-room') : '';
    const accused = s.admit.mostAccused;
    const accusationSummary = accused ? `<div class="role-note stack"><h3>Most accused</h3>
      <p><strong>${accused.names.map(safe).join(', ')}</strong> · ${accused.count} ${accused.count === 1 ? 'accusation' : 'accusations'}${accused.names.length > 1 ? ' each' : ''}</p>
      ${accused.rounds < s.rounds ? `<p class="helper">Accusation totals cover ${accused.rounds} of ${s.rounds} rounds.</p>` : ''}
    </div>` : '';
    return box(safe(champion.name) + ' is the Master Detective', `<p>${champion.points} points across ${s.rounds} rounds.</p>
      ${s.admit.finalTie ? '<p>A draw settled the tie for first place.</p>' : ''}
      ${accusationSummary}
      <ol class="room-entries">${players.map(({name,points}) => `<li class="room-result entry-meta">
        <strong>${safe(name)}</strong><span>${points} ${points === 1 ? 'point' : 'points'}</span></li>`).join('')}</ol>${again}`);
  }

  const pressCount = label => `<p class="helper" data-press-count="${label}"></p>`;

  function pressOwnSolution(s) {
    return s.me.pressSubmission ? `<div class="role-note stack" data-press-submission>
      <h3>Your solution</h3><p class="story-line">${entryText(s.me.pressSubmission)}</p></div>` : '';
  }

  function pressEntries(s, voting) {
    return `<ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
      <strong>Solution ${entry.letter}${entry.own ? ' · Yours' : ''}</strong>
      <div class="ballot-line">${entryText(entry)}</div>
      ${voting && !entry.own ? `<div>${actionButton('Winner','press-vote',
        `data-choice="${safe(entry.id)}" aria-label="Winner, solution ${entry.letter}"`)}</div>` : ''}
    </li>`).join('')}</ol>`;
  }

  function pressScreen(s) {
    const {canRead,story,reader,reactions,ready,champion,finalTie} = s.press;
    switch (s.phase) {
      case 'press-story':
        return canRead || s.remote ? box(safe(story.title), `<p class="eyebrow">${safe(story.place)}${s.remote ? '' : ' · Read aloud'}</p>
          <p><strong>${safe(story.president)}</strong><br>${safe(story.country)}</p>
          <div class="stack">${story.report.split('\n\n').map(paragraph => `<p class="story-line">${safe(paragraph)}</p>`).join('')}</div>
          ${canRead ? actionButton('Solve This Crisis','press-open') : `<p class="helper">${safe(reader)} will open the solutions.</p>`}`)
          : box('Listen to the crisis',`<p>${safe(reader)} is reading the story aloud.</p>`);
      case 'press-write':
        return s.me.submitted ? box('Mission accomplished',pressOwnSolution(s) + `<p>Waiting for the other solutions.</p>${pressCount('submitted')}`)
          : pressForm(reactions,true);
      case 'press-read':
        if (s.remote) return box('Read the solutions',pressEntries(s,false) + (canRead
          ? actionButton('Cabinet Input','press-cabinet') : `<p class="helper">${safe(reader)} will open the vote.</p>`));
        return canRead ? box('Read every solution aloud',pressEntries(s,false) + actionButton('Cabinet Input','press-cabinet'))
          : box('Listen to the solutions',pressOwnSolution(s) + `<p>${safe(reader)} will read everyone’s solution aloud.</p>`);
      case 'press-vote':
      case 'press-reader-vote':
        if (canRead && s.phase === 'press-vote' && !s.press.voteTogether) return box('The cabinet is voting',pressOwnSolution(s) + pressCount('voted'));
        if (!canRead && s.phase === 'press-reader-vote') return box(s.remote ? 'The round leader is voting' : 'The reader is voting',
          pressOwnSolution(s) + `<p>${safe(reader)} gets the last vote.</p>`);
        if (s.me.voted) return box('Vote locked',pressOwnSolution(s) + pressCount('voted'));
        return box('Vote for the best solution',pressEntries(s,true));
      case 'result': {
        const entries = [...s.entries].sort((a,b) => b.votes-a.votes);
        const myPoints = entries.find(entry => entry.own).votes;
        const next = s.round < s.rounds ? 'NEXT CRISIS' : 'HAIL TO THE CHIEF';
        return box('Crisis results',`<p class="role-note">You earned <strong>${myPoints}</strong> ${myPoints === 1 ? 'point' : 'points'}.</p>
          <ol class="room-entries">${entries.map(entry => `<li class="room-result">
            <div class="entry-meta"><strong>${safe(entry.author)}</strong>
              <span>${entry.votes} ${entry.votes === 1 ? 'vote · 1 point' : 'votes · ' + entry.votes + ' points'}</span></div>
            <div class="ballot-line">${entryText(entry)}</div>
          </li>`).join('')}</ol>
          ${ready ? '<p>Waiting for the other players…</p>' : actionButton(next,'press-ready')}${pressCount('ready')}
          ${roomAudio?.state !== 'running' ? '<button class="button secondary" type="button" data-control="press-sound">Play result sound</button>' : ''}`);
      }
      case 'final': {
        const winner = s.players.find(player => player.id === champion);
        const players = [...s.players].sort((a,b) => b.points-a.points || Number(b.id===champion)-Number(a.id===champion));
        return box(safe(winner.name) + ' wins Not My President',`<p>${winner.points} points across ${s.rounds} rounds.</p>
          ${finalTie ? '<p>A draw settled the tie for first place.</p>' : ''}
          <ol class="room-entries">${players.map(player=>`<li class="room-result entry-meta">
            <strong>${safe(player.name)}</strong><span>${player.points} ${player.points === 1 ? 'point' : 'points'}</span>
          </li>`).join('')}</ol>
          <button class="button secondary" type="button" data-control="press-music">Play Hail to the Chief</button>
          ${dataGame in definitions ? actionButton('Create a new room','new-room') : ''}`);
      }
    }
  }

  const pitchLabels = ['Audience','Campaign','Slogan'];
  const pitchQuestions = ['Who are you selling it to?','How will you promote it?','What’s your slogan?'];
  const pitchCount = label => `<p class="helper" data-pitch-count="${label}"></p>`;

  function pitchParts(parts) {
    return `<dl class="pitch-parts">${parts.map((part,index) => `<div><dt>${pitchLabels[index]}</dt>
      <dd>${safe(part)}</dd></div>`).join('')}</dl>`;
  }

  function productBrief({title,report}, full = false) {
    const story = report.split('\n\n').map(paragraph => `<p>${safe(paragraph)}</p>`).join('');
    return `<section class="panel stack pitch-brief"><p class="eyebrow">Product brief</p><h2>${safe(title)}</h2>
      ${full ? story : `<details><summary>Read the brief</summary><div class="stack">${story}</div></details>`}</section>`;
  }

  function pitchBuilder(s) {
    const {step,choices,writeIns} = pitchDraft;
    const last = step === pitchLabels.length - 1;
    const custom = choices[step] === 'custom';
    const options = s.pitch.options[step];
    const label = pitchLabels[step].toLowerCase();
    return `<section class="panel stack" data-pitch-builder>
      <h2 tabindex="-1">${pitchLabels[step]} <small>${step + 1} of ${pitchLabels.length}</small></h2>
      ${step ? pitchParts(choices.slice(0,step).map((choice,index) => choice === 'custom'
        ? writeIns[index] : s.pitch.options[index][Number(choice)])) : ''}
      <form class="stack" data-room-form="pitch-step"><fieldset>
        <legend>${pitchQuestions[step]}</legend><div class="choice-list">
        ${options.map((choice,index) => `<label class="choice"><input type="radio" name="pitchChoice" value="${index}" required ${choices[step] === String(index) ? 'checked' : ''}>
          <span>${safe(choice)}</span></label>`).join('')}
        <label class="choice"><input type="radio" name="pitchChoice" value="custom" required ${custom ? 'checked' : ''}>
          <span>Write my own ${label} <small class="helper">· +1 point</small></span></label>
      </div></fieldset>
      <label class="field" data-pitch-custom ${custom ? '' : 'hidden'}>Your ${label}
        <input name="pitchWriteIn" maxlength="120" value="${safe(writeIns[step])}" ${custom ? 'required' : 'disabled'}></label>
      <div class="row">${step ? '<button class="button secondary" type="button" data-control="pitch-back">Back</button>' : ''}
        <button class="button" type="submit">${last ? 'Submit pitch' : 'Next'}</button></div></form>
    </section>`;
  }

  function changePitchStep(step) {
    error('');
    pitchDraft.step = step;
    root.querySelector('[data-pitch-builder]').outerHTML = pitchBuilder(state);
    root.querySelector('[data-pitch-builder] h2').focus();
  }

  function pitchScreen(s) {
    const {product,reader,canRead,ready,champion,finalTie} = s.pitch;
    const brief = product ? productBrief(product,s.phase === 'pitch-brief' || (s.remote && s.phase === 'pitch-write' && !s.me.submitted)) : '';
    switch (s.phase) {
      case 'pitch-brief':
        if (!canRead) return box('Listen to the product brief',`<p>${safe(reader)} is in the hotseat and will read the brief.</p>`);
        return brief + `<div class="stack"><p>You’re in the hotseat. Read the brief to the group.</p>${actionButton('Build your pitch','pitch-open')}</div>`;
      case 'pitch-write':
        return brief + (s.me.submitted ? box('Pitch submitted',pitchCount('submitted')) : pitchBuilder(s));
      case 'pitch-read':
      case 'pitch-vote': {
        const voting = s.phase === 'pitch-vote';
        if (!voting && !canRead) return brief + box('Listen to the pitches',`<p>${safe(reader)} will read every ad plan aloud.</p>`);
        if (voting && s.me.voted) return brief + box('Vote locked',pitchCount('voted'));
        const cards = `<ol class="room-entries">${s.entries.map(({id,letter,text,own}) => `<li class="room-result">
          <strong>Pitch ${letter}${voting && own ? ' · Yours' : ''}</strong>${pitchParts(text.split('\n'))}
          ${voting && !own ? actionButton('Funniest','pitch-vote',`data-choice="${safe(id)}" aria-label="Funniest, pitch ${letter}"`) : ''}
        </li>`).join('')}</ol>`;
        const title = voting ? 'Which pitch is funniest?' : 'Read every ad plan aloud';
        const hotseat = '<p>You’re in the hotseat. Read every plan, including yours, then open voting.</p>';
        return brief + box(title,voting ? cards : hotseat + cards + actionButton('Open voting','pitch-ballot'));
      }
      case 'result': {
        const entries = [...s.entries].sort((a,b) => b.votes - a.votes);
        const highest = entries[0].votes;
        const award = entries[1].votes === highest ? 'Tied for funniest' : 'Funniest pitch';
        const own = entries.find(entry => entry.own);
        const points = own.votes + own.customEntries;
        const next = s.round === s.rounds ? 'Final scores' : 'Next product';
        return brief + box('Pitch results', `<p>You earned <strong>${points}</strong> ${points === 1 ? 'point' : 'points'}.</p>
          <ol class="room-entries">${entries.map(({author,text,votes,customEntries}) => `<li class="room-result">
            ${votes === highest ? `<p class="eyebrow">${award}</p>` : ''}
            <div class="entry-meta"><strong>${safe(author)}</strong><span>${votes + customEntries} ${votes + customEntries === 1 ? 'point' : 'points'}</span></div>
            <p class="helper">${votes} ${votes === 1 ? 'vote' : 'votes'} · ${customEntries} ${customEntries === 1 ? 'write-in' : 'write-ins'}</p>
            ${pitchParts(text.split('\n'))}</li>`).join('')}</ol>
          ${ready ? '<p>Waiting for the other players…</p>' : actionButton(next,'pitch-ready')}${pitchCount('ready')}`);
      }
      case 'final': {
        const players = [...s.players].sort((a,b) => b.points - a.points || Number(b.id === champion) - Number(a.id === champion));
        return box(safe(players[0].name) + ' wins ' + safe(s.title), `<p>${players[0].points} points in ${s.rounds} rounds.</p>
          ${finalTie ? '<p>A draw settled first place.</p>' : ''}
          <ol class="room-entries">${players.map(({name,points}) => `<li class="room-result entry-meta">
            <strong>${safe(name)}</strong><span>${points} ${points === 1 ? 'point' : 'points'}</span></li>`).join('')}</ol>
          ${dataGame in definitions ? actionButton('Create a new room','new-room') : ''}`);
      }
    }
  }

  function tvBrief(s) {
    if (s.game === 'plot') return scenePanel(s);
    const story = s.admit?.story ?? s.press?.story ?? s.pitch?.product ?? s.scene;
    if (!story) return '';
    return `<section class="brief stack">
      ${story.place ? `<p class="eyebrow">${safe(story.place)}</p>` : ''}
      <h2>${safe(story.title)}</h2>
      ${story.president ? `<p><strong>${safe(story.president)}</strong> · ${safe(story.country)}</p>` : ''}
      <p class="story-line">${safe(story.report)}</p>
    </section>`;
  }

  function tvTally(players, points, unit) {
    return `<ol class="room-entries tv-tally">${[...players].sort((a,b)=>points(b)-points(a)).map(player => {
      const count = points(player);
      return `<li class="room-result entry-meta"><strong>${safe(player.name)}</strong><span>${count} ${unit}${count === 1 ? '' : 's'}</span></li>`;
    }).join('')}</ol>`;
  }

  function tvEntries(s, title, kind, intro = '') {
    const revealed = ['result','final'].includes(s.phase);
    const entries = revealed ? [...s.entries].sort((a,b)=>b.votes-a.votes) : s.entries;
    return box(title,intro + `<ol class="room-entries tv-entries">${entries.map(entry => {
      const label = revealed ? safe(entry.author) : kind + ' ' + entry.letter;
      const winner = s.game === 'plot' && entry.id === s.result?.winner;
      const pitchPoints = s.game === 'pitch' && revealed ? ` · ${entry.votes + entry.customEntries} points` : '';
      const count = revealed ? `<span>${entry.votes} ${entry.votes === 1 ? 'vote' : 'votes'}${pitchPoints}</span>` : '';
      return `<li class="room-result"><div class="entry-meta"><strong>${label}${winner ? ' · Funniest response' : ''}</strong>${count}</div>
        ${s.game === 'pitch' ? pitchParts(entry.text.split('\n')) : `<div class="ballot-line">${entryText(entry)}</div>`}</li>`;
    }).join('')}</ol>`);
  }

  function tvAdmit(s) {
    const {clue,question,count,reader,prompt,tallies,culpritName,culpritReveal} = s.admit;
    switch (s.phase) {
      case 'admit-story': return box('The case',`<p>${safe(reader)} will open the clues.</p>`);
      case 'admit-vote':
      case 'admit-clue-ready': {
        const progress = s.phase === 'admit-vote' ? `${count} of ${s.players.length} voted` : `${safe(reader)} will open the next clue.`;
        return box('Clue ' + (clue + 1),`<p>${safe(question[1])}</p><h3>${safe(question[2])}</h3><p class="helper">${progress}</p>`);
      }
      case 'admit-accusation': return box('Solve the Crime',`<p>${safe(prompt)}</p><p class="helper">${count} of ${s.players.length} accusations submitted</p>`);
      case 'admit-reveal': return box('Clue ' + (clue + 1) + ' results',
        `<h3>${safe(question[2])}</h3>` + tvTally(s.players,player=>tallies[player.id],'vote'));
      case 'result': {
        const culprit = culpritName ?? s.players.find(player=>player.id === s.result.culpritId)?.name;
        const correct = s.players.filter(player=>s.result.correct.includes(player.id)).map(player=>safe(player.name));
        return box(safe(culprit + ' ' + (culpritReveal ?? 'is the culprit')),
          `<p><strong>Correct predictions</strong><br>${correct.length ? correct.join(', ') : 'Nobody guessed correctly.'}</p>
          <h3>Points this round</h3>` + tvTally(s.players,({id})=>s.result.scores[id].questionPoints + s.result.scores[id].culpritPoints,'point'));
      }
    }
  }

  function tvProgress(s) {
    if (s.phase === 'lobby') return box('Players',`<ul class="room-roster">${s.players.map(player=>`<li>${safe(player.name)}</li>`).join('')}</ul>
      <p class="helper">Waiting for the game master to start.</p>`);
    if (s.phase === 'final') {
      const winner = s.players.find(player=>player.id === (s.admit?.champion ?? s.press?.champion ?? s.pitch?.champion));
      const champion = s.champion ?? winner?.name;
      const title = champion ? safe(champion) + (s.admit ? ' is the Master Detective' : ' wins!') : 'Final standings';
      const accused = s.admit?.mostAccused;
      const summary = accused ? `<p><strong>Most accused</strong> · ${accused.names.map(safe).join(', ')} · ${accused.count}</p>` : '';
      const scores = box(title,tvTally(s.players,player=>player.points,'point') + summary);
      return s.game === 'plot' ? scores + tvEntries(s,'Last round results','Response') : scores;
    }
    if (s.admit) return tvAdmit(s);
    if (s.reading) return reading(s);
    const kind = s.game === 'pitch' ? 'Pitch' : s.game === 'press' ? 'Solution' : 'Response';
    if (s.phase === 'result') return tvEntries(s,'Round results',kind, tvTally(s.players,player=>player.points,'point'));
    if (s.phase.endsWith('-story') || s.phase === 'pitch-brief') {
      const reader = s.press?.reader ?? s.pitch?.reader;
      return box('Round briefing',`<p>${safe(reader)} is reading to the room.</p>`);
    }
    if (s.phase.endsWith('write')) return box('Players are writing',`<p class="room-count">${s.ready} of ${s.players.length} submitted</p>`);
    if (s.phase.endsWith('vote')) {
      return tvEntries(s,'Voting is open',kind,`<p class="room-count">${s.voted} of ${s.players.length} voted</p>`);
    }
    return tvEntries(s,'Read the ' + kind.toLowerCase() + 's',kind);
  }

  function renderTV(next) {
    const key = JSON.stringify(next);
    if (key === displayed) return;
    const stageChanged = state?.phase !== next.phase || state?.round !== next.round || state?.admit?.clue !== next.admit?.clue
      || state?.reading?.index !== next.reading?.index;
    state = next;
    displayed = key;
    document.body.dataset.game = next.game;
    const round = next.suddenDeath ? 'Sudden death' : `Round ${next.round} of ${next.rounds}`;
    const label = next.phase === 'lobby' ? 'Lobby' : next.phase === 'final' ? 'Final standings' : round;
    const showBrief = !['lobby','final'].includes(next.phase) && (next.game === 'plot' || next.phase.endsWith('-story')
      || next.phase === 'pitch-brief' || next.phase.endsWith('write'));
    const brief = showBrief ? tvBrief(next) : '';
    const smallList = next.entries.length <= 3;
    const layout = brief && smallList ? 'tv-stage round-grid' : 'tv-stage stack';
    root.innerHTML = `${heading('TV view · ' + label,next.title)}
      <div class="${layout}">${brief}<div class="stack">${tvProgress(next)}</div></div>
      <p class="error room-error" id="room-error" role="alert" hidden></p>`;
    if (stageChanged) window.scrollTo(0,0);
  }

  function updateProgress(s) {
    updateUndoCountdown();
    const clock = root.querySelector('[data-clock]');
    if (clock && s.timeLeft !== null) clock.textContent = Math.floor(s.timeLeft/60) + ':' + String(s.timeLeft%60).padStart(2,'0');
    for (const progress of root.querySelectorAll('[data-progress]')) {
      progress.textContent = s.phase === 'write'
        ? s.ready + ' of ' + s.players.length + ' submitted'
        : s.voted + ' of ' + s.players.length + ' voted';
    }
    const ready = root.querySelector('[data-round-ready]');
    if (ready) ready.textContent = s.readyForRound + ' of ' + s.players.length + ' ready';
    const admitProgress = root.querySelector('[data-admit-count]');
    if (admitProgress) admitProgress.textContent = s.admit.count + ' of ' + s.players.length + ' ' + admitProgress.dataset.admitCount;
    const pressProgress = root.querySelector('[data-press-count]');
    if (pressProgress) {
      const label = pressProgress.dataset.pressCount;
      const count = {submitted:s.ready,voted:s.voted,ready:s.press.readyCount}[label];
      const total = s.players.length - (label === 'voted' && !s.press.voteTogether ? 1 : 0);
      pressProgress.textContent = count + ' of ' + total + ' ' + label;
    }
    const pitchProgress = root.querySelector('[data-pitch-count]');
    if (pitchProgress) {
      const label = pitchProgress.dataset.pitchCount;
      const count = {submitted:s.ready,voted:s.voted,ready:s.pitch.readyCount}[label];
      pitchProgress.textContent = count + ' of ' + s.players.length + ' ' + label;
    }
    const advance = root.querySelector('[data-min-ready]');
    if (advance) advance.disabled = s.ready < 2 || pending;
  }

  function updateUndoCountdown() {
    const status = root.querySelector('[data-plot-undo-status]');
    if (!status) return;
    const undo = root.querySelector('[data-control="plot-undo"]');
    const seconds = Math.max(0,Math.ceil((plotUndoEndsAt - performance.now()) / 1000));
    if (undo) {
      undo.hidden = !seconds;
      const label = `Undo · ${seconds}s`;
      if (undo.textContent !== label) undo.textContent = label;
    }
    const message = seconds ? 'You can undo your response until the countdown ends or everyone submits.'
      : 'Undo is closed. The reader starts when everyone has submitted.';
    if (status.textContent !== message) status.textContent = message;
  }

  async function enableRoomAudio() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      roomAudio ??= new Audio();
      if (roomAudio.state !== 'running') await roomAudio.resume();
    } catch { /* The visual reveal remains available. */ }
  }

  function playCue(frequencies) {
    if (roomAudio?.state !== 'running') return;
    frequencies.forEach((frequency,index) => {
      const start = roomAudio.currentTime + index * .145;
      const note = roomAudio.createOscillator();
      const volume = roomAudio.createGain();
      note.type = 'triangle';
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(.001,start);
      volume.gain.exponentialRampToValueAtTime(.20,start + .02);
      volume.gain.exponentialRampToValueAtTime(.001,start + .17);
      note.connect(volume).connect(roomAudio.destination);
      note.start(start);
      note.stop(start + .18);
    });
  }

  function stopPlotWaitMusic() {
    plotWaitSource?.stop();
    plotWaitSource = null;
  }

  function loadPlotSound(filename) {
    return fetch(new URL(filename,import.meta.url))
      .then(response => response.ok ? response.arrayBuffer() : null)
      .then(bytes => bytes ? roomAudio.decodeAudioData(bytes) : null)
      .catch(() => null);
  }

  function playPlotSound(buffer, loop = false) {
    const source = roomAudio.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(roomAudio.destination);
    source.onended = () => source.disconnect();
    source.start();
    return source;
  }

  async function syncPlotWaitMusic() {
    const canPlay = () => state?.plotReadAloud && state.phase === 'write' && state.me.submitted &&
      !plotWaitMuted && !document.hidden && roomAudio?.state === 'running';
    if (!canPlay()) stopPlotWaitMusic();
    else if (!plotWaitSource) {
      plotWaitBuffer ??= loadPlotSound('./plot-wait.mp3');
      const buffer = await plotWaitBuffer;
      if (buffer && !plotWaitSource && canPlay()) plotWaitSource = playPlotSound(buffer,true);
    }
    const control = root.querySelector('[data-control="plot-wait-music"]');
    if (control) control.textContent = plotWaitSource ? 'Mute waiting music' : 'Play waiting music';
  }

  function plotRevealKey() {
    if (!state?.plotReadAloud || !['result','final'].includes(state.phase) || !state.result?.winner) return null;
    return `${state.code}:${state.round}:${state.result.winner}`;
  }

  async function syncPlotRevealMusic() {
    const cue = plotRevealKey();
    if (!cue || cue === lastPlotRevealCue || document.hidden || roomAudio?.state !== 'running') return;
    plotRevealBuffer ??= loadPlotSound('./plot-reveal.mp3');
    const buffer = await plotRevealBuffer;
    if (!buffer || cue !== plotRevealKey() || cue === lastPlotRevealCue || document.hidden || roomAudio?.state !== 'running') return;
    playPlotSound(buffer);
    lastPlotRevealCue = cue;
    const control = root.querySelector('[data-control="plot-reveal-sound"]');
    if (control) control.hidden = true;
  }

  function syncPlotSounds() {
    syncPlotWaitMusic();
    syncPlotRevealMusic();
  }

  function loadChiefMusic() {
    if (!roomAudio) return;
    chiefBuffer ??= fetch(new URL('./hail-to-the-chief.mp3',import.meta.url))
      .then(response => {
        if (!response.ok) throw new Error('Music unavailable');
        return response.arrayBuffer();
      })
      .then(bytes => roomAudio.decodeAudioData(bytes))
      .catch(() => { chiefBuffer = null; });
    return chiefBuffer;
  }

  async function enablePressAudio() {
    await enableRoomAudio();
    loadChiefMusic();
  }

  async function playChiefMusic() {
    if (roomAudio?.state !== 'running' || chiefSource) return;
    const gameCode = state.code;
    const buffer = await loadChiefMusic();
    if (!buffer || gameCode !== state?.code || state.phase !== 'final' || chiefSource) return;
    const source = roomAudio.createBufferSource();
    const volume = roomAudio.createGain();
    volume.gain.value = .45;
    source.buffer = buffer;
    source.connect(volume).connect(roomAudio.destination);
    chiefSource = source;
    const control = root.querySelector('[data-control="press-music"]');
    if (control) control.textContent = 'Stop music';
    source.onended = () => {
      if (chiefSource === source) chiefSource = null;
      if (control) control.textContent = 'Play Hail to the Chief';
    };
    source.start();
  }

  function render(next) {
    if (watching) return renderTV(next);
    clearTimeout(setupTimer);
    const submission = next.me.plotSubmission;
    const undoEndsAt = performance.now() + (submission?.undoRemainingMs ?? 0);
    plotUndoEndsAt = submission && submission.id === state?.me.plotSubmission?.id
      ? Math.min(plotUndoEndsAt,undoEndsAt) : undoEndsAt;
    if (state?.code !== next.code || state?.phase !== next.phase || state?.round !== next.round) admitAccusationOpen = false;
    state = next;
    document.body.dataset.game = next.game;
    // Changing modes only replaces screens whose content changes, preserving unfinished drafts.
    const sharedReading = next.remote && ['read','admit-story','admit-clue-ready','press-story','press-read','press-reader-vote','pitch-brief','pitch-read'].includes(next.phase);
    const key = JSON.stringify([next.code,next.phase,next.round,next.revision,next.me?.submitted,next.me?.voted,next.me?.roundReady,
      next.reading?.index,next.admit?.clue,next.admit?.choice,next.admit?.prediction,next.admit?.ready,admitAccusationOpen,next.press?.ready,
      next.pitch?.ready,sharedReading,next.phase === 'lobby' && [next.masterId,next.players]]);
    if (displayed !== key) {
      displayed = key;
      draft = {reaction: null, word: null};
      plotProgress = {step:next.me.plotAnswers ? 0 : -1,answers:next.me.plotAnswers ?? []};
      pitchDraft = {step:0,choices:[],writeIns:[]};
      if (next.phase === 'lobby') {
        root.innerHTML = lobby(next);
        showInvite(root.querySelector('[data-live-invite]'),next.joinUrl,next.title + ' room');
      }
      else if (next.admitGroupVote) {
        const label = next.phase === 'final' ? 'Final standings' : 'Round ' + next.round + ' of ' + next.rounds;
        root.innerHTML = `${heading(label,next.title)}<div class="room-stage">${admitScreen(next)}</div>`;
      }
      else if (next.pressCabinet) {
        const label = next.phase === 'final' ? 'Final standings' : 'Round ' + next.round + ' of ' + next.rounds;
        root.innerHTML = `${heading(label,next.title)}<div class="room-stage">${pressScreen(next)}</div>`;
      }
      else if (next.pitch) {
        const label = next.phase === 'final' ? 'Final standings' : 'Round ' + next.round + ' of ' + next.rounds;
        root.innerHTML = `${heading(label,next.title)}<div class="room-stage stack">${pitchScreen(next)}</div>`;
      }
      else if (next.phase === 'read' && !next.reading.active && !next.remote) {
        root.innerHTML = '<header class="round-top plot-wait"><h1>LOST THE PLOT</h1></header>';
      }
      else {
        const status = {write: 'Writing', read: next.remote ? 'Read along' : 'Read aloud', vote: 'Voting', result: 'Round reveal', final: 'Game over'}[next.phase];
        const countdown = next.timeLeft !== null ? '<strong class="room-clock" data-clock></strong>' : '';
        const label = safe(next.me.name) + ' · ' + status;
        const left = scenePanel(next);
        const right = next.phase === 'write' ? writing(next) : next.phase === 'read' ? reading(next) : next.phase === 'vote' ? voting(next) : results(next);
        const roundLabel = next.suddenDeath ? 'Sudden death' : 'Round ' + next.round + ' of ' + next.rounds;
        const plotTitle = next.plotReadAloud && next.phase !== 'final' ? (next.suddenDeath ? 'Sudden death' : 'Plot #' + next.round) : null;
        root.innerHTML = `${heading(label,plotTitle ?? next.title,plotTitle && !next.plotChapter ? '' : `<p>${roundLabel} ${countdown}</p>`)}
          <div class="round-grid">${left}${right}</div>`;
      }
      const controls = '<div class="room-management" id="room-management"></div>';
      if (next.plotReadAloud || next.pitch || ((next.admitGroupVote || next.pressCabinet) && next.phase !== 'lobby')) root.insertAdjacentHTML('beforeend',controls);
      else root.querySelector('.round-top').insertAdjacentHTML('afterend',controls);
      const header = root.querySelector('.round-top');
      header.insertAdjacentHTML(header.classList.contains('plot-wait') ? 'beforebegin' : 'afterend','<div id="room-play-mode"></div>');
      if (next.removalNotice) header.insertAdjacentHTML('afterend',playerRemovalNotice(next.removalNotice));
      const errorContainer = root.querySelector('#word-editor')?.closest('form') ?? root;
      errorContainer.insertAdjacentHTML('beforeend','<p class="error room-error" id="room-error" role="alert" hidden></p>');
      displayedManagement = null;
      displayedMode = null;
      window.scrollTo(0,0);
    }
    if (next.phase === 'admit-reveal' && next.admit.clue === 0) {
      const cue = next.code + ':' + next.round;
      if (lastAdmitCue !== cue) {
        lastAdmitCue = cue;
        playCue(admitCue);
      }
    }
    if (next.pressCabinet && ['result','final'].includes(next.phase)) {
      const cue = next.code + ':' + next.round + ':' + next.phase;
      if (lastPressCue !== cue) {
        lastPressCue = cue;
        if (next.phase === 'final') playChiefMusic();
        else playCue(pressCue);
      }
    }
    const managementKey = JSON.stringify([next.masterId,next.phase,next.players.length]);
    if (managementKey !== displayedManagement) {
      displayedManagement = managementKey;
      const controls = root.querySelector('#room-management');
      controls.innerHTML = management(next);
      controls.hidden = !controls.hasChildNodes();
    }
    const modeKey = JSON.stringify([next.canManage,next.remote,next.phase,next.players.length,next.watchUrl]);
    if (modeKey !== displayedMode) {
      displayedMode = modeKey;
      const control = root.querySelector('#room-play-mode');
      control.innerHTML = roomSettings(next);
      control.hidden = !control.hasChildNodes();
    }
    updateProgress(next);
    syncPlotSounds();
    updateReleaseNotice(next);
  }

  function fresh() {
    if (watching) {
      document.body.classList.add('tv-view');
      root.innerHTML = heading('PlayAGame.ai','Watch on TV') +
        (token && code ? '<p>Connecting to the game room…</p>' : '<p>Open the TV link shared by the game master.</p>') +
        '<p class="error room-error" id="room-error" role="alert" hidden></p>';
      return;
    }
    clearTimeout(setupTimer);
    stopPlotWaitMusic();
    updateReleaseNotice(null);
    root.innerHTML = (dataGame in definitions ? startPage() : joinPage()) +
      '<p class="error room-error" id="room-error" role="alert" hidden></p>';
    if (!token && dataGame in definitions) loadSetupInvite();
  }

  async function loadSetupInvite() {
    const panel = root.querySelector('[data-setup-invite]');
    if (!panel) return;
    const create = root.querySelector('[data-room-form="create"] button[type="submit"]');
    clearTimeout(setupTimer);
    setupInvite = null;
    create.disabled = true;
    panel.textContent = 'Preparing your invite…';
    try {
      const invite = await reserveInvite(dataGame);
      if (!panel.isConnected) return;
      setupInvite = invite;
      const saved = invite.started && localStorage.getItem(roomKey(invite.room));
      if (saved) {
        code = invite.room;
        token = saved;
        await poll();
        return;
      }
      showInvite(panel,invite.joinUrl,definitions[dataGame][0] + ' room');
      create.disabled = false;
      setupTimer = setTimeout(loadSetupInvite,Math.max(1000,invite.expiresAt-Date.now()-30000));
    } catch (problem) {
      if (!panel.isConnected) return;
      panel.textContent = problem.message + ' ';
      panel.insertAdjacentHTML('beforeend',actionButton('Retry invite','retry-invite'));
    }
  }

  function error(message) {
    const field = root.querySelector('#room-error');
    if (field) {
      field.textContent = message;
      field.hidden = !message;
    }
  }

  async function api(endpoint, data) {
    if (location.protocol === 'file:') throw new Error('Start the room server with python game.py, then open its game URL.');
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(endpoint, {headers, cache:'no-store',signal:AbortSignal.timeout(10000), ...(data ? {method:'POST',body:JSON.stringify(data)} : {})});
    const payload = await response.json().catch(() => null);
    if (!payload) throw new Error('The room server is unavailable. Open the game URL printed by game.py.');
    if (!response.ok) throw Object.assign(new Error(payload.error || 'The game could not complete this action.'), {status:response.status});
    return payload;
  }

  function updateReleaseNotice(snapshot) {
    if (!updateNotice) return;
    updateNotice.hidden = !token;
    const writing = ['write','press-write','pitch-write'].includes(snapshot?.phase) && snapshot.me && !snapshot.me.submitted;
    updateNotice.querySelector('.helper').textContent = writing
      ? 'Submit any draft before reloading so your edits are saved.'
      : 'Reload to get the update and stay in this room.';
  }

  async function checkRoomRelease() {
    if (!loadedRelease || updateNotice || document.hidden || Date.now() < nextReleaseCheck) return;
    nextReleaseCheck = Date.now() + 30000;
    try {
      const response = await fetch('/version.json',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if (!response.ok) return;
      const {version:published} = await response.json();
      if (!token || typeof published !== 'string' || !published || published === loadedRelease) return;
      updateNotice = document.createElement('aside');
      updateNotice.className = 'shell panel room-update';
      updateNotice.setAttribute('aria-label','Game update');
      updateNotice.innerHTML = '<div role="status"><strong>Game update available</strong><p class="helper"></p></div>' +
        '<button type="button" class="button secondary">Reload game</button>';
      updateNotice.querySelector('button').addEventListener('click',() => {
        if (!pending) location.reload();
      });
      updateReleaseNotice(state);
      root.before(updateNotice);
    } catch { /* A version check must never interrupt the game. */ }
  }

  async function poll() {
    if (!token || polling || pending) return;
    polling = true;
    checkRoomRelease();
    const currentVersion = version;
    try {
      const snapshot = await api('/api/' + (watching ? 'watch' : 'state') + '?room=' + encodeURIComponent(code));
      if (currentVersion === version) {
        render(snapshot);
        if (watching) error('');
      }
    } catch (problem) {
      if (currentVersion !== version) return;
      if ([401,404].includes(problem.status) || (watching && problem.status === 400)) {
        if (chiefSource) chiefSource.stop();
        if (!watching) localStorage.removeItem(roomKey(code));
        token = '';
        state = null;
        displayed = null;
        fresh();
        error(problem.message);
      } else {
        error('Reconnecting to the room server…');
      }
    } finally { polling = false; }
  }

  async function act(endpoint,data,control) {
    if (pending) return;
    pending = true;
    version += 1;
    control.disabled = true;
    error('');
    try {
      const result = await api('/api/' + endpoint,data);
      if (result.token) {
        code = result.state.code;
        token = result.token;
        remember(code,token);
        const publicCode = new URL(result.state.joinUrl).pathname.match(/^\/([1-9]\d{2})$/)?.[1];
        if (publicCode) localStorage.setItem(shortKey(publicCode),code);
        if (!short) query.set('room',code);
        history.replaceState(null,'',location.pathname + '?' + query);
      }
      render(result.state);
    } catch(problem) {
      error(problem.message);
      if (endpoint === 'create' && problem.status === 409) loadSetupInvite();
    } finally {
      if (endpoint !== 'create' || setupInvite) control.disabled = false;
      pending = false;
      if (state) updateProgress(state);
    }
  }

  const actionData = (action, data = {}) => ({room:code, round:state.round, phase:state.phase, revision:state.revision, action, ...data});

  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
    const button = form.querySelector('[type="submit"]');
    switch (form.dataset.roomForm) {
      case 'create':
        if (setupInvite) act('create',{game:dataGame,name:values.name,rounds:Number(values.rounds),remote:values.mode === 'remote',
          session:setupInvite.proof,short:setupInvite.short},button);
        break;
      case 'join': act('join',values,button); break;
      case 'transfer': act('action', actionData('transfer', values), button); break;
      case 'remove-player': act('action', actionData('remove-player', values), button); break;
      case 'vote': act('action', actionData('vote', values), button); break;
      case 'plot-step': choosePlotWord(values,button); break;
      case 'pitch-step': {
        const {step,choices,writeIns} = pitchDraft;
        choices[step] = values.pitchChoice;
        if (values.pitchChoice === 'custom') writeIns[step] = values.pitchWriteIn;
        if (step < pitchLabels.length - 1) changePitchStep(step + 1);
        else {
          const [audience,campaign,slogan] = choices.map(choice => choice === 'custom' ? choice : Number(choice));
          const [customAudience,customCampaign,customSlogan] = writeIns;
          act('action',actionData('submit',{audience,campaign,slogan,customAudience,customCampaign,customSlogan}),button);
        }
        break;
      }
      case 'submit':
        if (state.pressCabinet) enablePressAudio();
        act('action', actionData('submit', state.game === 'press' ? {...values,...draft} : values), button);
        break;
    }
  });

  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-control]');
    if (!button) return;
    const index = Number(button.dataset.index);
    switch (button.dataset.control) {
      case 'watch-link':
        await act('action',actionData('watch-link'),button);
        root.querySelector('.room-tv-tools a')?.focus();
        break;
      case 'share-tv-link': {
        const feedback = root.querySelector('[data-tv-link-status]');
        try {
          if (navigator.share) await navigator.share({title:state.title + ' · TV view',url:state.watchUrl});
          else {
            await navigator.clipboard.writeText(state.watchUrl);
            feedback.textContent = 'TV link copied.';
          }
        } catch (problem) {
          if (problem.name !== 'AbortError') feedback.textContent = 'Copy the Open TV view link to share it.';
        }
        break;
      }
      case 'plot-back':
        error('');
        changePlotStep(plotProgress.step - 1);
        break;
      case 'plot-rewrite':
        changePlotStep(0);
        break;
      case 'plot-undo':
        await act('action',actionData('plot-undo',{entry:button.dataset.entry}),button);
        if (!button.isConnected) root.querySelector('[data-plot-panel] h2')?.focus();
        break;
      case 'plot-wait-music':
        plotWaitMuted = Boolean(plotWaitSource);
        if (!plotWaitMuted) await enableRoomAudio();
        syncPlotWaitMusic();
        break;
      case 'plot-reveal-sound':
        await enableRoomAudio();
        syncPlotRevealMusic();
        break;
      case 'read-next':
      case 'read-back':
      case 'open-ballot':
        await act('action',actionData(button.dataset.control,{response:state.reading.index}),button);
        if (!button.isConnected) root.querySelector('[data-reader] h2, [data-plot-ballot] h2')?.focus();
        break;
      case 'plot-funniest':
        showPlotBallot(button.dataset.choice);
        break;
      case 'plot-ballot-back':
        showPlotBallot();
        break;
      case 'plot-guess':
        enableRoomAudio().then(syncPlotRevealMusic);
        act('action',actionData('vote',{choice:button.dataset.choice,guess:button.dataset.player}),button);
        break;
      case 'admit-show-accusation':
        enableRoomAudio();
        admitAccusationOpen = true;
        render(state);
        root.querySelector('[data-control="admit-accuse"]')?.focus();
        break;
      case 'admit-sound':
        await enableRoomAudio();
        playCue(admitCue);
        break;
      case 'admit-undo':
        admitAccusationOpen = true;
        // Fall through to submit the undo to the room.
      case 'admit-open':
      case 'admit-back-to-story':
      case 'admit-pick':
      case 'admit-accuse':
      case 'admit-ready':
        enableRoomAudio();
        act('action',actionData(button.dataset.control,{clue:state.admit.clue,choice:button.dataset.player}),button);
        break;
      case 'press-open':
      case 'press-cabinet':
      case 'press-vote':
      case 'press-ready':
        enablePressAudio();
        act('action',actionData(button.dataset.control,{choice:button.dataset.choice,voteTogether:button.dataset.control === 'press-cabinet'}),button);
        break;
      case 'press-sound':
        await enableRoomAudio();
        playCue(pressCue);
        break;
      case 'pitch-back':
        changePitchStep(pitchDraft.step - 1);
        break;
      case 'pitch-open':
      case 'pitch-ballot':
      case 'pitch-vote':
      case 'pitch-ready':
        act('action',actionData(button.dataset.control,{choice:button.dataset.choice}),button);
        break;
      case 'press-music':
        if (chiefSource) chiefSource.stop();
        else {
          await enableRoomAudio();
          playChiefMusic();
        }
        break;
      case 'advance':
        act('action', actionData('advance'), button);
        break;
      case 'set-mode':
        await act('action', actionData('set-mode',{remote:!state.remote}),button);
        if (!button.isConnected) root.querySelector('[data-control="set-mode"]')?.focus();
        break;
      case 'remove-lobby-player':
        act('action',actionData('remove-player',{player:button.dataset.player}),button);
        break;
      case 'ready':
        act('action',actionData('ready'),button);
        break;
      case 'pick-reaction':
        if (draft.reaction === index) break;
        error('');
        draft = {reaction:index,word:null};
        root.querySelectorAll('[data-control="pick-reaction"]').forEach(option => option.setAttribute('aria-pressed',String(option === button)));
        pressEditor();
        break;
      case 'pick-word':
        if (draft.word !== index) {
          error('');
          draft.word = index;
          pressEditor();
        } else root.querySelector('[name="replacement"]').focus();
        break;
      case 'retry-invite':
        loadSetupInvite();
        break;
      case 'new-room':
        if (chiefSource) chiefSource.stop();
        rotateInvite(dataGame);
        version += 1;
        token = '';
        code = '';
        displayed = null;
        state = null;
        query.delete('room');
        history.replaceState(null,'',location.pathname);
        fresh();
        break;
      case 'save': {
        const winners = state.history.map(item => {
          const label = item.round > state.rounds ? 'Sudden death ' + (item.round - state.rounds) : 'Round ' + item.round;
          return label + ' · ' + item.winner + '\n' + (item.response ?? item.story);
        }).join('\n\n');
        const text = state.fixedPlot
          ? state.storyTitle + '\n\n' + state.story + '\n\nFunniest responses\n\n' + winners
          : state.storyTitle + '\n\nOriginal story\n' + state.originalStory + '\n\n' + winners;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([text],{type:'text/plain'}));
        link.download = 'lost-the-plot.txt';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),1000);
        break;
      }
    }
  });

  root.addEventListener('input', event => {
    const form = event.target.form;
    if (form?.dataset.roomForm === 'pitch-step') {
      pitchDraft.choices[pitchDraft.step] = form.elements.pitchChoice.value;
      const field = form.elements.pitchWriteIn;
      const custom = form.elements.pitchChoice.value === 'custom';
      field.closest('label').hidden = !custom;
      field.required = custom;
      field.disabled = !custom;
      pitchDraft.writeIns[pitchDraft.step] = field.value;
      error('');
      return;
    }
    if (form?.hasAttribute('data-plot-choices')) {
      const draft = state.me.plotDraft;
      const choice = form.elements.choice.value;
      const custom = form.elements.customWord;
      const ownWord = choice === 'custom';
      form.querySelector('[data-plot-custom]').hidden = !ownWord;
      custom.disabled = !ownWord;
      custom.required = ownWord;
      plotProgress.answers[plotProgress.step] = {choice,customWord:compactWriteIn(custom.value)};
      form.querySelector('[data-plot-preview]').innerHTML = plotSentence(draft);
      error('');
      return;
    }
    if (event.target.name !== 'replacement') return;
    const line = state.pressCabinet ? state.press.reactions[draft.reaction].text : state.scene.reactions[draft.reaction];
    const word = words(line)[draft.word];
    const replacement = compactWriteIn(event.target.value);
    if (state.pressCabinet) {
      form.querySelector('[type="submit"]').disabled = !replacement;
      error('');
    }
    const preview = replacement || '…';
    root.querySelector('[data-word-preview]').innerHTML = mark(
      line.slice(0,word.index) + preview + line.slice(word.index+word[0].length),
      word.index, preview.length
    );
  });

  fresh();
  if (token) poll();
  if (!watching) document.addEventListener('visibilitychange',syncPlotSounds);
  setInterval(() => {
    updateUndoCountdown();
    poll();
  },900);
})();
