//! CRAP gate. crapper scores every function in a package's source roots from one merged LCOV;
//! the gate resolves each entry to its source, applies `crap-ignore` and reports the rest.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use crapper_lib::analyze::analyze_files;
use crapper_lib::coverage::{CoverageBundle, parse_lcov};
use crapper_lib::discover::{iter_source_files, language_of};
use crapper_lib::languages::typescript::set_python_parity;

use crate::coverage;
use crate::error::{Context, Error, Result};
use crate::ignores::IgnoreBook;
use crate::inventory::{is_generated_or_demo, scored_packages};
use crate::repo::{Source, read_sources, tracked_files};
use crate::syntax::{FunctionInfo, functions_in};

pub const CRAP_THRESHOLD: f64 = 30.0;

/// The part of a crapper row the gate reads.
#[derive(Debug, Clone, PartialEq)]
pub struct CrapEntry {
    pub name: String,
    pub namespace: String,
    pub crap: Option<f64>,
}

fn namespace_of(path: &str) -> String {
    let stem = path
        .strip_suffix(".tsx")
        .or_else(|| path.strip_suffix(".ts"))
        .unwrap_or(path);
    stem.strip_prefix("src/").unwrap_or(stem).replace('/', ".")
}

/// crapper names a method's namespace after its module plus the class.
fn resolve_source<'a>(
    namespace: &str,
    by_namespace: &HashMap<String, Vec<&'a Source>>,
) -> Option<(&'a Source, Option<String>)> {
    if let Some(direct) = by_namespace.get(namespace) {
        return (direct.len() == 1).then(|| (direct[0], None));
    }
    let cut = namespace.rfind('.');
    let parent = by_namespace.get(&namespace[..cut.unwrap_or(0)])?;
    (parent.len() == 1).then(|| {
        (
            parent[0],
            Some(namespace[cut.map_or(0, |at| at + 1)..].to_string()),
        )
    })
}

struct CrapContext<'a> {
    by_namespace: HashMap<String, Vec<&'a Source>>,
    threshold: f64,
    only: Option<&'a HashSet<String>>,
    book: IgnoreBook,
    functions: HashMap<String, Vec<FunctionInfo>>,
}

impl CrapContext<'_> {
    fn functions_of(&mut self, source: &Source) -> &[FunctionInfo] {
        self.functions
            .entry(source.path.clone())
            .or_insert_with(|| functions_in(&source.path, &source.text))
    }

    /// The problem one crapper entry raises, if any; marks the ignore it uses.
    fn problem(&mut self, entry: &CrapEntry) -> Option<String> {
        let Some((source, owner)) = resolve_source(&entry.namespace, &self.by_namespace) else {
            return Some(format!(
                "cannot resolve namespace {} ({})",
                entry.namespace, entry.name
            ));
        };
        if self.only.is_some_and(|only| !only.contains(&source.path)) {
            return None;
        }
        let crap = entry.crap?;
        if crap <= self.threshold || is_generated_or_demo(&source.path) {
            return None;
        }
        let found = self
            .functions_of(source)
            .iter()
            .find(|candidate| candidate.name == entry.name && candidate.owner == owner)
            .cloned();
        let Some(found) = found else {
            return Some(format!(
                "cannot resolve function {} in {}",
                entry.name, source.path
            ));
        };
        if found.has_jsx {
            return None;
        }
        if self.book.use_at(&source.path, found.line - 1).is_some() {
            return None;
        }
        Some(format!(
            "{}:{}: {} scores {crap}, above {}",
            source.path, found.line, entry.name, self.threshold
        ))
    }
}

/// The problems in `entries`: no-reason ignores first, then each entry's problem in order, then
/// the ignores nothing used. With `only`, entries of other files are skipped and so are their
/// ignores.
pub fn check_crap(
    entries: &[CrapEntry],
    sources: &[Source],
    threshold: f64,
    only: Option<&HashSet<String>>,
) -> Vec<String> {
    let mut by_namespace: HashMap<String, Vec<&Source>> = HashMap::new();
    for source in sources {
        by_namespace
            .entry(namespace_of(&source.path))
            .or_default()
            .push(source);
    }
    let scored: Vec<&Source> = sources
        .iter()
        .filter(|source| only.is_none_or(|only| only.contains(&source.path)))
        .collect();
    let book = IgnoreBook::new(&scored, "crap-ignore");
    let missing_reasons = book.missing_reasons();
    let mut context = CrapContext {
        by_namespace,
        threshold,
        only,
        book,
        functions: HashMap::new(),
    };
    let problems: Vec<String> = entries
        .iter()
        .filter_map(|entry| context.problem(entry))
        .collect();
    let mut all = missing_reasons;
    all.extend(problems);
    all.extend(context.book.stale());
    all
}

