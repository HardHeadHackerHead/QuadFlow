//! Sidecar of the Chess plugin: NDJSON JSON-RPC 2.0 over stdin/stdout (docs/plugins/sidecars.md).
//! stdout is the protocol channel — log with `eprintln!` or `host.log(…)`.
//!
//! GUI mode (the tile). Requests, all returning the game view (`Game::view`):
//! - `state`                                   the current game
//! - `newGame {player, level, opponent, fen?}` player = white | black | random,
//!                                             opponent = bot | agent, level 1–5
//! - `move {uci}`                              the person's move
//! - `botMove`                                 let the bot move (when it is its turn)
//! - `undo`, `resign`, `setLevel {level}`
//! - `say {text}`                              a chat line to the agent opponent
//! - `peek {ply}`                              the position after `ply` moves (changes nothing)
//! After every change the view is also sent as the `state` UI notification, so every open tile
//! shows the same game — including moves an agent makes through `quadflow chess` (cli.rs).
//!
//! CLI mode: `quadflow chess …` — see cli.rs.

mod cli;
mod engine;
mod game;
mod profiles;
mod store;

use game::{Game, Opponent};
use quadflow_sidecar::{json, Host, RpcError, RpcResult, Server, Value};
use shakmaty::Position;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

struct App {
    game: Mutex<Option<Game>>,
    /// The file revision our in-memory game corresponds to.
    rev: AtomicU64,
    thinking: AtomicBool,
}

fn app() -> &'static App {
    static APP: OnceLock<App> = OnceLock::new();
    APP.get_or_init(|| App { game: Mutex::new(None), rev: AtomicU64::new(0), thinking: AtomicBool::new(false) })
}

/// Run `f` on the game, first picking up a newer saved game (an agent may have moved).
fn with_game<T>(f: impl FnOnce(&mut Game) -> T) -> T {
    let mut slot = app().game.lock().unwrap_or_else(|e| e.into_inner());
    let disk_rev = store::rev();
    if slot.is_none() || disk_rev.is_some_and(|r| r != app().rev.load(Ordering::SeqCst)) {
        let gen = slot.as_ref().map_or(0, |g| g.generation);
        match store::load() {
            Some((mut g, r)) => {
                g.generation = gen + 1;
                *slot = Some(g);
                app().rev.store(r, Ordering::SeqCst);
            }
            None if slot.is_none() => *slot = Some(Game::new(shakmaty::Color::White, 3)),
            None => {}
        }
    }
    f(slot.as_mut().expect("loaded above"))
}

/// The game view plus the agent opponent's profile and whether an agent is at the board.
fn view(g: &Game) -> Value {
    let mut v = g.view(app().thinking.load(Ordering::SeqCst));
    if g.opponent == Opponent::Agent {
        let store = profiles::load();
        if let Some(p) = g.opponent_id.as_deref().and_then(|id| store.get(id)) {
            v["opponentProfile"] = profile_summary(p);
        }
        let seat = store::seat().filter(|s| s.opponent_id == g.opponent_id);
        let ago = seat.as_ref().map(|s| profiles::now().saturating_sub(s.last_seen));
        v["seat"] = json!({
            "active": ago.is_some_and(|a| a < store::SEAT_STALE_SECS),
            "secondsAgo": ago,
            "provider": seat.and_then(|s| s.provider),
        });
    }
    v
}

fn profile_summary(p: &profiles::Profile) -> Value {
    json!({
        "id": p.id,
        "name": p.name,
        "provider": p.provider,
        "persona": p.persona,
        "personaLabel": profiles::persona_label(p),
        "personaText": p.persona_text,
        "talk": p.talk,
        "model": p.model,
        "avatar": p.avatar,
        "level": p.level,
        "record": { "wins": p.record.wins, "losses": p.record.losses, "draws": p.record.draws },
        "games": p.games.len(),
        "notes": p.notes,
        "form": profiles::form(p, 10),
        "streak": profiles::streak(p).map(|(kind, n)| json!({ "kind": kind, "n": n })),
        "lastPlayed": p.games.last().map(|g| g.at),
        "createdAt": p.created_at,
    })
}

