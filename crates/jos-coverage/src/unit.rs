//! A `jos-test-run/1` run unit: one test runner invocation (package, shard,
//! attempt) as the runner wrote it. Loading a unit verifies everything the
//! runner bound together; any gap is a corrupt report, never "no tests".

use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use oxc_coverage_v8::V8FunctionCoverage;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// The interface versions this consumer reads (v2 only adds fields).
pub const SCHEMAS: [&str; 2] = ["jos-test-run/2", "jos-test-run/1"];

#[derive(Debug, Clone, Deserialize)]
pub struct Shard {
    pub index: u32,
    pub total: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RunBinding {
    pub schema: String,
    pub package: String,
    pub package_dir: String,
    pub runtime_digest: String,
    /// `None` outside turbo; never matches an expected task hash.
    pub turbo_hash: Option<String>,
    pub git_sha: Option<String>,
    pub shard: Shard,
    pub attempt: u32,
    /// The resolved Vitest config (interface §2.1).
    pub config: ResolvedConfig,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ResolvedConfig {
    pub projects: Vec<ProjectConfig>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProjectConfig {
    pub coverage: CoverageConfig,
}

impl RunBinding {
    /// The package's coverage include/exclude; every project must agree
    /// (Vitest has one coverage config per run).
    pub fn coverage(&self) -> Result<&CoverageConfig, String> {
        let first = self
            .config
            .projects
            .first()
            .ok_or("run.json config has no projects")?;
        if self
            .config
            .projects
            .iter()
            .any(|project| project.coverage != first.coverage)
        {
            return Err("run.json projects disagree on coverage include/exclude".to_owned());
        }
        Ok(&first.coverage)
    }
}

/// The package's resolved `coverage.include` / `coverage.exclude` (test
/// files excluded), relative to the package. Sets: a file matches any pattern,
/// and Vitest resolves projects concurrently, so the order differs per run.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct CoverageConfig {
    pub include: BTreeSet<String>,
    pub exclude: BTreeSet<String>,
}

#[derive(Debug, Deserialize)]
struct Done {
    schema: String,
    events_sha256: String,
    events: usize,
    coverage_sha256: String,
}

/// A module as V8 ran it.
#[derive(Debug, Clone, Deserialize)]
pub struct Source {
    pub path: String,
    pub transformed_sha256: String,
    pub map_sha256: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub wrapper: Wrapper,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Wrapper {
    #[serde(default)]
    pub prefix_utf16: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Script {
    pub url: String,
    pub path: String,
    pub transformed_sha256: String,
    /// Wrapper length of this script; the source record's when absent.
    #[serde(default)]
    pub wrapper_utf16: Option<u32>,
    pub functions: Vec<V8FunctionCoverage>,
}

/// One precise-coverage flush.
#[derive(Debug, Clone, Deserialize)]
pub struct Flush {
    pub seq: u64,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub environment: String,
    pub scripts: Vec<Script>,
}

#[derive(Debug)]
pub struct Unit {
    pub dir: PathBuf,
    pub run: RunBinding,
    pub sources: Vec<Source>,
    pub flushes: Vec<Flush>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut hex, byte| {
            let _ = write!(hex, "{byte:02x}");
            hex
        })
}

fn read(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    std::fs::read(dir.join(name))
        .map_err(|error| format!("{}: cannot read {name}: {error}", dir.display()))
}

fn parse<T: for<'de> Deserialize<'de>>(dir: &Path, name: &str, bytes: &[u8]) -> Result<T, String> {
    serde_json::from_slice(bytes)
        .map_err(|error| format!("{}: {name} is not valid: {error}", dir.display()))
}

impl Unit {
    /// Loads and verifies a unit: schema, completion marker, event log hash,
    /// and the hash of every coverage flush and source it references.
    pub fn load(dir: &Path) -> Result<Self, String> {
        let at = dir.display();
        let run: RunBinding = parse(dir, "run.json", &read(dir, "run.json")?)?;
        if !SCHEMAS.contains(&run.schema.as_str()) {
            return Err(format!(
                "{at}: schema {:?}, expected one of {SCHEMAS:?}",
                run.schema
            ));
        }
        let done_bytes =
            read(dir, "DONE").map_err(|_| format!("{at}: incomplete run (no DONE marker)"))?;
        let done: Done = parse(dir, "DONE", &done_bytes)?;
        if done.schema != run.schema {
            return Err(format!(
                "{at}: DONE schema {:?} differs from run.json {:?}",
                done.schema, run.schema
            ));
        }
        let events = read(dir, "events.jsonl")?;
        if sha256_hex(&events) != done.events_sha256 {
            return Err(format!("{at}: events.jsonl does not match its DONE hash"));
        }
        let mut sources = Vec::new();
        let mut flushes = Vec::new();
        let mut count = 0;
        for line in std::str::from_utf8(&events)
            .map_err(|_| format!("{at}: events.jsonl is not UTF-8"))?
            .lines()
        {
            count += 1;
            let event: Value =
                serde_json::from_str(line).map_err(|error| format!("{at}: bad event: {error}"))?;
            match event["t"].as_str() {
                Some("source") => sources.push(
                    serde_json::from_value(event)
                        .map_err(|error| format!("{at}: bad source record: {error}"))?,
                ),
                Some("coverage") => flushes.push(Self::flush(dir, &event)?),
                _ => {}
            }
        }
        if count != done.events {
            return Err(format!("{at}: {count} events, DONE says {}", done.events));
        }
        Self::verify_artefacts(dir, &done.coverage_sha256)?;
        let unit = Self {
            dir: dir.to_owned(),
            run,
            sources,
            flushes,
        };
        unit.verify_sources()?;
        Ok(unit)
    }

    fn flush(dir: &Path, event: &Value) -> Result<Flush, String> {
        let name = event["path"]
            .as_str()
            .ok_or_else(|| format!("{}: coverage record without path", dir.display()))?;
        let bytes = read(dir, name)?;
        if Some(sha256_hex(&bytes).as_str()) != event["sha256"].as_str() {
            return Err(format!(
                "{}: {name} does not match its recorded hash",
                dir.display()
            ));
        }
        let mut deserializer = serde_json::Deserializer::from_slice(&bytes);
        deserializer.disable_recursion_limit();
        Flush::deserialize(&mut deserializer)
            .map_err(|error| format!("{}: {name} is not valid: {error}", dir.display()))
    }

    /// `DONE.coverage_sha256`: sha256 over the sorted `name\0sha256` lines
    /// of every coverage flush and source file, joined by `\n`, so a dropped
    /// or swapped artefact shows.
    fn verify_artefacts(dir: &Path, expected: &str) -> Result<(), String> {
        let mut names = Vec::new();
        for sub in ["coverage", "sources"] {
            let Ok(entries) = std::fs::read_dir(dir.join(sub)) else {
                continue;
            };
            for entry in entries {
                let entry = entry.map_err(|error| error.to_string())?;
                names.push(format!("{sub}/{}", entry.file_name().to_string_lossy()));
            }
        }
        names.sort();
        let mut lines = Vec::new();
        for name in &names {
            lines.push(format!("{name}\0{}", sha256_hex(&read(dir, name)?)));
        }
        if sha256_hex(lines.join("\n").as_bytes()) != expected {
            return Err(format!(
                "{}: coverage artefacts do not match DONE",
                dir.display()
            ));
        }
        Ok(())
    }

    fn verify_sources(&self) -> Result<(), String> {
        for source in &self.sources {
            let code = self.code(source)?;
            if sha256_hex(code.as_bytes()) != source.transformed_sha256 {
                return Err(format!(
                    "{}: source of {} does not match its hash",
                    self.dir.display(),
                    source.path
                ));
            }
            if let Some(map) = &source.map_sha256
                && sha256_hex(&read(&self.dir, &format!("sources/{map}.map"))?) != *map
            {
                return Err(format!(
                    "{}: source map of {} does not match its hash",
                    self.dir.display(),
                    source.path
                ));
            }
        }
        for flush in &self.flushes {
            for script in &flush.scripts {
                if !self
                    .sources
                    .iter()
                    .any(|source| source.transformed_sha256 == script.transformed_sha256)
                {
                    return Err(format!(
                        "{}: coverage of {} references code with no source record",
                        self.dir.display(),
                        script.path
                    ));
                }
            }
        }
        Ok(())
    }

    /// The source record of the code with this hash.
    pub fn source(&self, sha: &str) -> Result<&Source, String> {
        self.sources
            .iter()
            .find(|source| source.transformed_sha256 == sha)
            .ok_or_else(|| format!("{}: no source record for code {sha}", self.dir.display()))
    }

    pub fn code(&self, source: &Source) -> Result<String, String> {
        String::from_utf8(read(
            &self.dir,
            &format!("sources/{}.js", source.transformed_sha256),
        )?)
        .map_err(|_| {
            format!(
                "{}: source of {} is not UTF-8",
                self.dir.display(),
                source.path
            )
        })
    }

    pub fn map(&self, source: &Source) -> Result<Option<String>, String> {
        let Some(map) = &source.map_sha256 else {
            return Ok(None);
        };
        String::from_utf8(read(&self.dir, &format!("sources/{map}.map"))?)
            .map(Some)
            .map_err(|_| {
                format!(
                    "{}: source map of {} is not UTF-8",
                    self.dir.display(),
                    source.path
                )
            })
    }
}

/// Every unit directory (a directory holding `run.json`) below `root`.
/// Skips symlinks and `node_modules` directories so workspace package symlinks
/// never cause the same run unit to be loaded twice.
pub fn find_units(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut found = Vec::new();
    let mut pending = vec![root.to_owned()];
    while let Some(dir) = pending.pop() {
        if dir.join("run.json").is_file() {
            found.push(dir);
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let file_type = entry.file_type().map_err(|error| error.to_string())?;
            if !file_type.is_dir() || entry.file_name() == "node_modules" {
                continue;
            }
            pending.push(entry.path());
        }
    }
    found.sort();
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::find_units;

    #[test]
    fn find_units_skips_node_modules_and_symlinks() {
        let root = std::env::temp_dir().join(format!("jos-find-units-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let real_unit = root.join("packages/ui/.turbo-test/run");
        let nm_unit = root.join("node_modules/@j-os/ui/.turbo-test/run");
        std::fs::create_dir_all(&real_unit).unwrap();
        std::fs::create_dir_all(&nm_unit).unwrap();
        std::fs::write(real_unit.join("run.json"), "{}").unwrap();
        std::fs::write(nm_unit.join("run.json"), "{}").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("packages/ui"), root.join("linked-ui")).unwrap();
        }

        let found = find_units(&root).unwrap();
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(found, vec![real_unit]);
    }
}