/// The files crapper scores in a package: its own source walk over the package roots, in
/// Python-parity mode so the list is the one the Python crapper scored.
fn scored_files(package_root: &Path, roots: &[String]) -> Vec<PathBuf> {
    set_python_parity(true);
    let walked: Vec<PathBuf> = roots.iter().map(|root| package_root.join(root)).collect();
    iter_source_files(&walked)
}

fn relative_to(root: &Path, file: &Path) -> String {
    file.strip_prefix(root)
        .unwrap_or(file)
        .to_string_lossy()
        .replace('\\', "/")
}

/// The package-relative paths among `changed` (repo-relative lines of `git diff --name-only`).
fn changed_in(changed: &HashSet<String>, prefix: &str) -> HashSet<String> {
    changed
        .iter()
        .filter_map(|path| path.strip_prefix(prefix))
        .map(str::to_string)
        .collect()
}

/// The repo-relative paths listed in a changed-files file, one per line.
pub fn read_changed_list(list_file: &Path) -> Result<HashSet<String>> {
    let listing =
        fs::read_to_string(list_file).context(|| format!("cannot read {}", list_file.display()))?;
    Ok(listing.split('\n').map(str::to_string).collect())
}

/// Scores one package from its merged coverage and returns the problems found.
/// `package` is repo-relative, `coverage_dir` holds `lcov.info` and `completeness.json`, and
/// `changed` limits the report to those repo-relative files.
pub fn run_package(
    repo_root: &Path,
    package: &str,
    coverage_dir: &Path,
    changed: Option<&HashSet<String>>,
) -> Result<Vec<String>> {
    let package = package.trim_end_matches('/');
    let prefix = format!("{package}/");
    let roots = scored_packages(repo_root)?
        .into_iter()
        .find(|candidate| candidate.dir == package)
        .map(|candidate| candidate.roots)
        .ok_or_else(|| Error(format!("Unknown package: {package}")))?;
    let only = changed.map(|changed| changed_in(changed, &prefix));
    let paths: Vec<String> = tracked_files(repo_root, package)?
        .into_iter()
        .filter(|path| {
            (path.ends_with(".ts") || path.ends_with(".tsx"))
                && !path.ends_with(".test.ts")
                && !path.ends_with(".test.tsx")
                && !path.ends_with(".d.ts")
                && !path.ends_with(".d.tsx")
        })
        .collect();
    let sources = read_sources(repo_root, &paths, &prefix)?;

    let package_root = fs::canonicalize(repo_root.join(package))
        .context(|| format!("cannot resolve {package}"))?;
    let files = scored_files(&package_root, &roots);
    for file in &files {
        if language_of(file) != Some("typescript") {
            return Err(Error(format!(
                "{}: the quality gate scores TypeScript only",
                relative_to(&package_root, file)
            )));
        }
    }

    let coverage = coverage::load(package, coverage_dir)?;
    let mut bundle = CoverageBundle::default();
    bundle.lcov = parse_lcov(&coverage.lcov_text);
    let relative: Vec<String> = files
        .iter()
        .map(|file| relative_to(&package_root, file))
        .collect();
    bundle.bind_sources(&relative);
    for (file, path) in files.iter().zip(&relative) {
        let bytes = fs::read(file).context(|| format!("cannot read {path}"))?;
        let has_record = bundle.has_coverage_for_entry(path, "typescript", "", "");
        coverage::check_file(package, path, &bytes, &coverage.files, has_record)?;
    }

    let entries: Vec<CrapEntry> = analyze_files(&files, &package_root, Some(&mut bundle))
        .into_iter()
        .map(|entry| CrapEntry {
            name: entry.name,
            namespace: entry.namespace,
            crap: entry.crap,
        })
        .collect();
    if entries.is_empty() {
        return Err(Error("crapper found no functions to score.".to_string()));
    }
    Ok(check_crap(
        &entries,
        &sources,
        CRAP_THRESHOLD,
        only.as_ref(),
    ))
}
