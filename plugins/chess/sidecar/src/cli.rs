//! `quadflow chess …`: how a coding agent plays against the person (docs/agent.md).
//!
//! Runs in a private CLI-mode sidecar; the game is shared with the tile through `store`, the
//! opponent's character and memory through `profiles`.
//!
//! - `join [--takeover]`       sit down as the opponent the person picked; prints the briefing
//! - `wait [--timeout SECS]`   block until something needs the agent: its turn, a message from the
//!                             person, the end of the game; across games (it waits for the rematch)
//! - `move <MOVE> [--say T]`   play a move (SAN or UCI), optionally saying something
//! - `say <TEXT>`              talk (shown above the person's board)
//! - `note <TEXT>`             remember something about this player for future games
//! - `status`, `brief`, `resign`
//!
//! Output is kept short: the board is printed only when it is the agent's turn.
//! Exit codes: 0 ok, 1 error, 2 bad usage, 3 nothing happened before the timeout, 4 not your seat.

use crate::game::{Game, Opponent, Outcome};
use crate::profiles::{self, Profile};
use crate::store::{self, Seat, SEAT_STALE_SECS};
use quadflow_sidecar::{json, Host, RpcResult, Value};
use shakmaty::{Color, Position};
use std::time::{Duration, Instant};

const HELP: &str = "\
quadflow chess — play chess against the person at this computer (they use the Chess tile).

  join [--takeover]        Sit down as their opponent; prints who you are and how to play
  wait [--timeout SECS]    Wait until it's your turn, they write to you, or the game ends
                           (default 240 s; also waits for the next game)
  move <MOVE> [--say T]    Play a move: SAN (Nf3, exd5, O-O, e8=Q) or UCI (g1f3)
  say <TEXT>               Talk to them (shown above their board; they can't see your terminal)
  note <TEXT>              Remember something about this player for future games
  status                   Where the game stands (board included)
  brief                    Your character and the rules again
  resign                   Resign this game

Loop: join, then `wait` → `move` … for as long as they play. Every command takes --json.
Exit codes: 0 ok, 1 error, 2 bad usage, 3 nothing happened yet (wait again), 4 not your seat.
";

struct Out<'a> {
    host: &'a Host,
    json: bool,
}

impl Out<'_> {
    fn line(&self, stream: &str, text: impl Into<String>) {
        let mut t: String = text.into();
        if !t.ends_with('\n') {
            t.push('\n');
        }
        self.host.notify("cli/output", json!({ "stream": stream, "text": t }));
    }
    fn print(&self, text: impl Into<String>) {
        self.line("stdout", text)
    }
    fn fail(&self, code: &str, msg: &str, exit: i64) -> i64 {
        if self.json {
            self.print(json!({ "ok": false, "error": { "code": code, "message": msg } }).to_string());
        } else {
            self.line("stderr", format!("error: {msg}"));
        }
        exit
    }
    /// Text, or `{ok:true,data}` with `--json`.
    fn done(&self, text: &str, data: Value) -> i64 {
        if self.json {
            self.print(json!({ "ok": true, "data": data }).to_string());
        } else {
            self.print(text);
        }
        0
    }
}

fn side(c: Color) -> &'static str {
    if c == Color::White {
        "White"
    } else {
        "Black"
    }
}

/// Which agent session this is: its QuadFlow terminal, else its own session id.
fn session_key() -> String {
    ["QUADFLOW_TERMINAL_ID", "CLAUDE_CODE_SESSION_ID", "CODEX_SESSION_ID", "QUADFLOW_SESSION_ID"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| "anonymous".into())
}

/// Which agent CLI this is (`claude-code`, `codex`, …), from QuadFlow's launch environment.
fn provider() -> Option<String> {
    std::env::var("QUADFLOW_PROVIDER_ID").ok().filter(|s| !s.is_empty()).or_else(|| {
        if std::env::var_os("CLAUDECODE").is_some() {
            Some("claude-code".into())
        } else if std::env::vars_os().any(|(k, _)| k.to_string_lossy().starts_with("CODEX_")) {
            Some("codex".into())
        } else {
            None
        }
    })
}

fn opt(argv: &[String], name: &str) -> Option<String> {
    argv.iter().position(|a| a == name).and_then(|i| argv.get(i + 1).cloned()).or_else(|| {
        let prefix = format!("{name}=");
        argv.iter().find_map(|a| a.strip_prefix(&prefix).map(String::from))
    })
}

/// The words after the subcommand, without `--flags`.
fn rest(argv: &[String]) -> String {
    argv.iter().skip(1).filter(|a| !a.starts_with("--")).cloned().collect::<Vec<_>>().join(" ")
}

