//   Web Server
// Run it with `node server.js`

const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const accounts = require('./accounts');
const game = require('./game');

const PORT = process.env.PORT || 3000;
const AI_DELAY = 1000;   // milliseconds the computer "thinks" before it moves
const HEARTBEAT = 4000;  // how often (in milliseconds) to check that players are still connected

// ---------------------------------------------------------------------------
// Part 1: the website and the account requests
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Logged-in users. Keeps a token for each login.
const sessions = {};

// Every request from a logged-in user sends its token.
function whoIs(req, res) {
  const username = sessions[req.body.token];
  if (!username) {
    res.status(401).json({ error: 'Please log in again.' });
    return null;
  }
  return username;
}

app.get('/api/catalog', (req, res) => {
  res.json({ catalog: accounts.CATALOG, winReward: accounts.WIN_REWARD });
});

app.post('/api/signup', (req, res) => {
  const { username, password, startBack } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Please fill in every field.' });
  }
  const result = accounts.createAccount(username, password, startBack);
  if (result.error) return res.status(400).json({ error: result.error });
  const token = crypto.randomUUID();
  sessions[token] = result.account.username;
  res.json({ token: token, profile: accounts.profileOf(result.account) });
});

app.post('/api/login', (req, res) => {
  const account = accounts.checkLogin(req.body.username, req.body.password);
  if (!account) {
    return res.status(400).json({ error: 'Username or password is incorrect.' });
  }
  const token = crypto.randomUUID();
  sessions[token] = account.username;
  res.json({ token: token, profile: accounts.profileOf(account) });
});

app.post('/api/logout', (req, res) => {
  const username = whoIs(req, res);
  if (!username) return;
  leaveGame(username);
  delete sessions[req.body.token];
  res.json({ ok: true });
});

app.post('/api/me', (req, res) => {
  const username = whoIs(req, res);
  if (!username) return;
  res.json({ profile: accounts.profileOf(accounts.getAccount(username)) });
});

app.post('/api/leaderboard', (req, res) => {
  if (!whoIs(req, res)) return;
  res.json({ rows: accounts.leaderboard() });
});

app.post('/api/buy', (req, res) => {
  const username = whoIs(req, res);
  if (!username) return;
  const error = accounts.buyItem(username, req.body.slot, req.body.id);
  if (error) return res.status(400).json({ error: error });
  res.json({ profile: accounts.profileOf(accounts.getAccount(username)) });
});

app.post('/api/equip', (req, res) => {
  const username = whoIs(req, res);
  if (!username) return;
  const id = req.body.id === null ? null : req.body.id;
  const error = accounts.equipItem(username, req.body.slot, id);
  if (error) return res.status(400).json({ error: error });
  res.json({ profile: accounts.profileOf(accounts.getAccount(username)) });
});

// If anything unexpected goes wrong, answer with a simple message instead of crashing.
app.use((err, req, res, next) => {
  console.log('SERVER ERROR:', err);
  res.status(400).json({ error: 'Bad request.' });
});

const server = http.createServer(app);

// ---------------------------------------------------------------------------
// Live games
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ server: server });
const activeGames = {};
let waitingList = []; // sockets waiting for a PvP opponent

function send(ws, message) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(message));
}

// Send each human player their own view of the game.
function sendState(record) {
  record.players.forEach((player, i) => {
    if (!player.ws) return;
    const view = game.viewFor(record.game, i);
    view.reward = view.youWon ? accounts.WIN_REWARD : 0;
    send(player.ws, Object.assign({ type: 'state', gameId: record.id }, view));
  });
}

let nextGameId = 1;

function startRecord(mode, players) {
  const record = {
    id: nextGameId++,
    mode: mode,
    players: players,
    game: game.createGame(players[0].name, players[1].name),
    done: false,
    timer: null,
  };
  for (const player of players) {
    if (player.username) activeGames[player.username] = record;
  }
  sendState(record);
  return record;
}

// The game is over: save wins/losses
function finishGame(record) {
  record.done = true;
  clearTimeout(record.timer);
  record.players.forEach((player, i) => {
    if (!player.username) return; // the computer has no account
    if (record.game.winner === i) accounts.addWin(player.username);
    else accounts.addLoss(player.username);
    delete activeGames[player.username];
  });
  sendState(record);
}

