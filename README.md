# Uno (Final Project)

A two-player Uno game: play against the computer or local PvP.
Built with: HTML, CSS, JavaScript, Node.js, Express and WebSocket library.

## Run it

```
npm install
npm start (or node server.js) 
```

Then open http://localhost:3000.

## The files

- `server.js` - The web server. Express answers login/store requests; WebSockets run live games. |
- `game.js` - The rules of Uno (deck, playing a card, drawing, the computer's move). No website code in it. |
- `accounts.js` - Reads and writes the account files in `data/accounts/`, plus the store's item list. |
- `public/index.html` - All the pages (login, menu, store, game ...). Only one is shown at a time. |
- `public/style.css` - How everything looks, including hover/click styles and the card animations. |
- `public/script.js` - Everything the browser does: buttons, talking to the server, drawing the game. |
- `data/accounts/` | One `.json` file per account (created when someone signs up). |

## How it works

- Each account is one JSON file. Everything is saved on the server, so any device sees the same data.
- The server holds the game and checks every move. Each player is only sent their own hand.
  Computer Battle and PvP use the same `game.js`.
- If a player's connection drops in a PvP game, the game is cancelled (a draw).
  Leaving with the Main Menu button or Logout is a *forfeit* (a loss).
  The server pings every player every 4 seconds and drops anyone who stops answering.

## Rules used

2 players, 7 cards each. Match the color or number/symbol. Skip and Reverse make the other player lose a turn.
Draw Two and Wild Draw Four make the other player draw and lose a turn. Wild Draw Four only if you have no card of the
current color. You can only draw if you have nothing to play. "UNO!" is called for you automatically.

## Store

Winning gives 50 coins. The store sells card backs and table backgrounds (50-100 coins).
Turn them on and off in the Inventory (in main menu).

# 316-final-project
