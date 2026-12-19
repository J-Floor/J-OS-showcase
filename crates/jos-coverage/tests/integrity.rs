//! Report integrity end to end: run units written the way the runner writes
//! them, checked and merged by the `jos-coverage` binary.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::process::Command;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::new(), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

struct Fixture {
    dir: PathBuf,
}

const CODE: &str = "export function add(a, b) {\n  return a > 0 ? a + b : b;\n}\nadd(1, 2);\n";

impl Fixture {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("jos-coverage-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("checkout/packages/p/src")).unwrap();
        std::fs::write(dir.join("checkout/packages/p/src/add.js"), CODE).unwrap();
        std::fs::write(dir.join("checkout/packages/p/src/add.test.js"), "").unwrap();
        Self { dir }
    }

    fn root(&self) -> PathBuf {
        std::fs::canonicalize(self.dir.join("checkout")).unwrap()
    }

    fn expect(&self, shards: &[(u32, u32, &str)]) {
        let expected: Vec<Value> = shards
            .iter()
            .map(|(shard, total, hash)| {
                json!({"package": "@x/p", "package_dir": "packages/p", "shard": shard, "total": total, "turbo_hash": hash})
            })
            .collect();
        std::fs::write(self.dir.join("expected.json"), json!(expected).to_string()).unwrap();
    }

    /// Writes a complete, correctly bound unit.
    fn unit(&self, name: &str, shard: u32, total: u32, hash: &str, attempt: u32) -> PathBuf {
        let unit = self.dir.join("units").join(name);
        std::fs::create_dir_all(unit.join("sources")).unwrap();
        std::fs::create_dir_all(unit.join("coverage")).unwrap();
        let code_sha = hex(CODE.as_bytes());
        std::fs::write(unit.join(format!("sources/{code_sha}.js")), CODE).unwrap();
        let url = format!("file://{}/packages/p/src/add.js", self.root().display());
        let end = CODE.encode_utf16().count();
        let flush = json!({"seq": 0, "project": "", "environment": "ssr", "scripts": [{
            "url": url, "path": "packages/p/src/add.js", "transformed_sha256": code_sha, "wrapper_utf16": 0,
            "functions": [{"functionName": "", "isBlockCoverage": true, "ranges": [{"startOffset": 0, "endOffset": end, "count": 1}]}]
        }]})
        .to_string();
        std::fs::write(unit.join("coverage/0.json"), &flush).unwrap();
        let events = format!(
            "{}\n{}\n",
            json!({"t": "source", "path": "packages/p/src/add.js", "transformed_sha256": code_sha, "map_sha256": null, "kind": "module"}),
            json!({"t": "coverage", "seq": 0, "path": "coverage/0.json", "sha256": hex(flush.as_bytes())})
        );
        std::fs::write(unit.join("events.jsonl"), &events).unwrap();
        let run = json!({"schema": "jos-test-run/2", "package": "@x/p", "package_dir": "packages/p",
            "runtime_digest": "r", "turbo_hash": hash, "git_sha": "g", "shard": {"index": shard, "total": total},
            "attempt": attempt, "config": {"projects": [{"name": "", "coverage": {"include": ["src/**/*.js"], "exclude": ["**/*.test.*"]}}]}});
        std::fs::write(unit.join("run.json"), run.to_string()).unwrap();
        // E's runner: sorted `name\0sha256` lines joined by `\n`.
        let listing = [
            "coverage/0.json".to_owned(),
            format!("sources/{code_sha}.js"),
        ]
        .iter()
        .map(|name| format!("{name}\0{}", hex(&std::fs::read(unit.join(name)).unwrap())))
        .collect::<Vec<_>>()
        .join("\n");
        let done = json!({"schema": "jos-test-run/2", "events_sha256": hex(events.as_bytes()), "events": 2,
            "coverage_sha256": hex(listing.as_bytes())});
        std::fs::write(unit.join("DONE"), done.to_string()).unwrap();
        unit
    }

    /// Replaces the coverage exclude patterns a unit recorded.
    fn exclude(&self, name: &str, patterns: &[&str]) {
        let path = self.dir.join("units").join(name).join("run.json");
        let mut run: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        run["config"]["projects"][0]["coverage"]["exclude"] = json!(patterns);
        std::fs::write(path, run.to_string()).unwrap();
    }

