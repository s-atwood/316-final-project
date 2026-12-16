// Rules of the game:
//  - Each player starts with 7 cards. The first card on the table is always a number.
//  - Play a card that matches the color or the number/symbol of the top card.
//  - Wild cards can be played any time (you pick the color).
//    Wild Draw Four only if you have no card of the current color.
//  - Skip and Reverse: with 2 players they both mean "the other player loses a turn".
//  - Draw Two / Wild Draw Four: the other player draws cards and loses a turn.
//  - You may only draw a card if you have nothing to play. If the card you draw can be
//    played you may play it, otherwise your turn ends.
//  - "UNO!" is called for you automatically when you are down to one card.
//  - First player with no cards wins.

const COLORS = ['red', 'yellow', 'green', 'blue'];

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// The 108 cards of an Uno deck.
function buildDeck() {
  const deck = [];
  let count = 0;
  function add(color, value) {
    deck.push({ id: 'c' + count, color: color, value: value });
    count++;
  }
  for (const color of COLORS) {
    add(color, '0'); // one zero per color
    for (let copy = 0; copy < 2; copy++) { // two of everything else
      for (let n = 1; n <= 9; n++) add(color, String(n));
      add(color, 'skip');
      add(color, 'reverse');
      add(color, 'draw2');
    }
  }
  for (let i = 0; i < 4; i++) {
    add('wild', 'wild');
    add('wild', 'wild4');
  }
  return deck;
}

function cardName(card) {
  const names = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };
  const label = names[card.value] || card.value;
  if (card.color === 'wild') return label;
  return card.color[0].toUpperCase() + card.color.slice(1) + ' ' + label;
}

function topCard(game) {
  return game.discard[game.discard.length - 1];
}

// Can this player play this card right now?
function isPlayable(game, playerIndex, card) {
  if (card.value === 'wild4') {
    // only allowed when you have no card of the current color
    return !game.hands[playerIndex].some((c) => c.color === game.color);
  }
  if (card.color === 'wild') return true;
  return card.color === game.color || card.value === topCard(game).value;
}

function hasPlayable(game, playerIndex) {
  return game.hands[playerIndex].some((c) => isPlayable(game, playerIndex, c));
}

// Start a new game between two names. Player 0 goes first.
function createGame(name0, name1) {
  const game = {
    names: [name0, name1],
    draw: shuffle(buildDeck()), // the last card in the list is the top of the pile
    discard: [],
    hands: [[], []],
    turn: 0,
    color: null,
    over: false,
    winner: null,
    reason: '',
    message: 'Game started.',
    events: [], // used for the animations.
  };
  for (let i = 0; i < 7; i++) {
    game.hands[0].push(game.draw.pop());
    game.hands[1].push(game.draw.pop());
  }
  // first card must be a number card; other cards go back to the bottom of the pile
  let first = game.draw.pop();
  while (isNaN(Number(first.value))) {
    game.draw.unshift(first);
    first = game.draw.pop();
  }
  game.discard.push(first);
  game.color = first.color;
  return game;
}

// Draw n cards into a player's hand. Reshuffles the discard pile if the pile runs out.
function drawCards(game, playerIndex, n) {
  const drawn = [];
  for (let i = 0; i < n; i++) {
    if (game.draw.length === 0) {
      const top = game.discard.pop();
      game.draw = shuffle(game.discard);
      game.discard = [top];
    }
    if (game.draw.length === 0) break; // nothing left at all
    const card = game.draw.pop();
    game.hands[playerIndex].push(card);
    drawn.push(card);
  }
  return drawn;
}

// Each action returns { ok: true } or { ok: false, error: '...' }.

