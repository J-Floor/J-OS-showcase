//! Package coverage from verified units, with `@vitest/coverage-v8` 5.1
//! semantics: V8 coverage merged per (project, environment, module), mapped
//! to the original sources, merged by source path, files no test loaded
//! added at zero, then the shards merged as shard reports.

use std::collections::BTreeMap;
use std::path::Path;

use oxc_coverage_instrument::ast_v8::url::resolve_source_url;
use oxc_coverage_instrument::ast_v8::{
    IgnoreNodes, MappedOptions, V8Script, v8_to_istanbul_mapped,
};
use oxc_coverage_reports::lcov::{LcovDialect, write_dialect};
use oxc_coverage_types::{CoverageMap, UnknownColumns, merge_coverage_map};
use oxc_coverage_v8::{V8FunctionCoverage, merge_script_functions};

use crate::expect::Expected;
use crate::glob::matches;
use crate::unit::{Source, Unit};

/// Merged V8 coverage per module (path, transformed code hash), per
/// (project, environment) group in first-flush order.
type Groups = Vec<((String, String), BTreeMap<(String, String), Module>)>;

struct Module {
    functions: Vec<V8FunctionCoverage>,
    wrapper: u32,
}

fn options() -> MappedOptions {
    MappedOptions {
        ignore_nodes: IgnoreNodes::Vitest,
        ignore_class_methods: Vec::new(),
    }
}

fn file_url(root: &Path, path: &str) -> String {
    format!("file://{}/{path}", root.display())
}

/// `@vitest/coverage-v8`'s `getSources` rewrite of `map.sources`: null
/// entries dropped, every source resolved against the module URL
/// (`new URL(source, url).href`), the module itself when none is left.
fn vitest_map(map: &str, url: &str) -> Result<String, String> {
    let mut map: serde_json::Value =
        serde_json::from_str(map).map_err(|error| format!("source map of {url}: {error}"))?;
    let sources: Vec<serde_json::Value> = map["sources"]
        .as_array()
        .map(|sources| {
            sources
                .iter()
                .filter_map(serde_json::Value::as_str)
                .map(|source| resolve_source_url(source, url).into())
                .collect()
        })
        .unwrap_or_default();
    map["sources"] = if sources.is_empty() {
        serde_json::json!([url])
    } else {
        sources.into()
    };
    serde_json::to_string(&map).map_err(|error| error.to_string())
}

fn convert(
    unit: &Unit,
    root: &Path,
    path: &str,
    source: &Source,
    functions: &[V8FunctionCoverage],
    wrapper: u32,
) -> Result<CoverageMap, String> {
    let code = unit.code(source)?;
    let url = file_url(root, path);
    let map = unit
        .map(source)?
        .map(|map| vitest_map(&map, &url))
        .transpose()?;
    let script = V8Script {
        url: &url,
        code: &code,
        source_map: map.as_deref(),
        functions,
        wrapper_length: wrapper,
    };
    let loader = |path: &str| std::fs::read_to_string(path).ok();
    v8_to_istanbul_mapped(&script, &options(), &loader)
        .map_err(|error| format!("{}: {error}", unit.dir.display()))
}

/// The coverage of one unit (one shard report).
/// Vitest's `isIncluded` on a covered script: inside the package
/// (`allowExternal: false`), matching `coverage.include` and no
/// `coverage.exclude` pattern.
fn is_included(unit: &Unit, path: &str) -> Result<bool, String> {
    let Some(relative) = path.strip_prefix(&format!("{}/", unit.run.package_dir)) else {
        return Ok(false);
    };
    let config = unit.run.coverage()?;
    Ok(config
        .include
        .iter()
        .any(|pattern| matches(pattern, relative))
        && !config
            .exclude
            .iter()
            .any(|pattern| matches(pattern, relative)))
}