    fn report(&self) -> (bool, String) {
        let output = Command::new(env!("CARGO_BIN_EXE_jos-coverage"))
            .args(["report", "--expected"])
            .arg(self.dir.join("expected.json"))
            .arg("--units")
            .arg(self.dir.join("units"))
            .arg("--root")
            .arg(self.root())
            .arg("--out")
            .arg(self.dir.join("out"))
            .output()
            .unwrap();
        (
            output.status.success(),
            String::from_utf8_lossy(&output.stderr).into_owned(),
        )
    }

    fn out(&self, name: &str) -> String {
        std::fs::read_to_string(self.dir.join("out/packages/p/coverage").join(name)).unwrap()
    }
}

fn fails_with(fixture: &Fixture, message: &str) {
    let (ok, stderr) = fixture.report();
    assert!(!ok, "expected failure containing {message:?}");
    assert!(stderr.contains(message), "{stderr}");
}

#[test]
fn complete_shards_give_lcov_and_manifest() {
    let f = Fixture::new("ok");
    f.expect(&[(1, 2, "h1"), (2, 2, "h2")]);
    f.unit("a", 1, 2, "h1", 1);
    f.unit("b", 2, 2, "h2", 1);
    let (ok, stderr) = f.report();
    assert!(ok, "{stderr}");
    let lcov = f.out("lcov.info");
    assert!(
        lcov.contains("SF:src/add.js\n") && lcov.contains("FNDA:2,add\n"),
        "{lcov}"
    );
    let manifest: Value = serde_json::from_str(&f.out("completeness.json")).unwrap();
    assert_eq!(manifest["inputs"], json!({"expected": 2, "merged": 2}));
    assert_eq!(manifest["package"], "packages/p");
    assert_eq!(manifest["lcovSha256"], hex(lcov.as_bytes()));
    let files = manifest["files"].as_array().unwrap();
    assert!(
        files
            .iter()
            .any(|file| file["path"] == "src/add.js" && file["status"] == "measured")
    );
    assert!(
        files
            .iter()
            .any(|file| file["path"] == "src/add.test.js" && file["status"] == "unmeasured")
    );
}

#[test]
fn shards_may_list_the_same_patterns_in_another_order() {
    let f = Fixture::new("pattern-order");
    f.expect(&[(1, 2, "h1"), (2, 2, "h2")]);
    f.unit("a", 1, 2, "h1", 1);
    f.unit("b", 2, 2, "h2", 1);
    f.exclude("a", &["**/*.test.*", "vite.config.ts"]);
    f.exclude("b", &["vite.config.ts", "**/*.test.*"]);
    let (ok, stderr) = f.report();
    assert!(ok, "{stderr}");
}

#[test]
fn shards_with_different_patterns_fail() {
    let f = Fixture::new("pattern-set");
    f.expect(&[(1, 2, "h1"), (2, 2, "h2")]);
    f.unit("a", 1, 2, "h1", 1);
    f.unit("b", 2, 2, "h2", 1);
    f.exclude("b", &["**/*.test.*", "vite.config.ts"]);
    fails_with(&f, "use different coverage configs");
}

#[test]
fn missing_entire_shard() {
    let f = Fixture::new("missing");
    f.expect(&[(1, 2, "h1"), (2, 2, "h2")]);
    f.unit("a", 1, 2, "h1", 1);
    fails_with(&f, "missing report: @x/p shard 2/2");
}

#[test]
fn duplicate_shard() {
    let f = Fixture::new("duplicate");
    f.expect(&[(1, 1, "h1")]);
    f.unit("a", 1, 1, "h1", 1);
    f.unit("b", 1, 1, "h1", 1);
    fails_with(&f, "duplicate report");
}

#[test]
fn retry_keeps_the_highest_attempt() {
    let f = Fixture::new("retry");
    f.expect(&[(1, 1, "h1")]);
    f.unit("a", 1, 1, "h1", 1);
    f.unit("b", 1, 1, "h1", 2);
    assert!(f.report().0);
}

#[test]
fn stale_report() {
    let f = Fixture::new("stale");
    f.expect(&[(1, 1, "h1")]);
    f.unit("a", 1, 1, "old", 1);
    fails_with(&f, "stale report");
}

