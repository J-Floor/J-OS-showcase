//! End-to-end CRAP gate runs on a throwaway repository: real crapper, real LCOV, real manifest.

use std::fs;
use std::path::Path;
use std::process::Command;

use jos_quality::coverage::{Inputs, MANIFEST_NAME, Manifest, sha256_hex};
use jos_quality::crap::run_package;
use serde_json::Value;

/// A function whose cyclomatic complexity is `branches + 1`, one statement per line.
fn function(name: &str, branches: usize) -> String {
    let mut text = format!("export function {name}(a: number) {{\n");
    for _ in 0..branches {
        text.push_str("\tif (a) {\n\t\ta += 1;\n\t}\n");
    }
    text.push_str("\treturn a;\n}\n");
    text
}

fn line_count(text: &str) -> usize {
    text.lines().count()
}

fn lcov(path: &str, text: &str, hits: usize) -> String {
    let mut out = format!("TN:\nSF:{path}\n");
    for line in 1..=line_count(text) {
        out.push_str(&format!("DA:{line},{hits}\n"));
    }
    out.push_str("end_of_record\n");
    out
}

struct Repo {
    dir: tempfile::TempDir,
    files: Vec<(String, String)>,
}

impl Repo {
    fn new(files: &[(&str, &str)]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("package.json"), r#"{"workspaces":["apps/*"]}"#).unwrap();
        fs::create_dir_all(root.join("apps/p/src")).unwrap();
        fs::write(
            root.join("apps/p/package.json"),
            r#"{"scripts":{"test":"turbo-test"},"jos":{"tests":{"runner":"turbo-test","coverage":true}}}"#,
        )
        .unwrap();
        for (path, text) in files {
            let target = root.join("apps/p").join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, text).unwrap();
        }
        let status = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["init", "-q"])
            .status()
            .unwrap();
        assert!(status.success());
        Self {
            dir,
            files: files
                .iter()
                .map(|(path, text)| ((*path).to_string(), (*text).to_string()))
                .collect(),
        }
    }

    fn root(&self) -> &Path {
        self.dir.path()
    }

    fn coverage_dir(&self) -> std::path::PathBuf {
        self.root().join("apps/p/coverage")
    }

    fn write_lcov(&self, text: &str) {
        fs::create_dir_all(self.coverage_dir()).unwrap();
        fs::write(self.coverage_dir().join("lcov.info"), text).unwrap();
    }

    fn manifest(&self) {
        let lcov_bytes = fs::read(self.coverage_dir().join("lcov.info")).unwrap();
        let lcov_text = String::from_utf8_lossy(&lcov_bytes);
        let scored: Vec<(String, Vec<u8>, bool)> = self
            .files
            .iter()
            .map(|(path, text)| {
                let has_record = lcov_text.contains(&format!("SF:{path}\n"));
                (path.clone(), text.as_bytes().to_vec(), has_record)
            })
            .collect();
        let manifest = Manifest::build(
            "apps/p",
            &lcov_bytes,
            Inputs {
                expected: 3,
                merged: 3,
            },
            &scored,
            "no coverage record in the merged report",
        );
        let json = serde_json::to_string_pretty(&manifest).unwrap();
        fs::write(self.coverage_dir().join(MANIFEST_NAME), format!("{json}\n")).unwrap();
    }

    fn run(&self) -> Result<Vec<String>, String> {
        run_package(self.root(), "apps/p", &self.coverage_dir(), None).map_err(|error| error.0)
    }

    fn edit_manifest(&self, edit: impl FnOnce(&mut Value)) {
        let path = self.coverage_dir().join(MANIFEST_NAME);
        let mut json: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        edit(&mut json);
        fs::write(path, serde_json::to_string(&json).unwrap()).unwrap();
    }
}