// The game is cancelled (lost connection). Ends in a draw. 
function voidGame(record, message) {
  record.done = true;
  clearTimeout(record.timer);
  for (const player of record.players) {
    if (player.username) delete activeGames[player.username];
    send(player.ws, { type: 'cancelled', message: message });
  }
}

// After every move finish the game, or send the new state (to let the computer move).
function afterMove(record) {
  if (record.game.over) {
    finishGame(record);
    return;
  }
  sendState(record);
  if (record.mode === 'computer' && record.game.turn === 1) {
    record.timer = setTimeout(() => computerTurn(record), AI_DELAY);
  }
}

function computerTurn(record) {
  if (record.done) return;
  const move = game.computerMove(record.game, 1);
  if (move.type === 'draw') game.drawAction(record.game, 1);
  else game.playCard(record.game, 1, move.cardId, move.color);
  afterMove(record);
}

// Used when a player logs out: leaving a game that way is a forfeit.
function leaveGame(username) {
  waitingList = waitingList.filter((ws) => ws.username !== username);
  const record = activeGames[username];
  if (!record || record.done) return;
  const index = record.players.findIndex((p) => p.username === username);
  game.forfeit(record.game, index);
  finishGame(record);
}

wss.on('connection', (ws) => {
  ws.username = null;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (err) {
      return;
    }
    ws.alive = true;

    // The first message must be "hello" with the login token.
    if (msg.type === 'hello') {
      const username = sessions[msg.token];
      if (!username) {
        send(ws, { type: 'error', message: 'Please log in again.' });
        ws.close();
        return;
      }
      ws.username = username;
      send(ws, { type: 'ready' });
      return;
    }
    if (!ws.username) return; // not logged in
    if (msg.type === 'ping') {
      send(ws, { type: 'pong' });
      return;
    }

    if (msg.type === 'computer' || msg.type === 'pvp') {
      if (activeGames[ws.username] || waitingList.includes(ws)) {
        send(ws, { type: 'error', message: 'You already have a game in progress.', fatal: true });
        return;
      }
      const me = { username: ws.username, ws: ws, name: ws.username };
      if (msg.type === 'computer') {
        startRecord('computer', [me, { username: null, ws: null, name: 'Computer' }]);
        return;
      }
      // pair up with someone who is waiting or wait for PvP game
      const waiting = waitingList.find((w) => w.username !== ws.username && w.readyState === 1);
      if (waiting) {
        waitingList = waitingList.filter((w) => w !== waiting);
        const other = { username: waiting.username, ws: waiting, name: waiting.username };
        startRecord('pvp', [other, me]);
      } else {
        waitingList.push(ws);
        send(ws, { type: 'waiting' });
      }
      return;
    }

    if (msg.type === 'cancel') {
      waitingList = waitingList.filter((w) => w !== ws);
      return;
    }

    // everything below needs a running game
    const record = activeGames[ws.username];
    if (!record || record.done) {
      send(ws, { type: 'error', message: 'There is no game running.' });
      return;
    }
    const index = record.players.findIndex((p) => p.ws === ws);
    if (index === -1) {
      send(ws, { type: 'error', message: 'That game is open on another device.' });
      return;
    }

    if (msg.type === 'forfeit') {
      game.forfeit(record.game, index);
      finishGame(record);
      return;
    }

    let result;
    if (msg.type === 'play') result = game.playCard(record.game, index, msg.cardId, msg.color);
    else if (msg.type === 'draw') result = game.drawAction(record.game, index);
    else return;

    if (!result.ok) { // Nobody wins or loses.
      send(ws, { type: 'error', message: result.error });
      return;
    }
    afterMove(record);
  });

  // The connection closed (tab closed, dropped wifi). This is NOT a forfeit:
  // game is cancelled and nobody gets a win or a loss.
  ws.on('close', () => {
    waitingList = waitingList.filter((w) => w !== ws);
    if (!ws.username) return;
    const record = activeGames[ws.username];
    if (record && !record.done && record.players.some((p) => p.ws === ws)) {
      voidGame(record, 'Your opponent lost their connection, so the game was cancelled. No win or loss was recorded.');
    }
  });
});

// Ping every few seconds. If no answer, game gets disconnected. Not a forfeit.
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) {
      ws.terminate();
      return;
    }
    ws.alive = false;
    ws.ping();
  });
}, HEARTBEAT);

server.listen(PORT, () => {
  console.log('Uno server running on port ' + PORT);
});