function playCard(game, playerIndex, cardId, chosenColor) {
  if (game.over) return { ok: false, error: 'The game is over.' };
  if (game.turn !== playerIndex) return { ok: false, error: "It's not your turn." };
  const hand = game.hands[playerIndex];
  const index = hand.findIndex((c) => c.id === cardId);
  if (index === -1) return { ok: false, error: 'You do not have that card.' };
  const card = hand[index];
  if (!isPlayable(game, playerIndex, card)) {
    return { ok: false, error: "You can't play that card right now." };
  }
  if (card.color === 'wild' && !COLORS.includes(chosenColor)) {
    return { ok: false, error: 'Pick a color for the wild card.' };
  }

  game.events = [];
  const me = game.names[playerIndex];
  const other = 1 - playerIndex;
  const otherName = game.names[other];

  hand.splice(index, 1);
  game.discard.push(card);
  game.color = card.color === 'wild' ? chosenColor : card.color;
  game.events.push({ by: playerIndex, action: 'play', card: card });
  let message = me + ' played ' + cardName(card);
  if (card.color === 'wild') message += ' and chose ' + chosenColor;
  message += '.';

  if (hand.length === 0) {
    game.over = true;
    game.winner = playerIndex;
    game.reason = 'cards';
    game.message = me + ' played their last card!';
    return { ok: true };
  }
  if (hand.length === 1) {
    message += ' ' + me + ' says UNO!';
    game.events.push({ by: playerIndex, action: 'uno' });
  }

  if (card.value === 'draw2' || card.value === 'wild4') {
    const amount = card.value === 'draw2' ? 2 : 4;
    const drawn = drawCards(game, other, amount);
    game.events.push({ by: other, action: 'draw', n: drawn.length, ids: drawn.map((c) => c.id) });
    message += ' ' + otherName + ' draws ' + amount + ' cards and loses a turn.';
    // the turn stays with the player who played the card
  } else if (card.value === 'skip' || card.value === 'reverse') {
    message += ' ' + otherName + ' loses a turn.';
    // the turn stays with the player who played the card
  } else {
    game.turn = other;
  }
  game.message = message;
  return { ok: true };
}

function drawAction(game, playerIndex) {
  if (game.over) return { ok: false, error: 'The game is over.' };
  if (game.turn !== playerIndex) return { ok: false, error: "It's not your turn." };
  if (hasPlayable(game, playerIndex)) {
    return { ok: false, error: 'You have a card you can play, so you cannot draw.' };
  }
  game.events = [];
  const drawn = drawCards(game, playerIndex, 1);
  game.events.push({ by: playerIndex, action: 'draw', n: drawn.length, ids: drawn.map((c) => c.id) });
  const me = game.names[playerIndex];
  if (drawn.length === 1 && isPlayable(game, playerIndex, drawn[0])) {
    game.message = me + ' drew a card and can play it.';
  } else {
    game.message = me + ' drew a card and has to pass.';
    game.turn = 1 - playerIndex;
  }
  return { ok: true };
}

// The player gives up. The other player wins.
function forfeit(game, playerIndex) {
  game.events = [];
  game.over = true;
  game.winner = 1 - playerIndex;
  game.reason = 'forfeit';
  game.message = game.names[playerIndex] + ' left the game.';
}

// The computer's brain. It just picks a random card it is allowed to play.
function computerMove(game, playerIndex) {
  const hand = game.hands[playerIndex];
  const options = hand.filter((c) => isPlayable(game, playerIndex, c));
  if (options.length === 0) return { type: 'draw' };
  const card = options[Math.floor(Math.random() * options.length)];
  // for a wild card, choose the color it has the most of
  let color = null;
  if (card.color === 'wild') {
    color = COLORS[0];
    let best = -1;
    for (const c of COLORS) {
      const howMany = hand.filter((x) => x.color === c).length;
      if (howMany > best) { best = howMany; color = c; }
    }
  }
  return { type: 'play', cardId: card.id, color: color };
}

// What one player is allowed to see (the other hand is only a count).
function viewFor(game, playerIndex) {
  const myTurn = game.turn === playerIndex && !game.over;
  return {
    yourHand: game.hands[playerIndex].map((c) => ({
      id: c.id, color: c.color, value: c.value,
      playable: myTurn && isPlayable(game, playerIndex, c),
    })),
    oppName: game.names[1 - playerIndex],
    oppCount: game.hands[1 - playerIndex].length,
    top: topCard(game),
    color: game.color,
    drawCount: game.draw.length,
    yourTurn: myTurn,
    canDraw: myTurn && !hasPlayable(game, playerIndex),
    over: game.over,
    youWon: game.over ? game.winner === playerIndex : null,
    reason: game.reason,
    message: game.message,
    events: game.events.map((e) => ({
      who: e.by === playerIndex ? 'you' : 'opp',
      action: e.action,
      card: e.card || null,
      n: e.n || 0,
      ids: e.by === playerIndex ? (e.ids || []) : [], // never reveal the opponent's cards
    })),
  };
}

module.exports = {
  buildDeck, createGame, playCard, drawAction, forfeit, computerMove, viewFor, isPlayable,
};
