//! Duplication gate. dryer finds the duplicate pairs over the tracked `.ts` sources; the gate
//! applies the `dry-ignore` comments and reports every pair no ignore covers.

use std::path::Path;

use dryer_core::discover::resolve_path;
use dryer_core::scan::scan_and_find_duplicates_resolved;

use crate::error::Result;
use crate::ignores::IgnoreBook;
use crate::inventory::{dry_roots, is_dry_file};
use crate::repo::{Source, read_sources, tracked_files};

pub const THRESHOLD: f64 = 0.82;
pub const MIN_LINES: usize = 4;
pub const MIN_NODES: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Side {
    pub file: String,
    pub start_line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DryPair {
    pub left: Side,
    pub right: Side,
}

pub fn check_dry(pairs: &[DryPair], sources: &[Source]) -> Vec<String> {
    let paths: std::collections::HashSet<&str> =
        sources.iter().map(|source| source.path.as_str()).collect();
    let all: Vec<&Source> = sources.iter().collect();
    let mut book = IgnoreBook::new(&all, "dry-ignore");
    let mut problems = book.missing_reasons();
    for DryPair { left, right } in pairs {
        if !paths.contains(left.file.as_str()) || !paths.contains(right.file.as_str()) {
            problems.push(format!(
                "cannot resolve pair {} and {}",
                left.file, right.file
            ));
            continue;
        }
        let matching: Vec<usize> = book
            .ignores
            .iter()
            .enumerate()
            .filter(|(_, ignore)| {
                (ignore.path == left.file && ignore.line + 1 == left.start_line)
                    || (ignore.path == right.file && ignore.line + 1 == right.start_line)
            })
            .map(|(index, _)| index)
            .collect();
        for index in &matching {
            book.mark_used(*index);
        }
        if matching.is_empty() {
            problems.push(format!(
                "duplicate: {}:{} and {}:{}",
                left.file, left.start_line, right.file, right.start_line
            ));
        }
    }
    problems.extend(book.stale());
    problems
}

/// The tracked `.ts` files the duplication gate reads, repo-relative.
pub fn dry_files(repo_root: &Path) -> Result<Vec<String>> {
    let roots = dry_roots(repo_root)?;
    Ok(tracked_files(repo_root, ".")?
        .into_iter()
        .filter(|path| is_dry_file(path, &roots))
        .collect())
}

/// The duplicate pairs dryer finds in `paths`, with no cache and no project command.
pub fn find_pairs(repo_root: &Path, paths: &[String]) -> (Vec<DryPair>, Vec<String>) {
    let root = resolve_path(repo_root);
    let mut files: Vec<_> = paths
        .iter()
        .map(|path| resolve_path(&repo_root.join(path)))
        .collect();
    files.sort_by_key(|path| path.to_string_lossy().into_owned());
    files.dedup();
    let (_scanned, duplicates, warnings) =
        scan_and_find_duplicates_resolved(&files, &root, MIN_LINES, MIN_NODES, THRESHOLD, false);
    let pairs = duplicates
        .into_iter()
        .map(|duplicate| DryPair {
            left: Side {
                file: duplicate.left.file,
                start_line: duplicate.left.start_line,
            },
            right: Side {
                file: duplicate.right.file,
                start_line: duplicate.right.start_line,
            },
        })
        .collect();
    (pairs, warnings)
}

pub fn run(repo_root: &Path) -> Result<Vec<String>> {
    let paths = dry_files(repo_root)?;
    let sources = read_sources(repo_root, &paths, "")?;
    let (pairs, warnings) = find_pairs(repo_root, &paths);
    for warning in warnings {
        eprintln!("dryer: {warning}");
    }
    Ok(check_dry(&pairs, &sources))
}