fn save(g: &Game) -> Result<(), String> {
    let rev = store::rev().unwrap_or(0) + 1;
    store::save(g, rev).map_err(|e| format!("could not save: {e}"))
}

/// The profile this game is played as (the game's opponent, else the selected one).
fn profile_for(g: &mut Game) -> Profile {
    let mut s = profiles::load();
    if let Some(p) = g.opponent_id.as_deref().and_then(|id| s.get(id)).cloned() {
        return p;
    }
    let p = s.selected_or_default(provider().as_deref().unwrap_or("any"));
    let _ = profiles::save(&s);
    g.opponent_id = Some(p.id.clone());
    p
}

/// Is someone else (alive) in the seat?
fn seat_taken(me: &str) -> Option<Seat> {
    store::seat().filter(|s| s.key != me && profiles::now().saturating_sub(s.last_seen) < SEAT_STALE_SECS)
}

fn heartbeat(me: &str, g: &Game) {
    let _ = store::set_seat(&Seat {
        key: me.into(),
        opponent_id: g.opponent_id.clone(),
        provider: provider(),
        last_seen: profiles::now(),
    });
}

/// The last moves, numbered: "10. Nf3 Nc6 11. Bb5".
fn recent_moves(g: &Game, n: usize) -> String {
    let first_black = g.start.turn() == Color::Black;
    let total = g.moves.len();
    let from = total.saturating_sub(n);
    let mut out = String::new();
    for i in from..total {
        let ply = i + usize::from(first_black); // 0 = White's first move
        let num = ply / 2 + 1;
        if ply % 2 == 0 {
            out.push_str(&format!("{num}. {} ", g.moves[i].san));
        } else if i == from {
            out.push_str(&format!("{num}… {} ", g.moves[i].san));
        } else {
            out.push_str(&format!("{} ", g.moves[i].san));
        }
    }
    out.trim_end().to_string()
}

fn result_text(g: &Game) -> Option<String> {
    let agent = !g.player;
    Some(match g.outcome()? {
        Outcome::Checkmate => {
            if g.pos.turn() == agent {
                "you lost (checkmate)".into()
            } else {
                "you won by checkmate".into()
            }
        }
        Outcome::Resigned => {
            if g.resigned_by == Some(agent) {
                "you resigned".into()
            } else {
                "they resigned — you won".into()
            }
        }
        o => format!("draw ({})", format!("{o:?}").to_lowercase()),
    })
}

/// What happened that the agent hasn't heard: events and the person's lines (then marked heard).
fn news(g: &mut Game) -> (Vec<String>, Vec<String>) {
    let events = g.unread_events();
    let said = g.unread_for_agent();
    g.agent_events_read = g.events.len();
    g.agent_read = g.chat.len();
    (events, said)
}

fn said_text(said: &[String]) -> String {
    let mut t = String::new();
    for l in said {
        t.push_str(&format!("The person says: \"{l}\"\n"));
    }
    if !said.is_empty() {
        t.push_str("  (They can't see your terminal: if you answer, answer with `quadflow chess say \"…\"`.)\n");
    }
    t
}

/// The turn output: news, a one-line reminder of who you are, the board, the legal moves.
fn turn_text(g: &Game, p: &Profile, events: &[String], said: &[String]) -> String {
    let agent = !g.player;
    let mut t = format!(
        "YOUR TURN — move {}, you play {}.{}\n",
        g.pos.fullmoves(),
        side(agent),
        if g.pos.is_check() { " You are in CHECK." } else { "" }
    );
    if let Some(last) = g.moves.last() {
        t.push_str(&format!("They played {}.\n", last.san));
    }
    for e in events {
        t.push_str(&format!("{e}\n"));
    }
    t.push_str(&said_text(said));
    // The full character every 10 of the agent's moves, else one line.
    let agent_moves = (0..g.moves.len()).filter(|i| g.turn_at(*i) == agent).count();
    if agent_moves > 0 && agent_moves % 10 == 0 {
        t.push('\n');
        t.push_str(&profiles::brief(p, false));
    } else {
        t.push_str(&profiles::reminder(p));
        t.push('\n');
    }
    t.push_str("\nBoard (UPPERCASE = White):\n");
    t.push_str(&g.ascii());
    t.push_str(&format!("FEN: {}\n", g.fen()));
    if !g.moves.is_empty() {
        t.push_str(&format!("Last moves: {}\n", recent_moves(g, 8)));
    }
    t.push_str(&format!("Legal: {}\n", g.legal_san().join(" ")));
    t.push_str("Play: quadflow chess move <MOVE> [--say \"…\"]\n");
    t
}

