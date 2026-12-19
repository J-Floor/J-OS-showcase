//! Reading the repository: tracked source listings and file contents.

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::process::Command;

use crate::error::{Context, Error, Result};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub path: String,
    pub text: String,
}

/// The files under `directory` that git tracks or would track (untracked and not ignored),
/// relative to `repo_root`, unique and existing.
pub fn tracked_files(repo_root: &Path, directory: &str) -> Result<Vec<String>> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo_root)
        .args([
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            directory,
        ])
        .output()
        .context(|| "cannot run git".to_string())?;
    if !output.status.success() {
        return Err(Error(format!(
            "git ls-files failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    let listing = String::from_utf8_lossy(&output.stdout);
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for path in listing.split('\0').filter(|path| !path.is_empty()) {
        if seen.insert(path.to_string()) && repo_root.join(path).exists() {
            files.push(path.to_string());
        }
    }
    Ok(files)
}

/// Reads each file; the stored path drops `prefix`. Invalid UTF-8 becomes U+FFFD, as in Node.
pub fn read_sources(repo_root: &Path, paths: &[String], prefix: &str) -> Result<Vec<Source>> {
    paths
        .iter()
        .map(|path| {
            let bytes = fs::read(repo_root.join(path)).context(|| format!("cannot read {path}"))?;
            Ok(Source {
                path: path.strip_prefix(prefix).unwrap_or(path).to_string(),
                text: String::from_utf8_lossy(&bytes).into_owned(),
            })
        })
        .collect()
}