fn opponents_view() -> Value {
    let s = profiles::load_seeded();
    json!({
        "opponents": s.opponents.iter().map(profile_summary).collect::<Vec<_>>(),
        "selected": s.selected,
        "personas": profiles::PERSONAS.iter().map(|(id, label, desc)| json!({ "id": id, "label": label, "description": desc })).collect::<Vec<_>>(),
    })
}

/// Save, broadcast and return the view.
fn changed(host: &Host, g: &mut Game) -> Value {
    profiles::after_change(g);
    let rev = store::rev().unwrap_or(0).max(app().rev.load(Ordering::SeqCst)) + 1;
    match store::save(g, rev) {
        Ok(()) => app().rev.store(rev, Ordering::SeqCst),
        Err(e) => host.log("warn", format!("could not save the game: {e}")),
    }
    let v = view(g);
    host.ui("state", v.clone());
    v
}

/// Watch the saved game for changes made elsewhere (`quadflow chess move` by an agent) and push
/// them to the tiles.
fn watch(host: Host) {
    std::thread::spawn(move || {
        let mtime = |name: &str| std::fs::metadata(store::path().with_file_name(name)).and_then(|m| m.modified()).ok();
        let mut side_files = (mtime("opponents.json"), mtime("seat.json"));
        let mut ticks = 0u32;
        loop {
            std::thread::sleep(Duration::from_millis(250));
            ticks += 1;
            let game_changed = store::rev().is_some_and(|r| r != app().rev.load(Ordering::SeqCst));
            let now = (mtime("opponents.json"), mtime("seat.json"));
            // Re-send every 15 s too, so "hasn't been seen for…" stays current without any change.
            if game_changed || now != side_files || ticks % 60 == 0 {
                side_files = now;
                let v = with_game(|g| view(g));
                host.ui("state", v);
            }
        }
    });
}

fn str_param<'a>(p: &'a Value, k: &str) -> Option<&'a str> {
    p.get(k).and_then(Value::as_str)
}

fn level_param(p: &Value) -> Option<u8> {
    p.get("level").and_then(Value::as_u64).map(|l| l.clamp(1, 5) as u8)
}

fn bot_move(host: &Host) -> RpcResult {
    let (pos, lvl, hashes, gen) =
        with_game(|g| (g.bot_to_move().then(|| g.pos.clone()), g.level, g.hashes.clone(), g.generation));
    let Some(pos) = pos else {
        return Ok(with_game(|g| view(g)));
    };
    if app().thinking.swap(true, Ordering::SeqCst) {
        return Err(RpcError::with_kind("busy", "the bot is already thinking"));
    }
    host.ui("thinking", json!(true));

    // The search runs without the lock; an undo / new game meanwhile bumps the generation,
    // which cancels the search and discards its move.
    let cancel = Arc::new(move || {
        app().game.lock().map(|g| g.as_ref().map_or(true, |g| g.generation != gen)).unwrap_or(true)
    });
    let started = std::time::Instant::now();
    let mut rng = engine::Rng::seeded();
    let result = engine::search(&pos, engine::level(lvl), &hashes, &mut rng, &*cancel);
    // A human-feeling pause: the bot never answers instantly. A forced reply comes a bit faster.
    let forced = pos.legal_moves().len() == 1;
    let pause = if forced { 450 } else { 750 + rng.spread(350).unsigned_abs() as u64 + u64::from(lvl) * 60 };
    let min = Duration::from_millis(pause);
    while started.elapsed() < min && !cancel() {
        std::thread::sleep(Duration::from_millis(30));
    }
    app().thinking.store(false, Ordering::SeqCst);

    let out = with_game(|g| {
        if let Some(r) = &result {
            if g.generation == gen && g.bot_to_move() {
                host.log(
                    "info",
                    format!("bot level {lvl}: depth {} score {} nodes {} in {:?}", r.depth, r.score, r.nodes, started.elapsed()),
                );
                g.play(&r.best);
                return changed(host, &mut *g);
            }
        }
        let v = view(g);
        host.ui("state", v.clone());
        v
    });
    Ok(out)
}