pub fn unit_coverage(unit: &Unit, root: &Path) -> Result<CoverageMap, String> {
    let mut groups: Groups = Vec::new();
    let mut flushes: Vec<_> = unit.flushes.iter().collect();
    flushes.sort_by_key(|flush| flush.seq);
    for flush in flushes {
        let key = (flush.project.clone(), flush.environment.clone());
        let slot = match groups.iter().position(|(group, _)| *group == key) {
            Some(slot) => slot,
            None => {
                groups.push((key, BTreeMap::new()));
                groups.len() - 1
            }
        };
        for script in &flush.scripts {
            if !is_included(unit, &script.path)? {
                continue;
            }
            let plain = format!("{}/{}", root.display(), script.path);
            if script.url != file_url(root, &script.path) && script.url != plain {
                return Err(format!(
                    "mismatched report: {} covers {} for checkout {}",
                    unit.dir.display(),
                    script.url,
                    root.display()
                ));
            }
            let source = unit.source(&script.transformed_sha256)?;
            let wrapper = script.wrapper_utf16.unwrap_or(source.wrapper.prefix_utf16);
            let modules = &mut groups[slot].1;
            let module = (script.path.clone(), script.transformed_sha256.clone());
            match modules.get_mut(&module) {
                Some(previous) => {
                    previous.functions =
                        merge_script_functions(&[&previous.functions, &script.functions]);
                    if previous.wrapper == 0 {
                        previous.wrapper = wrapper;
                    }
                }
                None => {
                    let functions = merge_script_functions(&[&script.functions]);
                    modules.insert(module, Module { functions, wrapper });
                }
            }
        }
    }
    let mut coverage = CoverageMap::new();
    for (_, modules) in &groups {
        let mut group = CoverageMap::new();
        for ((path, sha), module) in modules {
            let source = unit.source(sha)?;
            let converted = convert(unit, root, path, source, &module.functions, module.wrapper)?;
            merge_coverage_map(&mut group, &converted, UnknownColumns::Infinity);
        }
        merge_coverage_map(&mut coverage, &group, UnknownColumns::Infinity);
    }
    let mut untested = CoverageMap::new();
    let mut uncovered: Vec<&Source> = unit
        .sources
        .iter()
        .filter(|source| source.kind == "uncovered")
        .collect();
    uncovered.sort_by(|a, b| a.path.cmp(&b.path));
    for source in uncovered {
        if coverage.contains_key(&format!("{}/{}", root.display(), source.path)) {
            continue;
        }
        merge_coverage_map(
            &mut untested,
            &convert(unit, root, &source.path, source, &[], 0)?,
            UnknownColumns::Infinity,
        );
    }
    merge_coverage_map(&mut coverage, &untested, UnknownColumns::Infinity);
    coverage.retain(|path, _| Path::new(path).exists());
    Ok(coverage)
}

/// Merges the shard reports of one package in shard order.
pub fn package_coverage(units: &[&Unit], root: &Path) -> Result<CoverageMap, String> {
    let mut ordered: Vec<&&Unit> = units.iter().collect();
    ordered.sort_by_key(|unit| unit.run.shard.index);
    let mut merged = CoverageMap::new();
    for unit in ordered {
        merge_coverage_map(
            &mut merged,
            &unit_coverage(unit, root)?,
            UnknownColumns::Null,
        );
    }
    Ok(merged)
}

/// `coverage-final.json` and `lcov.info` (istanbul `lcovonly` records,
/// `SF:` relative to the package) in `<out>/<package_dir>/coverage/`.
pub fn write(
    coverage: &CoverageMap,
    root: &Path,
    expected: &Expected,
    units: &[&Unit],
    out: &Path,
) -> Result<(), String> {
    let package_dir = expected.package_dir.as_str();
    let config = units[0].run.coverage()?;
    if units
        .iter()
        .any(|unit| unit.run.coverage().ok() != Some(config))
    {
        return Err(format!(
            "mismatched report: shards of {} use different coverage configs",
            expected.package
        ));
    }
    let dir = out.join(package_dir).join("coverage");
    std::fs::create_dir_all(&dir).map_err(|error| format!("{}: {error}", dir.display()))?;
    let json = serde_json::to_vec(coverage).map_err(|error| error.to_string())?;
    std::fs::write(dir.join("coverage-final.json"), json).map_err(|error| error.to_string())?;
    let mut lcov = Vec::new();
    write_dialect(
        &oxc_coverage_report::summarize(coverage),
        &root.join(package_dir),
        LcovDialect::Istanbul,
        &mut lcov,
    )
    .map_err(|error| error.to_string())?;
    let shards = (
        expected.total,
        u32::try_from(units.len()).unwrap_or(u32::MAX),
    );
    let manifest = crate::manifest::build(
        coverage,
        package_dir,
        &root.join(package_dir),
        &lcov,
        &config.include,
        &config.exclude,
        shards,
    )?;
    std::fs::write(dir.join("lcov.info"), &lcov).map_err(|error| error.to_string())?;
    let manifest =
        serde_json::to_string_pretty(&manifest).map_err(|error| error.to_string())? + "\n";
    std::fs::write(dir.join("completeness.json"), manifest).map_err(|error| error.to_string())
}
