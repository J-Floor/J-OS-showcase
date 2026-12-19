//! `completeness.json` for the quality gate (contract in stream D's
//! `jos-quality`): every source file of the package, measured (it has an
//! LCOV record) or unmeasured with the configuration rule that leaves it out.
//! A file the coverage configuration includes but no record covers is an
//! error, never an unmeasured file.

use std::collections::BTreeSet;
use std::path::Path;

use oxc_coverage_types::CoverageMap;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::glob::matches;

const SOURCE_EXTENSIONS: [&str; 6] = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts"];
const SKIPPED_DIRECTORIES: [&str; 3] = ["node_modules", "dist", "coverage"];

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn source_files(dir: &Path, relative: &str, out: &mut Vec<String>) -> Result<(), String> {
    let entries = std::fs::read_dir(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = if relative.is_empty() {
            name.clone()
        } else {
            format!("{relative}/{name}")
        };
        let kind = entry.file_type().map_err(|error| error.to_string())?;
        if kind.is_dir() {
            if !name.starts_with('.') && !SKIPPED_DIRECTORIES.contains(&name.as_str()) {
                source_files(&entry.path(), &path, out)?;
            }
        } else if SOURCE_EXTENSIONS.iter().any(|ext| name.ends_with(ext)) {
            out.push(path);
        }
    }
    Ok(())
}

/// Builds the manifest. `include`/`exclude` are the package's resolved
/// `coverage.include` / `coverage.exclude`, relative to the package.
pub fn build(
    coverage: &CoverageMap,
    package: &str,
    package_root: &Path,
    lcov: &[u8],
    include: &BTreeSet<String>,
    exclude: &BTreeSet<String>,
    shards: (u32, u32),
) -> Result<Value, String> {
    let mut files = Vec::new();
    source_files(package_root, "", &mut files)?;
    let prefix = format!("{}/", package_root.display());
    let measured: Vec<&str> = coverage
        .keys()
        .filter_map(|path| path.strip_prefix(&prefix))
        .collect();
    files.extend(measured.iter().map(|path| (*path).to_owned()));
    files.sort();
    files.dedup();
    let mut entries = Vec::new();
    let mut errors = Vec::new();
    for file in &files {
        if measured.contains(&file.as_str()) {
            let bytes =
                std::fs::read(package_root.join(file)).map_err(|error| error.to_string())?;
            entries.push(json!({ "path": file, "status": "measured", "sha256": hex(&bytes) }));
            continue;
        }
        if let Some(pattern) = exclude.iter().find(|pattern| matches(pattern, file)) {
            entries.push(json!({ "path": file, "status": "unmeasured", "reason": format!("coverage.exclude {pattern}") }));
        } else if !include.iter().any(|pattern| matches(pattern, file)) {
            entries.push(json!({ "path": file, "status": "unmeasured", "reason": "outside coverage.include" }));
        } else {
            errors.push(format!(
                "{package}: {file} is in coverage.include but has no coverage"
            ));
        }
    }
    if !errors.is_empty() {
        return Err(errors.join("\n"));
    }
    Ok(json!({
        "version": 1,
        "package": package,
        "lcov": "lcov.info",
        "lcovSha256": hex(lcov),
        "complete": shards.0 == shards.1 && shards.0 > 0,
        "inputs": { "expected": shards.0, "merged": shards.1 },
        "files": entries,
    }))
}
