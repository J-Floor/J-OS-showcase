//! `jos-coverage`: the expected test reports of a CI run, their integrity,
//! and per-package LCOV from their V8 coverage.
//!
//! ```text
//! jos-coverage expect --coverage-packages <a,b> --dry <i/n>=<turbo-dry.json>... --out <expected.json>
//! jos-coverage check  --expected <expected.json> --units <dir>
//! jos-coverage report --expected <expected.json> --units <dir> --root <checkout> [--out <dir>]
//! ```
//! `check` and `report` fail on a missing, duplicate, stale, corrupt,
//! mismatched or unexpected report. `report` prints the package directories
//! it wrote coverage for, one per line.

mod check;
mod expect;
mod glob;
mod manifest;
mod report;
mod unit;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use expect::{DryRun, Expected};

struct Args {
    values: BTreeMap<String, Vec<String>>,
}

impl Args {
    fn parse(raw: &[String]) -> Result<Self, String> {
        let mut values: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let mut iter = raw.iter();
        while let Some(flag) = iter.next() {
            let name = flag
                .strip_prefix("--")
                .ok_or_else(|| format!("unexpected argument {flag:?}"))?;
            let value = iter
                .next()
                .ok_or_else(|| format!("--{name} needs a value"))?;
            values
                .entry(name.to_owned())
                .or_default()
                .push(value.clone());
        }
        Ok(Self { values })
    }

    fn one(&self, name: &str) -> Result<&str, String> {
        match self.values.get(name).map(Vec::as_slice) {
            Some([value]) => Ok(value),
            _ => Err(format!("--{name} is required once")),
        }
    }

    fn all(&self, name: &str) -> &[String] {
        self.values.get(name).map_or(&[], Vec::as_slice)
    }
}

fn read_json(path: &str) -> Result<serde_json::Value, String> {
    let text = std::fs::read_to_string(path).map_err(|error| format!("{path}: {error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("{path}: {error}"))
}

fn expect_command(args: &Args) -> Result<(), String> {
    let packages: Vec<String> = args
        .one("coverage-packages")?
        .split(',')
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .collect();
    let mut dry_runs = Vec::new();
    for spec in args.all("dry") {
        let (shard, path) = spec
            .split_once('=')
            .ok_or_else(|| format!("--dry {spec:?} is not i/n=path"))?;
        let (shard, total) = expect::parse_shard(shard)?;
        dry_runs.push(DryRun {
            shard,
            total,
            json: read_json(path)?,
        });
    }
    let expected = expect::expected_reports(&dry_runs, &packages)?;
    let json = serde_json::to_string_pretty(&expected).map_err(|error| error.to_string())?;
    std::fs::write(args.one("out")?, json + "\n").map_err(|error| error.to_string())?;
    eprintln!("{} report(s) expected", expected.len());
    Ok(())
}

fn checked(args: &Args) -> Result<Vec<(Expected, unit::Unit)>, String> {
    let expected: Vec<Expected> = serde_json::from_value(read_json(args.one("expected")?)?)
        .map_err(|error| error.to_string())?;
    let units_dir = Path::new(args.one("units")?);
    let dirs = if units_dir.exists() {
        unit::find_units(units_dir)?
    } else {
        Vec::new()
    };
    check::select_units(&expected, &dirs).map_err(|errors| errors.join("\n"))
}

fn report_command(args: &Args) -> Result<(), String> {
    let selected = checked(args)?;
    let root = std::fs::canonicalize(args.one("root")?).map_err(|error| error.to_string())?;
    let out = args.one("out").map_or_else(|_| root.clone(), PathBuf::from);
    let mut by_package: BTreeMap<String, (&Expected, Vec<&unit::Unit>)> = BTreeMap::new();
    for (expected, unit) in &selected {
        by_package
            .entry(expected.package_dir.clone())
            .or_insert_with(|| (expected, Vec::new()))
            .1
            .push(unit);
    }
    for (package_dir, (expected, units)) in by_package {
        let coverage = report::package_coverage(&units, &root)?;
        report::write(&coverage, &root, expected, &units, &out)?;
        println!("{package_dir}");
    }
    Ok(())
}

fn run(raw: &[String]) -> Result<(), String> {
    let (command, rest) = raw
        .split_first()
        .ok_or("usage: jos-coverage expect|check|report ...")?;
    let args = Args::parse(rest)?;
    match command.as_str() {
        "expect" => expect_command(&args),
        "check" => {
            checked(&args).map(|selected| eprintln!("{} report(s) verified", selected.len()))
        }
        "report" => report_command(&args),
        other => Err(format!("unknown command {other:?}")),
    }
}

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    // The converter recurses once per AST level of the code it maps.
    let worker = std::thread::Builder::new()
        .stack_size(512 << 20)
        .spawn(move || run(&raw));
    match worker.map(std::thread::JoinHandle::join) {
        Ok(Ok(Ok(()))) => ExitCode::SUCCESS,
        Ok(Ok(Err(error))) => {
            eprintln!("jos-coverage: {error}");
            ExitCode::FAILURE
        }
        _ => {
            eprintln!("jos-coverage: internal error");
            ExitCode::FAILURE
        }
    }
}