fn main() -> std::io::Result<()> {
    eprintln!("chess-sidecar {} starting (pid {})", env!("CARGO_PKG_VERSION"), std::process::id());
    let cli_mode = std::env::var("QUADFLOW_SIDECAR_MODE").is_ok_and(|m| m == "cli");
    Server::new()
        .on_initialize(move |host, _init| {
            if !cli_mode {
                watch(host.clone());
            }
            Ok(json!({ "capabilities": { "cli": cli_mode } }))
        })
        .on_request("cli/run", |host, p| cli::run(host, p))
        .on_request("state", |_, _| Ok(with_game(|g| view(g))))
        .on_request("newGame", |host, p| {
            let mut rng = engine::Rng::seeded();
            let player = game::parse_color(p.get("player").and_then(Value::as_str).unwrap_or("white"), &mut rng);
            let level = level_param(&p).unwrap_or(3);
            let opponent = Opponent::parse(p.get("opponent").and_then(Value::as_str).unwrap_or("bot"));
            let mut fresh = match p.get("fen").and_then(Value::as_str).filter(|f| !f.trim().is_empty()) {
                Some(fen) => Game::from_fen(fen, player, level).map_err(RpcError::invalid_params)?,
                None => Game::new(player, level),
            };
            fresh.opponent = opponent;
            if opponent == Opponent::Agent {
                let mut store = profiles::load();
                if let Some(id) = str_param(&p, "opponentId").filter(|id| store.get(id).is_some()) {
                    store.selected = Some(id.to_string());
                }
                let prof = store.selected_or_default("any");
                let _ = profiles::save(&store);
                fresh.opponent_id = Some(prof.id.clone());
                fresh.agent_name = Some(prof.name.clone());
                fresh.agent_provider = (prof.provider != "any").then(|| prof.provider.clone());
                fresh.event(format!("A new game started: you play {}.", if fresh.player == shakmaty::Color::White { "Black" } else { "White" }));
            }
            Ok(with_game(|g| {
                if opponent == Opponent::Agent && g.opponent_id == fresh.opponent_id {
                    // Same opponent: the conversation goes on, and it keeps the picture it had.
                    fresh.chat = g.chat.clone();
                    fresh.agent_read = g.agent_read;
                    fresh.agent_provider = fresh.agent_provider.clone().or_else(|| g.agent_provider.clone());
                }
                fresh.game_no = g.game_no + 1;
                fresh.generation = g.generation + 1;
                *g = fresh;
                changed(host, &mut *g)
            }))
        })
        .on_request("move", |host, p| {
            let uci = p.get("uci").and_then(Value::as_str).ok_or_else(|| RpcError::invalid_params("uci is required"))?;
            with_game(|g| {
                if g.pos.turn() != g.player {
                    return Err(RpcError::with_kind("notYourTurn", "it is your opponent's turn"));
                }
                g.play_uci(uci).map_err(|e| RpcError::with_kind("illegal", e))?;
                Ok(changed(host, &mut *g))
            })
        })
        .on_request("botMove", |host, _| bot_move(host))
        .on_request("say", |host, p| {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            with_game(|g| {
                g.say("you", text).map_err(RpcError::invalid_params)?;
                Ok(changed(host, &mut *g))
            })
        })
        .on_request("peek", |_, p| {
            let ply = p.get("ply").and_then(Value::as_u64).ok_or_else(|| RpcError::invalid_params("ply is required"))?;
            Ok(with_game(|g| g.snapshot(ply as usize)))
        })
        .on_request("undo", |host, _| {
            Ok(with_game(|g| {
                if !g.undo() {
                    return view(g);
                }
                if g.opponent == Opponent::Agent {
                    let at = g.moves.last().map(|m| format!("after {}", m.san)).unwrap_or_else(|| "at the start".into());
                    g.event(format!("The person took back moves: the game is back {at}."));
                }
                changed(host, &mut *g)
            }))
        })
        .on_request("resign", |host, _| {
            Ok(with_game(|g| {
                let me = g.player;
                g.resign(me);
                changed(host, &mut *g)
            }))
        })
        .on_request("setLevel", |host, p| {
            let level = level_param(&p).ok_or_else(|| RpcError::invalid_params("level 1–5 is required"))?;
            Ok(with_game(|g| {
                g.level = level;
                changed(host, &mut *g)
            }))
        })
        .on_request("opponents", |_, _| Ok(opponents_view()))
        .on_request("newOpponent", |host, p| {
            let name = str_param(&p, "name").unwrap_or("New opponent");
            let provider = str_param(&p, "provider").unwrap_or("any");
            let mut s = profiles::load();
            let prof = profiles::new_profile(name, provider);
            s.selected = Some(prof.id.clone());
            s.opponents.push(prof.clone());
            profiles::save(&s).map_err(|e| RpcError::new(format!("could not save: {e}")))?;
            host.ui("state", with_game(|g| view(g)));
            Ok(json!({ "opponent": profile_summary(&prof), "list": opponents_view() }))
        })
        .on_request("saveOpponent", |host, p| {
            let id = str_param(&p, "id").ok_or_else(|| RpcError::invalid_params("id is required"))?;
            let mut s = profiles::load();
            let prof = s.get_mut(id).ok_or_else(|| RpcError::with_kind("notFound", "no such opponent"))?;
            if let Some(v) = str_param(&p, "name").map(str::trim).filter(|v| !v.is_empty()) {
                prof.name = v.chars().take(40).collect();
            }
            if let Some(v) = str_param(&p, "provider").filter(|v| ["any", "claude-code", "codex"].contains(v)) {
                prof.provider = v.into();
            }
            if let Some(v) = str_param(&p, "persona").filter(|v| profiles::PERSONAS.iter().any(|x| x.0 == *v)) {
                prof.persona = v.into();
            }
            if let Some(v) = str_param(&p, "personaText") {
                prof.persona_text = v.chars().filter(|c| !c.is_control()).take(600).collect();
            }
            if let Some(v) = str_param(&p, "talk").filter(|v| ["silent", "sometimes", "chatty"].contains(v)) {
                prof.talk = v.into();
            }
            if let Some(l) = level_param(&p) {
                prof.level = l;
            }
            if let Some(v) = str_param(&p, "avatar") {
                prof.avatar = v.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
            }
            if let Some(v) = str_param(&p, "model") {
                prof.model = v.trim().chars().filter(|c| !c.is_control()).take(100).collect();
            }
            // Another provider's model would not start: a change of provider resets it.
            if str_param(&p, "provider").is_some() && str_param(&p, "model").is_none() {
                prof.model.clear();
            }
            let saved = prof.clone();
            profiles::save(&s).map_err(|e| RpcError::new(format!("could not save: {e}")))?;
            // A change of name or picture shows on the board at once; the agent hears about it.
            Ok(with_game(|g| {
                if g.opponent_id.as_deref() == Some(id) {
                    g.agent_name = Some(saved.name.clone());
                    if saved.provider != "any" {
                        g.agent_provider = Some(saved.provider.clone());
                    }
                    let note = "The person changed your character settings: run `quadflow chess brief` to read them again.";
                    // One note however many edits (typing a name saves on every key).
                    if g.unread_events().last().map(String::as_str) != Some(note) {
                        g.event(note.to_string());
                    }
                    changed(host, &mut *g);
                }
                json!({ "opponent": profile_summary(&saved), "list": opponents_view() })
            }))
        })
        .on_request("forgetOpponent", |_, p| {
            let id = str_param(&p, "id").ok_or_else(|| RpcError::invalid_params("id is required"))?;
            let mut s = profiles::load();
            let prof = s.get_mut(id).ok_or_else(|| RpcError::with_kind("notFound", "no such opponent"))?;
            prof.record = profiles::Record::default();
            prof.games.clear();
            prof.notes.clear();
            prof.chat.clear();
            profiles::save(&s).map_err(|e| RpcError::new(format!("could not save: {e}")))?;
            Ok(opponents_view())
        })
        .on_request("deleteOpponent", |_, p| {
            let id = str_param(&p, "id").ok_or_else(|| RpcError::invalid_params("id is required"))?;
            let mut s = profiles::load();
            s.opponents.retain(|o| o.id != id);
            if s.selected.as_deref() == Some(id) {
                s.selected = s.opponents.first().map(|o| o.id.clone());
            }
            profiles::save(&s).map_err(|e| RpcError::new(format!("could not save: {e}")))?;
            Ok(opponents_view())
        })
        .on_request("selectOpponent", |_, p| {
            let id = str_param(&p, "id").ok_or_else(|| RpcError::invalid_params("id is required"))?;
            let mut s = profiles::load();
            if s.get(id).is_none() {
                return Err(RpcError::with_kind("notFound", "no such opponent"));
            }
            s.selected = Some(id.into());
            profiles::save(&s).map_err(|e| RpcError::new(format!("could not save: {e}")))?;
            Ok(opponents_view())
        })
        .run()
}
