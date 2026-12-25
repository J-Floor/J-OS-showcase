use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use jos_quality::crap::{read_changed_list, run_package};
use jos_quality::dry;
use jos_quality::error::{Context, Error, Result};
use jos_quality::icons;
use jos_quality::inventory::{coverage_packages, scored_packages};

const FAILED: u8 = 1;
const USAGE: u8 = 2;
const USAGE_TEXT: &str = "Usage: jos-quality [--repo <dir>] packages | roots <packageDir> | dry-files | dry | crap <packageDir> [changedListFile] [--coverage-dir <dir>] | code-health <baseRef|\"\"> <true|false> [--coverage-root <dir>] | sweep [--coverage-root <dir>] | coverage-packages | icons-check | icons-used";

/// Prints each problem; the exit code is 1 when there is any.
fn report(problems: &[String]) -> u8 {
    for problem in problems {
        eprintln!("{problem}");
    }
    if problems.is_empty() { 0 } else { FAILED }
}

fn take_flag(args: &mut Vec<String>, name: &str) -> Result<Option<String>> {
    let Some(index) = args.iter().position(|arg| arg == name) else {
        return Ok(None);
    };
    if index + 1 >= args.len() {
        return Err(Error(format!("{name} needs a value")));
    }
    let value = args.remove(index + 1);
    args.remove(index);
    Ok(Some(value))
}

fn package_directory_of(argument: &str) -> &str {
    argument.trim_end_matches('/')
}

fn coverage_dir_for(repo: &Path, package: &str, flag: Option<&str>, root: Option<&str>) -> PathBuf {
    match (flag, root) {
        (Some(dir), _) => PathBuf::from(dir),
        (None, Some(root)) => Path::new(root).join(package),
        (None, None) => repo.join(package).join("coverage"),
    }
}

/// The repo-relative files changed since `base`, from git, kept in memory.
fn changed_since(repo: &Path, base: &str) -> Result<HashSet<String>> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args([
            "-c",
            "core.quotePath=off",
            "diff",
            "--name-only",
            "--diff-filter=d",
        ])
        .arg(format!("{base}...HEAD"))
        .output()
        .context(|| "cannot run git".to_string())?;
    if !output.status.success() {
        return Err(Error(format!(
            "git diff failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .split('\n')
        .map(str::to_string)
        .collect())
}

/// What a run checks: duplication, risk scores, or both.
struct Checks {
    dry: bool,
    score: bool,
    /// A scored package without coverage is a failure, not a skip.
    require_coverage: bool,
}

fn code_health(
    repo: &Path,
    base: &str,
    coverage_root: Option<&str>,
    checks: &Checks,
) -> Result<u8> {
    let mut status = 0;
    if checks.dry {
        match dry::run(repo) {
            Ok(problems) => status = report(&problems),
            Err(error) => {
                eprintln!("{error}");
                status = FAILED;
            }
        }
    }
    if !checks.score {
        return Ok(status);
    }
    let changed = if base.is_empty() {
        None
    } else {
        Some(changed_since(repo, base)?)
    };
    for package in scored_packages(repo)? {
        let coverage_dir = coverage_dir_for(repo, &package.dir, None, coverage_root);
        if !coverage_dir.is_dir() {
            if checks.require_coverage {
                eprintln!("{}: no coverage at {}", package.dir, coverage_dir.display());
                status = FAILED;
            }
            continue;
        }
        match run_package(repo, &package.dir, &coverage_dir, changed.as_ref()) {
            Ok(problems) => {
                if report(&problems) != 0 {
                    status = FAILED;
                }
            }
            Err(error) => {
                eprintln!("{}: {error}", package.dir);
                status = FAILED;
            }
        }
    }
    Ok(status)
}

fn run(mut args: Vec<String>) -> Result<u8> {
    let repo = PathBuf::from(take_flag(&mut args, "--repo")?.unwrap_or_else(|| ".".to_string()));
    let coverage_dir = take_flag(&mut args, "--coverage-dir")?;
    let coverage_root = take_flag(&mut args, "--coverage-root")?;
    let command = args.first().map(String::as_str);
    let argument = args.get(1).map(String::as_str);
    match (command, argument) {
        (Some("packages"), _) => {
            for package in scored_packages(&repo)? {
                println!("{}", package.dir);
            }
            Ok(0)
        }
        (Some("roots"), Some(argument)) => {
            let wanted = package_directory_of(argument);
            match scored_packages(&repo)?
                .into_iter()
                .find(|package| package.dir == wanted)
            {
                Some(package) => {
                    println!("{}", package.roots.join(" "));
                    Ok(0)
                }
                None => {
                    eprintln!("Unknown package: {argument}");
                    Ok(USAGE)
                }
            }
        }
        (Some("dry-files"), _) => {
            println!("{}", dry::dry_files(&repo)?.join("\n"));
            Ok(0)
        }
        (Some("dry"), _) => Ok(report(&dry::run(&repo)?)),
        (Some("crap"), Some(argument)) => {
            let package = package_directory_of(argument);
            let dir = coverage_dir_for(&repo, package, coverage_dir.as_deref(), None);
            let changed = args
                .get(2)
                .map(|list| read_changed_list(Path::new(list)))
                .transpose()?;
            Ok(report(&run_package(
                &repo,
                package,
                &dir,
                changed.as_ref(),
            )?))
        }
        (Some("code-health"), Some(base)) => {
            let score = args.get(2).map(String::as_str) == Some("true");
            let checks = Checks {
                dry: true,
                score,
                require_coverage: false,
            };
            code_health(&repo, base, coverage_root.as_deref(), &checks)
        }
        (Some("sweep"), _) => {
            let checks = Checks {
                dry: false,
                score: true,
                require_coverage: true,
            };
            code_health(&repo, "", coverage_root.as_deref(), &checks)
        }
        (Some("coverage-packages"), _) => {
            println!("{}", coverage_packages(&repo)?.join(","));
            Ok(0)
        }
        (Some("icons-used"), _) => match icons::used_names(&repo) {
            Ok(names) => {
                for name in names {
                    println!("{name}");
                }
                Ok(0)
            }
            Err(error) => {
                eprintln!("{error}");
                Ok(FAILED)
            }
        },
        (Some("icons-check"), _) => match icons::check(&repo) {
            Ok(()) => Ok(0),
            Err(error) => {
                eprintln!("{error}");
                Ok(FAILED)
            }
        },
        _ => {
            eprintln!("{USAGE_TEXT}");
            Ok(USAGE)
        }
    }
}

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(FAILED)
        }
    }
}
