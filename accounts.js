// Each account is ONE json file in data/accounts/.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Where the account files live.
const DATA_DIR = path.join(__dirname, 'data', 'accounts');
const WIN_REWARD = 50; // coins  earned for every win

// Everything the store sells.
const CATALOG = {
  cardBack: [
    { id: 'red', name: 'Red', price: 50 },
    { id: 'blue', name: 'Blue', price: 50 },
    { id: 'green', name: 'Green', price: 50 },
    { id: 'gold', name: 'Gold', price: 100 },
  ],
  table: [
    { id: 'night', name: 'Night Sky', price: 75 },
    { id: 'sunset', name: 'Sunset', price: 100 },
    { id: 'ocean', name: 'Ocean', price: 100 },
  ],
};

// The card backs a new player may pick from when creating an account (free).
const STARTER_BACKS = ['red', 'blue', 'green'];

function fileFor(username) {
  return path.join(DATA_DIR, username.toLowerCase() + '.json');
}

// Letters, numbers and underscores only, 3 to 20 characters.
function isValidUsername(username) {
  return typeof username === 'string' && /^[A-Za-z0-9_]{3,20}$/.test(username);
}

// Passwords are never saved directly. We save a hash.
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

// Read one account file. Returns null if it does not exist.
function getAccount(username) {
  if (!isValidUsername(username)) return null;
  try {
    return JSON.parse(fs.readFileSync(fileFor(username), 'utf8'));
  } catch (err) {
    return null;
  }
}

function saveAccount(account) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(fileFor(account.username), JSON.stringify(account, null, 2));
}

// Returns { error: '...' } or { account }.
function createAccount(username, password, startBack) {
  if (!isValidUsername(username)) {
    return { error: 'Username must be 3-20 letters, numbers or underscores.' };
  }
  if (typeof password !== 'string' || password.length < 4 || password.length > 50) {
    return { error: 'Password must be 4-50 characters.' };
  }
  if (!STARTER_BACKS.includes(startBack)) {
    return { error: 'Please pick a starter card back.' };
  }
  if (getAccount(username)) {
    return { error: 'That username is already taken.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const account = {
    username: username,
    salt: salt,
    passwordHash: hashPassword(password, salt),
    startBack: startBack,   // the "third feature" chosen at account creation
    wins: 0,
    losses: 0,
    coins: 0,
    owned: { cardBack: [startBack], table: [] },
    equipped: { cardBack: startBack, table: null }, // null means "default"
  };
  saveAccount(account);
  return { account: account };
}

// Returns the account if the username and password match, otherwise null.
function checkLogin(username, password) {
  const account = getAccount(username);
  if (!account || typeof password !== 'string') return null;
  if (hashPassword(password, account.salt) !== account.passwordHash) return null;
  return account;
}

// Read every account file (used by the leaderboard).
function allAccounts() {
  let names = [];
  try {
    names = fs.readdirSync(DATA_DIR);
  } catch (err) {
    return [];
  }
  const list = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const account = JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
      if (account && typeof account.username === 'string' && typeof account.wins === 'number') {
        list.push(account);
      }
    } catch (err) {
      // a broken file is skipped instead of crashing the server
    }
  }
  return list;
}

// Ranked list. Players with the same wins share a rank.
function leaderboard() {
  const list = allAccounts().sort((a, b) => b.wins - a.wins || a.username.localeCompare(b.username));
  return list.map((a) => ({
    rank: 1 + list.filter((other) => other.wins > a.wins).length,
    username: a.username,
    wins: a.wins,
  }));
}

function rankOf(account) {
  return 1 + allAccounts().filter((other) => other.wins > account.wins).length;
}

// The info the website is allowed to see (never the password hash).
function profileOf(account) {
  return {
    username: account.username,
    wins: account.wins,
    losses: account.losses,
    coins: account.coins,
    rank: rankOf(account),
    startBack: account.startBack,
    owned: account.owned,
    equipped: account.equipped,
  };
}

function addWin(username) {
  const account = getAccount(username);
  if (!account) return;
  account.wins += 1;
  account.coins += WIN_REWARD;
  saveAccount(account);
}

function addLoss(username) {
  const account = getAccount(username);
  if (!account) return;
  account.losses += 1;
  saveAccount(account);
}

// Returns an error message, or null if the purchase worked.
function buyItem(username, slot, id) {
  const account = getAccount(username);
  const item = CATALOG[slot] && CATALOG[slot].find((i) => i.id === id);
  if (!account || !item) return 'That item does not exist.';
  if (account.owned[slot].includes(id)) return 'You already own that.';
  if (account.coins < item.price) return 'Not enough coins for that item.';
  account.coins -= item.price;
  account.owned[slot].push(id);
  saveAccount(account);
  return null;
}

// Turn an item on (id) or turn the slot off (id = null). Returns an error or null.
function equipItem(username, slot, id) {
  const account = getAccount(username);
  if (!account || !CATALOG[slot]) return 'Bad request.';
  if (id !== null && !account.owned[slot].includes(id)) return 'You do not own that item.';
  account.equipped[slot] = id;
  saveAccount(account);
  return null;
}

module.exports = {
  CATALOG, WIN_REWARD, STARTER_BACKS,
  getAccount, createAccount, checkLogin, leaderboard, profileOf,
  addWin, addLoss, buyItem, equipItem,
};