#[test]
fn a_score_of_exactly_30_passes_and_one_above_it_fails() {
    // CC 5 with no coverage scores 5*5 + 5 = 30; CC 6 scores 6*6 + 6 = 42.
    let at = function("atThreshold", 4);
    let repo = Repo::new(&[("src/a.ts", &at)]);
    repo.write_lcov(&lcov("src/a.ts", &at, 0));
    repo.manifest();
    assert_eq!(repo.run().unwrap(), Vec::<String>::new());

    let above = function("aboveThreshold", 5);
    let repo = Repo::new(&[("src/a.ts", &above)]);
    repo.write_lcov(&lcov("src/a.ts", &above, 0));
    repo.manifest();
    assert_eq!(
        repo.run().unwrap(),
        ["src/a.ts:1: aboveThreshold scores 42, above 30"]
    );
}

#[test]
fn full_coverage_brings_a_complex_function_below_the_threshold() {
    let text = function("covered", 5);
    let repo = Repo::new(&[("src/a.ts", &text)]);
    repo.write_lcov(&lcov("src/a.ts", &text, 4));
    repo.manifest();
    assert_eq!(repo.run().unwrap(), Vec::<String>::new());
}

#[test]
fn a_file_with_zero_hits_is_measured_not_absent() {
    let text = function("zero", 5);
    let repo = Repo::new(&[("src/a.ts", &text)]);
    repo.write_lcov(&lcov("src/a.ts", &text, 0));
    repo.manifest();
    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(repo.coverage_dir().join(MANIFEST_NAME)).unwrap())
            .unwrap();
    assert_eq!(manifest["files"][0]["status"], "measured");
    assert_eq!(repo.run().unwrap().len(), 1);
}

#[test]
fn a_file_absent_from_the_lcov_must_be_declared_unmeasured_and_scores_zero() {
    let text = function("absent", 5);
    let repo = Repo::new(&[("src/a.ts", &text), ("src/b.ts", &function("other", 0))]);
    repo.write_lcov(&lcov("src/b.ts", &function("other", 0), 1));
    repo.manifest();
    assert_eq!(
        repo.run().unwrap(),
        ["src/a.ts:1: absent scores 42, above 30"]
    );

    repo.edit_manifest(|json| {
        json["files"][0] = serde_json::json!({"path": "src/a.ts", "status": "measured", "sha256": sha256_hex(text.as_bytes())});
    });
    assert!(
        repo.run()
            .unwrap_err()
            .contains("marked measured but the LCOV has no record")
    );

    repo.edit_manifest(|json| {
        json["files"][0] = serde_json::json!({"path": "src/a.ts", "status": "unmeasured"});
    });
    assert!(repo.run().unwrap_err().contains("without a reason"));

    repo.edit_manifest(|json| {
        json["files"].as_array_mut().unwrap().remove(0);
    });
    assert!(repo.run().unwrap_err().contains("does not list src/a.ts"));
}

#[test]
fn incomplete_or_tampered_coverage_is_never_scored() {
    let text = function("f", 0);
    let repo = Repo::new(&[("src/a.ts", &text)]);

    repo.write_lcov(&lcov("src/a.ts", &text, 1));
    assert!(repo.run().unwrap_err().contains("no manifest"));

    repo.manifest();
    assert!(repo.run().is_ok());

    repo.edit_manifest(|json| json["inputs"]["merged"] = 2.into());
    assert!(repo.run().unwrap_err().contains("2 of 3 inputs merged"));
    repo.manifest();

    repo.edit_manifest(|json| json["complete"] = false.into());
    assert!(repo.run().unwrap_err().contains("incomplete"));
    repo.manifest();

    repo.edit_manifest(|json| json["package"] = "apps/other".into());
    assert!(repo.run().unwrap_err().contains("not apps/p"));
    repo.manifest();

    repo.edit_manifest(|json| json["version"] = 2.into());
    assert!(repo.run().unwrap_err().contains("version 2"));
    repo.manifest();

    fs::write(
        repo.coverage_dir().join("lcov.info"),
        lcov("src/a.ts", &text, 9),
    )
    .unwrap();
    assert!(repo.run().unwrap_err().contains("digest"));
    repo.write_lcov(&lcov("src/a.ts", &text, 1));
    repo.manifest();

    fs::write(repo.root().join("apps/p/src/a.ts"), function("f", 1)).unwrap();
    assert!(
        repo.run()
            .unwrap_err()
            .contains("changed after it was measured")
    );
}

