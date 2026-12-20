# Ludo – HTML / CSS / JavaScript

A **single‑page Ludo board** built with only native web technologies.  
Features:

* 15 × 15 CSS‑grid board with colored home zones and safe squares.  
* Simple dice roll (1‑6) with a click‑to‑play UI.  
* Four players (Red, Green, Yellow, Blue) – each has 4 tokens.  
* Tokens move automatically: the first token that can move is chosen.  
* Rolling a **6** brings a token out of its home and grants an extra turn.  
* Smooth CSS transition for token movement.  
* Fully responsive – the board scales to the viewport.

## How to run

1. Clone / copy the `ludo-game` folder to your computer.  
2. Open `index.html` in a browser **or** open the folder in VS Code and press **Live Server**.  
3. Click **“Roll Dice 🎲”** to start. The red player moves first; turns rotate in the order **Red → Green → Yellow → Blue**.

## Customisation

* **Colours / fonts** – edit the CSS variables in `css/style.css` under `:root`.  
* **Board size** – change `BOARD_SIZE` in `js/main.js` (currently `15`).  
* **Game rules** – the logic is deliberately simple. You can add blocking, capturing, or a finish‑line by extending `handleRoll` and the token‑position data.

## License

Public domain / MIT – feel free to modify, extend, or embed in your own projects.

--- 

Enjoy the game! 🎲