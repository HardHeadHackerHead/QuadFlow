# Chess

Play chess against a bot in a QuadFlow tile.

- **Bot**: five levels, from Beginner (makes human-looking mistakes) to Strongest (thinks up to
  3 seconds a move). Change the level any time; it applies to the bot's next move.
- **Play**: click or drag pieces; legal moves are marked; a picker for promotions; take back,
  flip the board, resign. Check, checkmate, stalemate, threefold repetition, the fifty-move
  rule and insufficient material are detected.
- **Look**: choose the pieces (Original, QuadFlow, Prism, Classic) and the board (Wood,
  Tournament, Ice, Slate, Amethyst, QuadFlow) separately.
- **Agent opponents**: play a coding agent through `quadflow chess` (see `docs/agent.md`). Ten
  ready-made rivals come with it — each with a picture, a personality, a talking style, a
  strength and the model its agent starts with (Claude Haiku/Sonnet/Opus/Fable, Codex GPT-5.3,
  o3, o4-mini, GPT-4.1). Edit or delete them, or make your own. They remember your games.
- **Rivals board**: your overall score against agents, your nemesis and punching bag, and per
  rival the record, a win/draw/loss bar, the last five results and any streak. Sort by
  strength, record or most recent.
- **Saved**: the game is kept in the plugin's storage and picks up where you left it.

Open it from the Tools menu or the palette (**Chess: Play against the bot**).

## How it works

- `sidecar/` (Rust): the rules come from [shakmaty](https://crates.io/crates/shakmaty)
  (`game.rs`); the bot (`engine.rs`) is an iterative-deepening alpha-beta search with
  quiescence, a transposition table and piece-square tables. Levels set its depth, time and
  how much noise is added to its move choice.
- `src/` (React): the board and side panel. It never decides what is legal: every answer from
  the sidecar carries the position and the legal moves.

## Settings

`level` (1–5), `playAs` (white | black | random), `pieceSet`, `boardTheme`, `showLegalMoves`,
`showCoordinates`. No permissions needed.

## Credits

Piece art: drawn for QuadFlow by noble-wolf (`assets/pieces`, `assets/sets/*`). Rival pictures
(`assets/avatars/opponents`) drawn by Codex.

## Develop

```bash
npm run build          # UI + sidecar
npm test               # UI helpers
cargo test -p chess-sidecar --release
npm run shots -- <outDir>   # screenshot every game state at every tile size (layout check)
python test/harness/sheet.py <outDir> <sheetsDir>   # one contact sheet per state
```