#[test]
fn a_manifest_that_lists_a_file_twice_is_refused() {
    let text = function("f", 0);
    let repo = Repo::new(&[("src/a.ts", &text)]);
    repo.write_lcov(&lcov("src/a.ts", &text, 1));
    repo.manifest();
    repo.edit_manifest(|json| {
        let first = json["files"][0].clone();
        json["files"].as_array_mut().unwrap().push(first);
    });
    assert!(repo.run().unwrap_err().contains("twice"));
}

#[test]
fn branch_coverage_wins_over_line_coverage_and_a_missing_line_means_zero() {
    let text = function("branched", 5);
    let repo = Repo::new(&[("src/a.ts", &text)]);
    // All lines hit, but every branch missed: branch coverage is 0%, so CRAP is 42.
    let mut report = lcov("src/a.ts", &text, 1);
    report = report.replace(
        "end_of_record\n",
        "BRDA:2,0,0,0\nBRDA:2,0,1,-\nend_of_record\n",
    );
    repo.write_lcov(&report);
    repo.manifest();
    assert_eq!(repo.run().unwrap().len(), 1);
    // The same file with the branches taken is fully covered.
    let taken = lcov("src/a.ts", &text, 1).replace(
        "end_of_record\n",
        "BRDA:2,0,0,3\nBRDA:2,0,1,2\nend_of_record\n",
    );
    repo.write_lcov(&taken);
    repo.manifest();
    assert!(repo.run().unwrap().is_empty());
}

#[test]
fn the_manifest_digest_is_the_sha256_of_the_lcov() {
    let text = function("f", 0);
    let repo = Repo::new(&[("src/a.ts", &text)]);
    let report = lcov("src/a.ts", &text, 1);
    repo.write_lcov(&report);
    repo.manifest();
    let manifest: Manifest =
        serde_json::from_str(&fs::read_to_string(repo.coverage_dir().join(MANIFEST_NAME)).unwrap())
            .unwrap();
    assert_eq!(manifest.lcov_sha256, sha256_hex(report.as_bytes()));
}

#[test]
fn a_stale_or_unreasoned_crap_ignore_is_caught_end_to_end() {
    let text = format!(
        "// crap-ignore\n{}\n// crap-ignore -- nothing below needs it\n{}",
        function("a", 5),
        function("b", 0)
    );
    let repo = Repo::new(&[("src/a.ts", &text)]);
    repo.write_lcov(&lcov("src/a.ts", &text, 0));
    repo.manifest();
    let problems = repo.run().unwrap();
    assert!(
        problems
            .iter()
            .any(|problem| problem.contains("src/a.ts:1: crap-ignore needs a reason")),
        "{problems:?}"
    );
    assert!(
        problems
            .iter()
            .any(|problem| problem.contains("stale crap-ignore")),
        "{problems:?}"
    );
    // The reasonless ignore still covers the function below it; the missing reason is the problem.
    assert!(
        !problems.iter().any(|problem| problem.contains("scores")),
        "{problems:?}"
    );
}

#[test]
fn only_changed_files_are_reported_when_a_list_is_given() {
    let big = function("big", 5);
    let repo = Repo::new(&[("src/a.ts", &big), ("src/b.ts", &function("bigger", 6))]);
    let report = format!(
        "{}{}",
        lcov("src/a.ts", &big, 0),
        lcov("src/b.ts", &function("bigger", 6), 0)
    );
    repo.write_lcov(&report);
    repo.manifest();
    let changed: std::collections::HashSet<String> = ["apps/p/src/b.ts", "README.md"]
        .iter()
        .map(|path| (*path).to_string())
        .collect();
    let problems =
        run_package(repo.root(), "apps/p", &repo.coverage_dir(), Some(&changed)).unwrap();
    assert_eq!(problems, ["src/b.ts:1: bigger scores 56, above 30"]);
    assert_eq!(repo.run().unwrap().len(), 2);
}
