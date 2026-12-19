//! Which workspace packages the gate scores, from explicit `jos.tests` metadata in each
//! `package.json`. Discovery is automatic; a package that has a test script and no metadata fails.

use std::fs;
use std::path::Path;

use serde::Deserialize;

use crate::error::{Context, Error, Result};

const SOURCE_ROOTS: [&str; 2] = ["convex", "src"];
pub const EXTRA_DRY_ROOTS: [&str; 3] = ["apps/web/emails/", "apps/web/agreements/", "scripts/"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScoredPackage {
    pub dir: String,
    pub roots: Vec<String>,
}

#[derive(Deserialize, Default)]
struct Manifest {
    #[serde(default)]
    workspaces: Option<Workspaces>,
    #[serde(default)]
    scripts: Scripts,
    #[serde(default)]
    jos: Option<Jos>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Workspaces {
    List(Vec<String>),
    Object {
        #[serde(default)]
        packages: Vec<String>,
    },
}

#[derive(Deserialize)]
struct Jos {
    #[serde(default)]
    tests: Option<TestMetadata>,
}

#[derive(Deserialize)]
struct TestMetadata {
    runner: Option<String>,
    coverage: Option<serde_json::Value>,
    #[serde(rename = "coverageReason")]
    coverage_reason: Option<String>,
}

type Scripts = Option<serde_json::Map<String, serde_json::Value>>;

fn test_script(scripts: &Scripts) -> Option<&str> {
    scripts.as_ref()?.get("test")?.as_str()
}

/// The gate's check: the test script runs turbo-test (directly or via `@j-os/config-vite`'s wrapper).
fn script_runs_turbo_test(scripts: &Scripts) -> bool {
    static TURBO_TEST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let pattern = TURBO_TEST.get_or_init(|| {
        regex::Regex::new(r"(?-u:\b)turbo-test(?-u:\b)|packages/config-vite/src/cli\.ts")
            .expect("valid regex")
    });
    test_script(scripts).is_some_and(|test| pattern.is_match(test))
}

const TEST_RUNNERS: [&str; 2] = ["turbo-test", "bun"];

fn read_manifest(path: &Path) -> Result<Manifest> {
    let text = fs::read_to_string(path).context(|| format!("cannot read {}", path.display()))?;
    serde_json::from_str(&text).context(|| format!("cannot parse {}", path.display()))
}

fn is_directory(path: &Path) -> bool {
    path.is_dir()
}

/// The `dir/*` pattern's parent, or an error for any other pattern shape.
fn pattern_parent(pattern: &str) -> Result<&str> {
    let parent = pattern
        .strip_suffix("/*")
        .filter(|parent| !parent.is_empty() && !parent.contains(['*', '?', '[', ']', '{', '}']));
    parent.ok_or_else(|| {
        Error(format!(
            "Workspace pattern \"{pattern}\" is not of the form dir/*."
        ))
    })
}

fn expand_workspace(root: &Path, pattern: &str) -> Result<Vec<String>> {
    let parent = pattern_parent(pattern)?;
    if !is_directory(&root.join(parent)) {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    let entries = fs::read_dir(root.join(parent)).context(|| format!("cannot list {parent}"))?;
    for entry in entries {
        let entry = entry.context(|| format!("cannot list {parent}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_directory(&root.join(parent).join(&name)) {
            names.push(format!("{parent}/{name}"));
        }
    }
    Ok(names)
}

/// What a package's `jos.tests` metadata says it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Tested {
    /// The tests run on turbo-test: the source is checked for duplication.
    turbo_test: bool,
    /// The package's coverage is risk-scored.
    scored: bool,
}

const NOT_TESTED: Tested = Tested {
    turbo_test: false,
    scored: false,
};

/// The package's test classification, or an error when its metadata is missing or wrong.
fn classify(root: &Path, directory: &str) -> Result<Tested> {
    let manifest_path = root.join(directory).join("package.json");
    if !manifest_path.exists() {
        return Ok(NOT_TESTED);
    }
    let manifest = read_manifest(&manifest_path)?;
    let has_test_script = test_script(&manifest.scripts).is_some_and(|test| !test.is_empty());
    let scripts = manifest.scripts;
    let Some(tests) = manifest.jos.and_then(|jos| jos.tests) else {
        return if has_test_script {
            Err(Error(format!(
                "{directory}/package.json has a test script but no jos.tests metadata (runner and coverage)."
            )))
        } else {
            Ok(NOT_TESTED)
        };
    };
    if !has_test_script {
        return Err(Error(format!(
            "{directory}/package.json declares jos.tests but has no test script."
        )));
    }
    let has_reason = tests
        .coverage_reason
        .as_deref()
        .is_some_and(|reason| !reason.trim().is_empty());
    let coverage = tests.coverage.as_ref().and_then(serde_json::Value::as_bool);
    let runner = tests.runner.as_deref();
    let (Some(runner), Some(coverage)) = (runner, coverage) else {
        return Err(bad_metadata(directory));
    };
    if !TEST_RUNNERS.contains(&runner) {
        return Err(bad_metadata(directory));
    }
    if coverage && runner != "turbo-test" {
        return Err(Error(format!(
            "{directory}/package.json jos.tests: only turbo-test produces coverage."
        )));
    }
    if script_runs_turbo_test(&scripts) {
        if runner != "turbo-test" {
            return Err(Error(format!(
                "{directory}/package.json jos.tests declares runner {runner} but its test script runs turbo-test."
            )));
        }
        if !coverage && !has_reason {
            return Err(Error(format!(
                "{directory}/package.json jos.tests: a turbo-test package must score coverage, or say why not in coverageReason."
            )));
        }
    }
    if coverage && has_reason {
        return Err(Error(format!(
            "{directory}/package.json jos.tests: coverageReason belongs to coverage: false."
        )));
    }
    Ok(Tested {
        turbo_test: runner == "turbo-test",
        scored: coverage,
    })
}

fn bad_metadata(directory: &str) -> Error {
    Error(format!(
        "{directory}/package.json jos.tests needs runner (turbo-test or bun) and a boolean coverage."
    ))
}

fn source_roots_of(root: &Path, directory: &str) -> Vec<String> {
    SOURCE_ROOTS
        .iter()
        .filter(|name| is_directory(&root.join(directory).join(name)))
        .map(|name| (*name).to_string())
        .collect()
}

/// Every workspace package tested with vitest that has a source folder, with whether its coverage
/// is risk-scored, sorted by directory.
fn tested_packages(root: &Path) -> Result<Vec<(ScoredPackage, bool)>> {
    let manifest = read_manifest(&root.join("package.json"))?;
    let patterns = match manifest.workspaces {
        Some(Workspaces::List(list)) => list,
        Some(Workspaces::Object { packages }) => packages,
        None => Vec::new(),
    };
    let mut directories = Vec::new();
    for pattern in &patterns {
        directories.extend(expand_workspace(root, pattern)?);
    }
    let mut packages = Vec::new();
    for directory in directories {
        let tested = classify(root, &directory)?;
        if !tested.turbo_test {
            continue;
        }
        let roots = source_roots_of(root, &directory);
        if !roots.is_empty() {
            packages.push((
                ScoredPackage {
                    dir: directory,
                    roots,
                },
                tested.scored,
            ));
        }
    }
    packages.sort_by(|left, right| left.0.dir.cmp(&right.0.dir));
    Ok(packages)
}

/// Every workspace package whose coverage is risk-scored and that has a source folder, sorted by
/// directory. A vitest package that opted out with a reason is not here; it still is in
/// [`dry_roots`].
pub fn scored_packages(root: &Path) -> Result<Vec<ScoredPackage>> {
    Ok(tested_packages(root)?
        .into_iter()
        .filter(|(_, scored)| *scored)
        .map(|(package, _)| package)
        .collect())
}

/// The path prefixes the duplication gate reads: the source roots of every vitest-tested package,
/// whether or not its coverage is risk-scored, plus the extra roots.
pub fn dry_roots(root: &Path) -> Result<Vec<String>> {
    let mut roots: Vec<String> = tested_packages(root)?
        .iter()
        .flat_map(|(package, _)| {
            package
                .roots
                .iter()
                .map(|name| format!("{}/{name}/", package.dir))
                .collect::<Vec<_>>()
        })
        .collect();
    roots.extend(EXTRA_DRY_ROOTS.iter().map(|root| (*root).to_string()));
    Ok(roots)
}

pub fn is_generated_or_demo(path: &str) -> bool {
    static GENERATED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static DEMO: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let generated = GENERATED
        .get_or_init(|| regex::Regex::new(r"(^|/)(generated|_generated)/").expect("valid regex"));
    let demo = DEMO.get_or_init(|| regex::Regex::new(r"\.demo\.tsx?$").expect("valid regex"));
    generated.is_match(path) || demo.is_match(path)
}

/// Whether a repo-relative path is a source file the duplication gate reads.
pub fn is_dry_file(path: &str, roots: &[String]) -> bool {
    roots.iter().any(|prefix| path.starts_with(prefix.as_str()))
        && path.ends_with(".ts")
        && !path.ends_with(".d.ts")
        && !path.ends_with(".test.ts")
        && !is_generated_or_demo(path)
}

/// The directories of the packages whose coverage the gate scores, for the coverage merger.
pub fn coverage_packages(root: &Path) -> Result<Vec<String>> {
    Ok(scored_packages(root)?
        .into_iter()
        .map(|package| package.dir)
        .collect())
}
