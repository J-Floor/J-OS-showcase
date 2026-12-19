//! The reports a CI run must produce, derived from the tasks turbo selected
//! before anything ran (`turbo run test --dry=json`, with `--affected` on a
//! pull request). An empty selection is a legitimate empty set.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One report the run must produce.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Expected {
    pub package: String,
    pub package_dir: String,
    pub shard: u32,
    pub total: u32,
    /// The turbo task hash; a report bound to another hash is stale.
    pub turbo_hash: String,
}

/// A dry run of one job: the shard its `-- --shard=i/n` arguments select and
/// turbo's JSON.
pub struct DryRun {
    pub shard: u32,
    pub total: u32,
    pub json: Value,
}

/// `i/n=path` → shard and total.
pub fn parse_shard(spec: &str) -> Result<(u32, u32), String> {
    let (index, total) = spec
        .split_once('/')
        .ok_or_else(|| format!("shard {spec:?} is not i/n"))?;
    let index: u32 = index
        .parse()
        .map_err(|_| format!("shard {spec:?} is not i/n"))?;
    let total: u32 = total
        .parse()
        .map_err(|_| format!("shard {spec:?} is not i/n"))?;
    if index == 0 || index > total {
        return Err(format!("shard {spec:?} is out of range"));
    }
    Ok((index, total))
}

/// The expected reports: every `test` task of a coverage package in each dry
/// run. The same package selected by two dry runs with different shard
/// totals is an error.
pub fn expected_reports(
    dry_runs: &[DryRun],
    coverage_packages: &[String],
) -> Result<Vec<Expected>, String> {
    let mut expected = Vec::new();
    for dry in dry_runs {
        let tasks = dry.json["tasks"]
            .as_array()
            .ok_or("turbo dry run JSON has no tasks array")?;
        for task in tasks {
            if task["task"].as_str() != Some("test") {
                continue;
            }
            let package = task["package"]
                .as_str()
                .ok_or("turbo task without package")?;
            let directory = task["directory"].as_str();
            if !coverage_packages
                .iter()
                .any(|entry| entry == package || directory == Some(entry.as_str()))
            {
                continue;
            }
            let field = |name: &str| {
                task[name]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| format!("turbo task {package}#test has no {name}"))
            };
            expected.push(Expected {
                package: package.to_owned(),
                package_dir: field("directory")?,
                shard: dry.shard,
                total: dry.total,
                turbo_hash: field("hash")?,
            });
        }
    }
    expected.sort();
    expected.dedup();
    for pair in expected.windows(2) {
        if pair[0].package == pair[1].package && pair[0].shard == pair[1].shard {
            return Err(format!(
                "{} shard {} is selected twice with different inputs",
                pair[0].package, pair[0].shard
            ));
        }
        if pair[0].package == pair[1].package && pair[0].total != pair[1].total {
            return Err(format!(
                "{} is selected with shard totals {} and {}",
                pair[0].package, pair[0].total, pair[1].total
            ));
        }
    }
    Ok(expected)
}