fn data(g: &Game, p: Option<&Profile>, events: &[String], said: &[String]) -> Value {
    let agent = !g.player;
    json!({
        "you": side(agent).to_lowercase(),
        "opponent": p.map(|p| json!({ "name": p.name, "persona": profiles::persona_label(p), "talk": p.talk, "level": p.level })),
        "turn": side(g.pos.turn()).to_lowercase(),
        "yourTurn": g.agent_to_move(),
        "gameOver": g.outcome().is_some(),
        "result": result_text(g),
        "inCheck": g.pos.is_check() && g.pos.turn() == agent,
        "fen": g.fen(),
        "board": g.ascii(),
        "lastMove": g.moves.last().map(|m| m.san.clone()),
        "recentMoves": recent_moves(g, 8),
        "legalMoves": if g.agent_to_move() { g.legal_san() } else { Vec::new() },
        "events": events,
        "personSaid": said,
    })
}

pub fn run(host: &Host, p: Value) -> RpcResult {
    let argv: Vec<String> =
        p.get("argv").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let out = Out { host, json: p.get("json").and_then(Value::as_bool).unwrap_or(false) };
    Ok(json!({ "exitCode": command(&out, &argv) }))
}

fn opponent_name(id: Option<&str>) -> Option<String> {
    id.and_then(|id| profiles::load().get(id).map(|p| p.name.clone()))
}