#[test]
fn corrupt_report() {
    let f = Fixture::new("corrupt");
    f.expect(&[(1, 1, "h1")]);
    let unit = f.unit("a", 1, 1, "h1", 1);
    std::fs::write(unit.join("coverage/0.json"), "{}").unwrap();
    fails_with(&f, "corrupt report");
}

#[test]
fn incomplete_report() {
    let f = Fixture::new("incomplete");
    f.expect(&[(1, 1, "h1")]);
    let unit = f.unit("a", 1, 1, "h1", 1);
    std::fs::remove_file(unit.join("DONE")).unwrap();
    fails_with(&f, "incomplete run");
}

#[test]
fn mismatched_report() {
    let f = Fixture::new("mismatch");
    f.expect(&[(1, 2, "h1"), (2, 2, "h2")]);
    f.unit("a", 1, 2, "h1", 1);
    f.unit("b", 2, 3, "h2", 1);
    fails_with(&f, "mismatched report");
}

#[test]
fn unexpected_report() {
    let f = Fixture::new("unexpected");
    f.expect(&[]);
    f.unit("a", 1, 1, "h1", 1);
    fails_with(&f, "unexpected report");
}

#[test]
fn empty_selection_is_valid() {
    let f = Fixture::new("empty");
    f.expect(&[]);
    std::fs::create_dir_all(f.dir.join("units")).unwrap();
    assert!(f.report().0);
}

#[test]
fn included_file_without_coverage_fails() {
    let f = Fixture::new("uncovered");
    f.expect(&[(1, 1, "h1")]);
    f.unit("a", 1, 1, "h1", 1);
    std::fs::write(
        f.root().join("packages/p/src/other.js"),
        "export const x = 1;\n",
    )
    .unwrap();
    fails_with(
        &f,
        "src/other.js is in coverage.include but has no coverage",
    );
}

#[test]
fn expected_set_from_turbo_dry_runs() {
    let f = Fixture::new("expect");
    let dry = |hash: &str| {
        json!({"tasks": [
            {"task": "test", "package": "@x/p", "directory": "packages/p", "hash": hash},
            {"task": "test", "package": "@x/other", "directory": "packages/other", "hash": "z"},
            {"task": "build", "package": "@x/p", "directory": "packages/p", "hash": "b"}
        ]})
    };
    std::fs::write(f.dir.join("d1.json"), dry("h1").to_string()).unwrap();
    std::fs::write(f.dir.join("d2.json"), dry("h2").to_string()).unwrap();
    let out = f.dir.join("expected.json");
    let status = Command::new(env!("CARGO_BIN_EXE_jos-coverage"))
        .args(["expect", "--coverage-packages", "@x/p"])
        .arg("--dry")
        .arg(format!("1/2={}", f.dir.join("d1.json").display()))
        .arg("--dry")
        .arg(format!("2/2={}", f.dir.join("d2.json").display()))
        .arg("--out")
        .arg(&out)
        .status()
        .unwrap();
    assert!(status.success());
    let expected: Value = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    assert_eq!(expected.as_array().unwrap().len(), 2);
    assert_eq!(expected[1]["turbo_hash"], "h2");
}

#[test]
fn expected_set_accepts_package_directories_from_jos_quality() {
    let f = Fixture::new("expect-dirs");
    let dry = json!({"tasks": [
        {"task": "test", "package": "@j-os/web", "directory": "apps/web", "hash": "hw"},
        {"task": "test", "package": "@j-os/cli", "directory": "apps/cli", "hash": "hc"}
    ]});
    std::fs::write(f.dir.join("d.json"), dry.to_string()).unwrap();
    let out = f.dir.join("expected.json");
    let status = Command::new(env!("CARGO_BIN_EXE_jos-coverage"))
        .args(["expect", "--coverage-packages", "apps/web"])
        .arg("--dry")
        .arg(format!("1/1={}", f.dir.join("d.json").display()))
        .arg("--out")
        .arg(&out)
        .status()
        .unwrap();
    assert!(status.success());
    let expected: Value = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    let items = expected.as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["package"], "@j-os/web");
    assert_eq!(items[0]["package_dir"], "apps/web");
}
