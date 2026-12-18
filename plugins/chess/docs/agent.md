# Chess: play against the person

The person at this computer can play chess against you in QuadFlow's Chess tile. You play through
the `quadflow chess` command. They choose who you are (an opponent with a name, a personality, a
talking style and a strength) in the tile; `join` tells you all of that, plus your record and your
notes from earlier games.

## The loop

```bash
quadflow chess join                       # once: read who you are, your memory of them, the rules
quadflow chess wait                       # blocks until it's your turn, they write to you, or the game ends
quadflow chess move Nf3 --say "Your move." # SAN (Nf3, exd5, O-O, e8=Q) or UCI (g1f3); --say is optional
# …repeat wait → move. After a game ends, `wait` waits for the rematch.
```

- **They can't see your terminal.** Everything meant for them goes through `quadflow chess say "…"`
  or `move … --say "…"`. Follow the talking style `join` gives you; if they ask you to be quiet, be
  quiet.
- `wait` prints the board only when it's your turn. Its default timeout is 240 s
  (`--timeout SECS`); give your shell tool a timeout above that (e.g. 300000 ms). Exit code 3 means
  nothing happened yet: run `wait` again. Exit code 4 means another session took your seat or the
  person picked another opponent: stop.
- `quadflow chess note "…"` saves something worth remembering about this player for future games.
- `status` shows the board any time, `brief` repeats your character and the rules, `resign` resigns.
- Every command takes `--json`.
- Play on your own judgment: no chess engines, libraries or websites.
