//! The coverage input of the CRAP gate: one merged LCOV per package and a completeness manifest
//! that says what the LCOV covers. The gate never scores from coverage it cannot vouch for.
//!
//! Manifest (`completeness.json`, next to `lcov.info`), written by whoever merged the coverage:
//!
//! ```json
//! { "version": 1, "package": "apps/web", "lcov": "lcov.info", "lcovSha256": "<hex>",
//!   "complete": true, "inputs": { "expected": 3, "merged": 3 },
//!   "files": [ { "path": "src/a.ts", "sha256": "<hex of the source>", "status": "measured" },
//!              { "path": "src/b.ts", "status": "unmeasured", "reason": "vitest setup file" } ] }
//! ```
//!
//! A file with an LCOV record and no hits is valid zero coverage. A file with no record is only
//! accepted when the manifest says `unmeasured` with a reason, and it then scores as 0%.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{Context, Error, Result};

pub const MANIFEST_VERSION: u32 = 1;
pub const LCOV_NAME: &str = "lcov.info";
pub const MANIFEST_NAME: &str = "completeness.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Measured,
    Unmeasured,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFile {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    pub status: FileStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Inputs {
    pub expected: u32,
    pub merged: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    pub package: String,
    pub lcov: String,
    pub lcov_sha256: String,
    pub complete: bool,
    pub inputs: Inputs,
    pub files: Vec<ManifestFile>,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// A package's coverage as read from disk, checked once.
pub struct PackageCoverage {
    pub lcov_text: String,
    pub files: BTreeMap<String, ManifestFile>,
}

/// Reads the manifest and LCOV of `package`, and checks everything that does not need the
/// scored source list: version, package, completeness flag, inputs merged, LCOV digest.
pub fn load(package: &str, coverage_dir: &Path) -> Result<PackageCoverage> {
    let manifest_path = coverage_dir.join(MANIFEST_NAME);
    let text = fs::read_to_string(&manifest_path).context(|| {
        format!(
            "coverage for {package} is incomplete: no manifest at {}",
            manifest_path.display()
        )
    })?;
    let manifest: Manifest = serde_json::from_str(&text)
        .context(|| format!("coverage manifest {} is not valid", manifest_path.display()))?;
    check_header(package, &manifest)?;
    let lcov_path = coverage_dir.join(&manifest.lcov);
    let lcov_bytes = fs::read(&lcov_path).context(|| {
        format!(
            "coverage for {package} is incomplete: cannot read {}",
            lcov_path.display()
        )
    })?;
    if sha256_hex(&lcov_bytes) != manifest.lcov_sha256 {
        return Err(Error(format!(
            "coverage for {package} is incomplete: {} does not match the manifest digest",
            lcov_path.display()
        )));
    }
    let mut files = BTreeMap::new();
    for file in manifest.files {
        if files.insert(file.path.clone(), file.clone()).is_some() {
            return Err(Error(format!(
                "coverage manifest for {package} lists {} twice",
                file.path
            )));
        }
    }
    Ok(PackageCoverage {
        lcov_text: String::from_utf8_lossy(&lcov_bytes).into_owned(),
        files,
    })
}

fn check_header(package: &str, manifest: &Manifest) -> Result<()> {
    if manifest.version != MANIFEST_VERSION {
        return Err(Error(format!(
            "coverage manifest for {package} has version {}, expected {MANIFEST_VERSION}",
            manifest.version
        )));
    }
    if manifest.package != package {
        return Err(Error(format!(
            "coverage manifest is for {}, not {package}",
            manifest.package
        )));
    }
    if !manifest.complete
        || manifest.inputs.expected == 0
        || manifest.inputs.merged != manifest.inputs.expected
    {
        return Err(Error(format!(
            "coverage for {package} is incomplete: {} of {} inputs merged",
            manifest.inputs.merged, manifest.inputs.expected
        )));
    }
    Ok(())
}

/// Checks one scored file against the manifest and whether the LCOV has a record for it.
/// A measured file needs a record and a matching source hash; an unmeasured one needs a reason
/// and no record, and scores as 0%.
pub fn check_file(
    package: &str,
    path: &str,
    source: &[u8],
    manifest: &BTreeMap<String, ManifestFile>,
    has_record: bool,
) -> Result<()> {
    let Some(entry) = manifest.get(path) else {
        return Err(Error(format!(
            "coverage for {package} is incomplete: the manifest does not list {path}"
        )));
    };
    match entry.status {
        FileStatus::Measured => {
            if !has_record {
                return Err(Error(format!(
                    "coverage for {package} is incomplete: {path} is marked measured but the LCOV has no record for it"
                )));
            }
            match &entry.sha256 {
                Some(hash) if *hash == sha256_hex(source) => Ok(()),
                Some(_) => Err(Error(format!(
                    "coverage for {package} is stale: {path} changed after it was measured"
                ))),
                None => Err(Error(format!(
                    "coverage manifest for {package} has no sha256 for measured file {path}"
                ))),
            }
        }
        FileStatus::Unmeasured => {
            if entry
                .reason
                .as_deref()
                .is_none_or(|reason| reason.trim().is_empty())
            {
                return Err(Error(format!(
                    "coverage manifest for {package} marks {path} unmeasured without a reason"
                )));
            }
            if has_record {
                return Err(Error(format!(
                    "coverage for {package} is inconsistent: {path} is marked unmeasured but the LCOV has a record for it"
                )));
            }
            Ok(())
        }
    }
}

impl Manifest {
    /// Builds a manifest for `package` from a merged LCOV and the scored files' sources.
    /// A scored file with no LCOV record is listed `unmeasured` with `reason`; the caller states
    /// how many coverage inputs were expected and merged.
    pub fn build(
        package: &str,
        lcov_bytes: &[u8],
        inputs: Inputs,
        scored: &[(String, Vec<u8>, bool)],
        reason: &str,
    ) -> Self {
        Self {
            version: MANIFEST_VERSION,
            package: package.to_string(),
            lcov: LCOV_NAME.to_string(),
            lcov_sha256: sha256_hex(lcov_bytes),
            complete: inputs.expected > 0 && inputs.merged == inputs.expected,
            inputs,
            files: scored
                .iter()
                .map(|(path, source, has_record)| ManifestFile {
                    path: path.clone(),
                    sha256: has_record.then(|| sha256_hex(source)),
                    status: if *has_record {
                        FileStatus::Measured
                    } else {
                        FileStatus::Unmeasured
                    },
                    reason: (!has_record).then(|| reason.to_string()),
                })
                .collect(),
        }
    }
}
