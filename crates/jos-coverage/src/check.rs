//! Report integrity: the units on disk against the expected set, checked
//! independently of the runner that wrote them.

use std::collections::BTreeMap;
use std::path::PathBuf;

use crate::expect::Expected;
use crate::unit::Unit;

/// The unit that stands for each expected report (a retry's highest
/// attempt), or every integrity error found.
pub fn select_units(
    expected: &[Expected],
    dirs: &[PathBuf],
) -> Result<Vec<(Expected, Unit)>, Vec<String>> {
    let mut errors = Vec::new();
    let mut by_report: BTreeMap<(String, u32), Vec<Unit>> = BTreeMap::new();
    for dir in dirs {
        match Unit::load(dir) {
            Ok(unit) => by_report
                .entry((unit.run.package.clone(), unit.run.shard.index))
                .or_default()
                .push(unit),
            Err(error) => errors.push(format!("corrupt report: {error}")),
        }
    }
    let mut selected = Vec::new();
    for report in expected {
        let label = format!("{} shard {}/{}", report.package, report.shard, report.total);
        let Some(mut units) = by_report.remove(&(report.package.clone(), report.shard)) else {
            errors.push(format!("missing report: {label}"));
            continue;
        };
        units.sort_by_key(|unit| std::cmp::Reverse(unit.run.attempt));
        if units.len() > 1 && units[0].run.attempt == units[1].run.attempt {
            errors.push(format!(
                "duplicate report: {label} attempt {} in {} and {}",
                units[0].run.attempt,
                units[0].dir.display(),
                units[1].dir.display()
            ));
            continue;
        }
        let unit = units.swap_remove(0);
        if let Some(error) = mismatch(report, &unit) {
            errors.push(error);
            continue;
        }
        selected.push((report.clone(), unit));
    }
    for ((package, shard), units) in by_report {
        for unit in units {
            errors.push(format!(
                "unexpected report: {package} shard {shard} in {}",
                unit.dir.display()
            ));
        }
    }
    errors.extend(cross_shard_mismatches(&selected));
    if errors.is_empty() {
        Ok(selected)
    } else {
        Err(errors)
    }
}

fn mismatch(report: &Expected, unit: &Unit) -> Option<String> {
    let at = unit.dir.display();
    let run = &unit.run;
    if run.shard.total != report.total {
        return Some(format!(
            "mismatched report: {at} is shard {}/{}, expected /{}",
            run.shard.index, run.shard.total, report.total
        ));
    }
    if run.package_dir != report.package_dir {
        return Some(format!(
            "mismatched report: {at} is for {}, expected {}",
            run.package_dir, report.package_dir
        ));
    }
    if run.turbo_hash.as_deref() != Some(report.turbo_hash.as_str()) {
        return Some(format!(
            "stale report: {at} was produced for task hash {}, this run selected {}",
            run.turbo_hash.as_deref().unwrap_or("(none)"),
            report.turbo_hash
        ));
    }
    None
}

/// The shards of one package must come from the same runtime and commit.
fn cross_shard_mismatches(selected: &[(Expected, Unit)]) -> Vec<String> {
    let mut errors = Vec::new();
    for pair in selected.windows(2) {
        let (a, b) = (&pair[0].1.run, &pair[1].1.run);
        if a.package != b.package {
            continue;
        }
        if a.runtime_digest != b.runtime_digest || a.git_sha != b.git_sha {
            errors.push(format!(
                "mismatched report: {} shards {} and {} come from different runtimes or commits",
                a.package, a.shard.index, b.shard.index
            ));
        }
    }
    errors
}