fn command(out: &Out, argv: &[String]) -> i64 {
    let sub = argv.first().map(String::as_str).unwrap_or("status");
    if matches!(sub, "help" | "--help" | "-h") {
        out.print(HELP);
        return 0;
    }
    let me = session_key();
    let no_game = || out.fail("no_game", "no game yet: the person has to open the Chess tile and start a game against an agent", 1);
    let not_agent = || {
        out.fail(
            "not_agent_game",
            "the person is playing the built-in bot right now. If they want you, they pick 'Agent' in the Chess tile",
            1,
        )
    };

    match sub {
        "join" => {
            let Some((mut g, _)) = store::load() else { return no_game() };
            if g.opponent != Opponent::Agent {
                return not_agent();
            }
            if let Some(s) = seat_taken(&me) {
                if !argv.iter().any(|a| a == "--takeover") {
                    let who = opponent_name(s.opponent_id.as_deref()).unwrap_or_else(|| "another agent".into());
                    return out.fail(
                        "seat_taken",
                        &format!("{who} is already playing in another session. Only take over if the person asked: `quadflow chess join --takeover`"),
                        4,
                    );
                }
            }
            let p = profile_for(&mut g);
            g.agent_name = Some(p.name.clone());
            g.agent_provider = if p.provider == "any" { provider() } else { Some(p.provider.clone()) };
            heartbeat(&me, &g);
            let (events, said) = news(&mut g);
            if let Err(e) = save(&g) {
                return out.fail("io", &e, 1);
            }
            let mut t = profiles::brief(&p, true);
            t.push_str(&format!("\nThis game: you play {}. ", side(!g.player)));
            t.push_str(&if g.agent_to_move() {
                "It's your turn — run `quadflow chess wait` (it returns at once with the board).\n".to_string()
            } else if let Some(r) = result_text(&g) {
                format!("It is over ({r}); `wait` waits for the next one.\n")
            } else {
                "It's their turn — run `quadflow chess wait`.\n".to_string()
            });
            t.push_str(&said_text(&said));
            out.done(&t, json!({ "brief": profiles::brief(&p, true), "game": data(&g, Some(&p), &events, &said) }))
        }

        "wait" => {
            let timeout = opt(argv, "--timeout").and_then(|t| t.parse::<u64>().ok()).unwrap_or(240).clamp(1, 3600);
            let deadline = Instant::now() + Duration::from_secs(timeout);
            let mut last_beat = Instant::now() - Duration::from_secs(60);
            let my_opponent = store::seat().filter(|s| s.key == me).and_then(|s| s.opponent_id);
            loop {
                let Some((mut g, _)) = store::load() else { return no_game() };
                if seat_taken(&me).is_some() {
                    return out.fail("replaced", "another agent session took your seat. You can stop playing.", 4);
                }
                if g.opponent == Opponent::Agent && my_opponent.is_some() && g.opponent_id.is_some() && g.opponent_id != my_opponent {
                    let who = opponent_name(g.opponent_id.as_deref()).unwrap_or_default();
                    return out.fail("replaced", &format!("the person is now playing another opponent ({who}). You can stop playing."), 4);
                }
                if g.opponent == Opponent::Agent && last_beat.elapsed() >= Duration::from_secs(20) {
                    heartbeat(&me, &g);
                    last_beat = Instant::now();
                }
                if g.opponent == Opponent::Agent {
                    let p = profile_for(&mut g);
                    if g.agent_to_move() {
                        let (events, said) = news(&mut g);
                        let _ = save(&g);
                        return out.done(&turn_text(&g, &p, &events, &said), data(&g, Some(&p), &events, &said));
                    }
                    if g.outcome().is_some() && !g.agent_told_over {
                        let (events, said) = news(&mut g);
                        g.agent_told_over = true;
                        let _ = save(&g);
                        let r = profiles::load().get(&p.id).map(|p| p.record.clone()).unwrap_or_default();
                        let mut t = format!("GAME OVER: {}.\n", result_text(&g).unwrap_or_default());
                        for e in &events {
                            t.push_str(&format!("{e}\n"));
                        }
                        t.push_str(&said_text(&said));
                        t.push_str(&format!("Your record against them: won {}, lost {}, drew {}.\n", r.losses, r.wins, r.draws));
                        t.push_str("If you learned something about how they play: quadflow chess note \"…\"\nThen run `quadflow chess wait` — it waits for the rematch.\n");
                        return out.done(&t, data(&g, Some(&p), &events, &said));
                    }
                    if !g.unread_for_agent().is_empty() {
                        let (events, said) = news(&mut g);
                        let _ = save(&g);
                        let mut t = said_text(&said);
                        for e in &events {
                            t.push_str(&format!("{e}\n"));
                        }
                        t.push_str("It's still their turn. Run `quadflow chess wait` again.\n");
                        return out.done(&t, data(&g, Some(&p), &events, &said));
                    }
                }
                if Instant::now() >= deadline {
                    if out.json {
                        out.print(json!({ "ok": false, "error": { "code": "timeout", "message": "nothing yet" } }).to_string());
                    } else {
                        out.print("Nothing yet (their move). Run `quadflow chess wait` again.");
                    }
                    return 3;
                }
                std::thread::sleep(Duration::from_millis(300));
            }
        }

        "move" => {
            let Some(mv) = argv.get(1).filter(|m| !m.starts_with("--")).cloned() else {
                return out.fail("usage", "usage: quadflow chess move <MOVE> [--say \"…\"]   (SAN like Nf3, or UCI like g1f3)", 2);
            };
            let Some((mut g, _)) = store::load() else { return no_game() };
            if g.opponent != Opponent::Agent {
                return not_agent();
            }
            if seat_taken(&me).is_some() {
                return out.fail("not_your_seat", "another agent session is playing this game. Run `quadflow chess join` if the person wants you instead.", 4);
            }
            if g.outcome().is_some() {
                return out.fail("game_over", "the game is over — `quadflow chess wait` waits for the next one", 1);
            }
            if !g.agent_to_move() {
                return out.fail("not_your_turn", "it's their turn — run `quadflow chess wait`", 1);
            }
            let p = profile_for(&mut g);
            if g.agent_name.is_none() {
                g.agent_name = Some(p.name.clone());
                g.agent_provider = if p.provider == "any" { provider() } else { Some(p.provider.clone()) };
            }
            let san = match g.play_text(&mv) {
                Ok(s) => s,
                Err(e) => return out.fail("illegal", &format!("{e}. Legal: {}", g.legal_san().join(" ")), 1),
            };
            if let Some(t) = opt(argv, "--say") {
                let _ = g.say("agent", &t);
            }
            profiles::after_change(&mut g);
            heartbeat(&me, &g);
            if let Err(e) = save(&g) {
                return out.fail("io", &e, 1);
            }
            let mut t = format!("You played {san}.\n");
            if let Some(r) = result_text(&g) {
                t.push_str(&format!("GAME OVER: {r}. Run `quadflow chess wait` — it waits for the rematch.\n"));
            } else {
                t.push_str("Now run `quadflow chess wait`.\n");
            }
            out.done(&t, json!({ "played": san, "gameOver": g.outcome().is_some(), "result": result_text(&g) }))
        }

        "say" => {
            let text = rest(argv);
            if text.trim().is_empty() {
                return out.fail("usage", "usage: quadflow chess say <TEXT>", 2);
            }
            let Some((mut g, _)) = store::load() else { return no_game() };
            if g.opponent != Opponent::Agent {
                return not_agent();
            }
            if seat_taken(&me).is_some() {
                return out.fail("not_your_seat", "another agent session is playing this game", 4);
            }
            if let Err(e) = g.say("agent", &text) {
                return out.fail("usage", &e, 2);
            }
            if let Err(e) = save(&g) {
                return out.fail("io", &e, 1);
            }
            out.done("Said.", json!({ "said": g.chat.last().map(|m| m.text.clone()) }))
        }

        "note" => {
            let text = rest(argv);
            let Some((mut g, _)) = store::load() else { return no_game() };
            let p = profile_for(&mut g);
            let mut s = profiles::load();
            let Some(pm) = s.get_mut(&p.id) else { return out.fail("no_opponent", "no opponent to keep notes for", 1) };
            if let Err(e) = profiles::add_note(pm, &text) {
                return out.fail("usage", &format!("{e}: quadflow chess note <TEXT>"), 2);
            }
            if let Err(e) = profiles::save(&s) {
                return out.fail("io", &format!("could not save: {e}"), 1);
            }
            out.done("Noted. You'll see it in future games against them.", json!({ "noted": text }))
        }

        "status" => {
            let Some((mut g, _)) = store::load() else { return no_game() };
            if g.opponent != Opponent::Agent {
                return not_agent();
            }
            let p = profile_for(&mut g);
            let (events, said) = news(&mut g);
            let _ = save(&g);
            let t = if g.agent_to_move() {
                turn_text(&g, &p, &events, &said)
            } else {
                let mut t = match result_text(&g) {
                    Some(r) => format!("GAME OVER: {r}.\n"),
                    None => format!("Their turn ({} to move). You play {}.\n", side(g.player), side(!g.player)),
                };
                t.push_str(&said_text(&said));
                t.push_str("\nBoard (UPPERCASE = White):\n");
                t.push_str(&g.ascii());
                if !g.moves.is_empty() {
                    t.push_str(&format!("Last moves: {}\n", recent_moves(&g, 8)));
                }
                t
            };
            out.done(&t, data(&g, Some(&p), &events, &said))
        }

        "brief" => {
            let Some((mut g, _)) = store::load() else { return no_game() };
            let p = profile_for(&mut g);
            out.done(&profiles::brief(&p, true), json!({ "brief": profiles::brief(&p, true) }))
        }

        "resign" => {
            let Some((mut g, _)) = store::load() else { return no_game() };
            if g.opponent != Opponent::Agent {
                return not_agent();
            }
            if seat_taken(&me).is_some() {
                return out.fail("not_your_seat", "another agent session is playing this game", 4);
            }
            let agent = !g.player;
            g.resign(agent);
            profiles::after_change(&mut g);
            g.agent_told_over = true;
            if let Err(e) = save(&g) {
                return out.fail("io", &e, 1);
            }
            out.done("You resigned. Run `quadflow chess wait` — it waits for the rematch.", json!({ "resigned": true }))
        }

        other => out.fail("usage", &format!("unknown command `{other}`.\n{HELP}"), 2),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_moves_are_numbered() {
        let mut g = Game::new(Color::White, 3);
        for m in ["e4", "e5", "Nf3"] {
            g.play_text(m).unwrap();
        }
        assert_eq!(recent_moves(&g, 8), "1. e4 e5 2. Nf3");
        assert_eq!(recent_moves(&g, 2), "1… e5 2. Nf3");
    }

    #[test]
    fn turn_output_is_compact_and_in_character() {
        let mut g = Game::new(Color::White, 3);
        g.opponent = Opponent::Agent;
        g.play_text("e4").unwrap();
        g.say("you", "shut up").unwrap();
        let p = profiles::new_profile("Captain", "codex");
        let (events, said) = news(&mut g);
        let t = turn_text(&g, &p, &events, &said);
        assert!(t.starts_with("YOUR TURN — move 1, you play Black."), "{t}");
        assert!(t.contains("They played e4."), "{t}");
        assert!(t.contains("The person says: \"shut up\""), "{t}");
        assert!(t.contains("can't see your terminal"), "{t}");
        assert!(t.contains("You are Captain"), "{t}");
        assert!(t.contains("Legal: "), "{t}");
        assert!(g.unread_for_agent().is_empty());
    }

    #[test]
    fn rest_and_options() {
        let a: Vec<String> = ["say", "hello", "there", "--json"].iter().map(|s| s.to_string()).collect();
        assert_eq!(rest(&a), "hello there");
        let b: Vec<String> = ["wait", "--timeout", "30"].iter().map(|s| s.to_string()).collect();
        assert_eq!(opt(&b, "--timeout").as_deref(), Some("30"));
    }
}
