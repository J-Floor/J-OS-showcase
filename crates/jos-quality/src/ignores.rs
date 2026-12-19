//! The `dry-ignore` and `crap-ignore` comments. Neither tool has an ignore syntax, so the gate
//! reads `// <marker> -- <reason>` on the line directly above the code it covers.

use std::collections::HashSet;

use regex::Regex;

use crate::repo::Source;

/// JavaScript's `\s`, which the original gate used, differs from Unicode White_Space.
const JS_SPACE: &str = r"\t\n\x0B\f\r \u{00a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IgnoreComment {
    pub path: String,
    pub line: usize,
    pub reason: Option<String>,
}

fn line_splitter() -> Regex {
    Regex::new("\r\n|[\r\n\u{2028}\u{2029}]").expect("valid line splitter")
}

fn ignore_pattern(marker: &str) -> Regex {
    let space = format!("[{JS_SPACE}]");
    let not_space = format!("[^{JS_SPACE}]");
    Regex::new(&format!(
        "^{space}*//{space}*{marker}(?-u:\\b)(?:{space}+--{space}+({not_space}.*))?{space}*$"
    ))
    .expect("valid ignore pattern")
}

pub fn ignores_in(source: &Source, marker: &str) -> Vec<IgnoreComment> {
    let pattern = ignore_pattern(marker);
    line_splitter()
        .split(&source.text)
        .enumerate()
        .filter_map(|(index, text)| {
            pattern.captures(text).map(|captures| IgnoreComment {
                path: source.path.clone(),
                line: index + 1,
                reason: captures.get(1).map(|reason| reason.as_str().to_string()),
            })
        })
        .collect()
}

/// Collects the ignore comments of one kind, reports those with no reason, and later reports
/// those nothing used.
pub struct IgnoreBook {
    marker: &'static str,
    pub ignores: Vec<IgnoreComment>,
    used: HashSet<usize>,
}

impl IgnoreBook {
    pub fn new(sources: &[&Source], marker: &'static str) -> Self {
        Self {
            marker,
            ignores: sources
                .iter()
                .flat_map(|source| ignores_in(source, marker))
                .collect(),
            used: HashSet::new(),
        }
    }

    pub fn missing_reasons(&self) -> Vec<String> {
        self.ignores
            .iter()
            .filter(|ignore| ignore.reason.is_none())
            .map(|ignore| {
                format!(
                    "{}:{}: {} needs a reason after --",
                    ignore.path, ignore.line, self.marker
                )
            })
            .collect()
    }

    /// The index of the first ignore at `path` on `line`, marked used.
    pub fn use_at(&mut self, path: &str, line: usize) -> Option<usize> {
        let index = self
            .ignores
            .iter()
            .position(|ignore| ignore.path == path && ignore.line == line)?;
        self.used.insert(index);
        Some(index)
    }

    pub fn mark_used(&mut self, index: usize) {
        self.used.insert(index);
    }

    pub fn stale(&self) -> Vec<String> {
        self.ignores
            .iter()
            .enumerate()
            .filter(|(index, ignore)| !self.used.contains(index) && ignore.reason.is_some())
            .map(|(_, ignore)| {
                format!(
                    "{}:{}: stale {}, remove it",
                    ignore.path, ignore.line, self.marker
                )
            })
            .collect()
    }
}
