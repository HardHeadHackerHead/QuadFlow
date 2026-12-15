//! CLI contract for `quadflow screenshot`: gated by `devtools.allowCliScreenshot`, answered by
//! the running app through the app DB. A thread plays the app here.

use quadflow_core::cli::{run, CliEnv, Io};
use quadflow_core::domains::app::screenshot;
use quadflow_core::events::EventBus;
use quadflow_core::paths::{AppPaths, Profile};
use quadflow_core::store::AppDb;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

fn cli(data: &std::path::Path, args: &[&str]) -> (i32, String, String) {
    let mut out = Vec::new();
    let mut err = Vec::new();
    let mut vars = BTreeMap::new();
    vars.insert("QUADFLOW_PROFILE".to_string(), "dev".to_string());
    vars.insert("QUADFLOW_DATA_DIR".to_string(), data.display().to_string());
    let env = CliEnv { cwd: data.to_path_buf(), vars };
    let code = {
        let mut io = Io { stdout: Box::new(&mut out), stderr: Box::new(&mut err) };
        let argv = std::iter::once("quadflow").chain(args.iter().copied()).map(Into::into).collect();
        run(argv, &mut io, &env)
    };
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

fn open(data: &std::path::Path) -> (AppPaths, AppDb) {
    let paths = AppPaths::resolve_with(Profile::Dev, Some(data.to_path_buf()), None).unwrap();
    let db = AppDb::open(&paths, EventBus::new()).unwrap();
    (paths, db)
}

/// Play the running app once: answer the first pending request (`fail` = with an error).
fn fake_app(data: std::path::PathBuf, fail: Option<&'static str>) -> std::thread::JoinHandle<Option<String>> {
    std::thread::spawn(move || {
        let (paths, db) = open(&data);
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(10) {
            let all = quadflow_core::domains::app::settings::get(&db, screenshot::NAMESPACE).unwrap();
            let id = all.keys().find_map(|k| k.strip_prefix("screenshotRequest:").map(str::to_string));
            if let Some(id) = id {
                let req = screenshot::pending(&db, &id).unwrap().expect("fresh request");
                let res = match fail {
                    Some(e) => screenshot::ScreenshotResult { id: id.clone(), path: None, width: None, height: None, error: Some(e.into()) },
                    None => {
                        let p = screenshot::output_path(&paths, &id);
                        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                        std::fs::write(&p, b"\x89PNG fake").unwrap();
                        screenshot::ScreenshotResult {
                            id: id.clone(),
                            path: Some(p.display().to_string()),
                            width: Some(4),
                            height: Some(3),
                            error: None,
                        }
                    }
                };
                screenshot::respond(&db, &res).unwrap();
                return req.tile;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        None
    })
}

#[test]
fn screenshot_is_off_by_default() {
    let data = tempfile::tempdir().unwrap();
    let (code, out, _) = cli(data.path(), &["screenshot", "--json"]);
    assert_ne!(code, 0);
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["error"]["code"], "permission_denied");
    assert!(v["error"]["message"].as_str().unwrap().contains("Allow command-line screenshots"), "{v}");
}

#[test]
fn screenshot_round_trip_through_the_app_db() {
    let data = tempfile::tempdir().unwrap();
    {
        let (_, db) = open(data.path());
        screenshot::set_allowed(&db, true).unwrap();
    }

    // Default output: the file the app wrote, in its cache folder.
    let app = fake_app(data.path().to_path_buf(), None);
    let (code, out, err) = cli(data.path(), &["screenshot", "--tile", "term-1", "--json"]);
    assert_eq!(code, 0, "{out}{err}");
    assert_eq!(app.join().unwrap().as_deref(), Some("term-1"));
    let v: Value = serde_json::from_str(&out).unwrap();
    let path = v["data"]["path"].as_str().unwrap();
    assert!(std::path::Path::new(path).is_file(), "{path}");
    assert_eq!(v["data"]["width"], 4);

    // --out: copied there (relative to the cwd), the cache copy removed.
    let app = fake_app(data.path().to_path_buf(), None);
    let (code, out, err) = cli(data.path(), &["screenshot", "--out", "shots/win.png"]);
    assert_eq!(code, 0, "{out}{err}");
    assert_eq!(app.join().unwrap(), None);
    let dest = data.path().join("shots").join("win.png");
    assert_eq!(out.trim(), dest.display().to_string());
    assert_eq!(std::fs::read(&dest).unwrap(), b"\x89PNG fake");

    // The app's error is the command's error.
    let app = fake_app(data.path().to_path_buf(), Some("no tile with id nope"));
    let (code, _, err) = cli(data.path(), &["screenshot", "--tile", "nope"]);
    app.join().unwrap();
    assert_ne!(code, 0);
    assert!(err.contains("no tile with id nope"), "{err}");

    // Nobody answers: a clear error after --timeout, and no request is left behind.
    let (code, _, err) = cli(data.path(), &["screenshot", "--timeout", "1"]);
    assert_ne!(code, 0);
    assert!(err.contains("is the app running"), "{err}");
    let (_, db) = open(data.path());
    let left = quadflow_core::domains::app::settings::get(&db, screenshot::NAMESPACE).unwrap();
    assert_eq!(left.keys().collect::<Vec<_>>(), vec![screenshot::SETTING_ALLOW]);
}
