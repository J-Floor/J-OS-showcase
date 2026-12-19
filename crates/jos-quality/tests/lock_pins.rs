//! The lock pins the reviewed dependency versions; a `cargo update` that moves one fails here.

use std::fs;
use std::path::Path;

fn locked_versions(name: &str) -> Vec<String> {
    let lock =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock")).unwrap();
    lock.split("[[package]]")
        .filter_map(|block| {
            let mut lines = block.lines().filter(|line| !line.is_empty());
            let package = lines.next()?.strip_prefix("name = \"")?.strip_suffix('"')?;
            let version = lines
                .next()?
                .strip_prefix("version = \"")?
                .strip_suffix('"')?;
            (package == name).then(|| version.to_string())
        })
        .collect()
}

#[test]
fn reviewed_versions_stay_pinned() {
    // The native-code closure from the reviewed fork lock, and the versions the plan requires.
    for (name, versions) in [
        ("tree-sitter", &["0.27.2"][..]),
        ("tree-sitter-typescript", &["0.23.2"]),
        ("cc", &["1.11.3"]),
        ("find-msvc-tools", &["0.1.15"]),
        ("getrandom", &["0.4.3"]),
        ("memchr", &["2.8.3"]),
        ("pin-project-lite", &["0.2.18"]),
        ("r-efi", &["6.0.0"]),
        ("serde", &["1.0.230"]),
        ("serde_json", &["1.0.154"]),
        ("regex", &["1.13.1"]),
        ("allsorts", &["0.17.0"]),
        // Isolated at data boundaries: 0.158.0 for oxc-coverage (jos-coverage), 0.162.0 for jos-quality.
        ("oxc_parser", &["0.158.0", "0.162.0"]),
        ("oxc_ast", &["0.158.0", "0.162.0"]),
        ("oxc_ast_visit", &["0.158.0", "0.162.0"]),
        ("oxc_allocator", &["0.158.0", "0.162.0"]),
        ("oxc_span", &["0.158.0", "0.162.0"]),
        ("oxc_coverage_instrument", &["0.22.0"]),
        ("oxc_coverage_v8", &["0.5.0"]),
        ("oxc_coverage_source_maps", &["0.9.0"]),
        ("oxc_coverage_types", &["0.4.2"]),
        ("oxc_coverage_report", &["0.2.7"]),
        ("oxc_coverage_reports", &["0.4.6"]),
    ] {
        assert_eq!(locked_versions(name), versions, "{name}");
    }
}
