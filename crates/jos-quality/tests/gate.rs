//! Ports of the original `scripts/quality/gate.test.ts` suites, plus the metadata rules.

use std::collections::HashSet;
use std::fs;

use jos_quality::crap::{CrapEntry, check_crap};
use jos_quality::dry::{DryPair, Side, check_dry};
use jos_quality::inventory::{ScoredPackage, dry_roots, is_dry_file, scored_packages};
use jos_quality::repo::Source;

const THRESHOLD: f64 = 30.0;

fn entry(name: &str, namespace: &str, crap: f64) -> CrapEntry {
    CrapEntry {
        name: name.to_string(),
        namespace: namespace.to_string(),
        crap: Some(crap),
    }
}

fn source(path: &str, text: &str) -> Source {
    Source {
        path: path.to_string(),
        text: text.to_string(),
    }
}

#[test]
fn passes_a_score_at_the_threshold_and_fails_one_above_it() {
    let sources = [source(
        "src/m/a.ts",
        "export function ok() {}\nexport function bad() {}\n",
    )];
    assert!(check_crap(&[entry("ok", "m.a", 30.0)], &sources, THRESHOLD, None).is_empty());
    let problems = check_crap(&[entry("bad", "m.a", 30.1)], &sources, THRESHOLD, None);
    assert_eq!(problems.len(), 1);
    assert!(problems[0].contains("bad") && problems[0].contains("src/m/a.ts"));
    assert!(check_crap(&[entry("bad", "m.a", 29.9999)], &sources, THRESHOLD, None).is_empty());
    assert_eq!(
        check_crap(&[entry("bad", "m.a", 30.0001)], &sources, THRESHOLD, None).len(),
        1
    );
}

#[test]
fn ignores_a_nil_score() {
    let sources = [source("src/m/a.ts", "function a() {}\n")];
    let nil = CrapEntry {
        name: "a".into(),
        namespace: "m.a".into(),
        crap: None,
    };
    assert!(check_crap(&[nil], &sources, THRESHOLD, None).is_empty());
}

#[test]
fn reports_the_line_of_each_function_counting_crlf_and_non_ascii_before_it() {
    let sources = [source(
        "src/m/a.ts",
        "const s = \"é😀\";\r\n// note\nexport default function main() {}\nabstract class B {\n\tabstract run(): void;\n\tgo() {}\n}\n",
    )];
    let problems = check_crap(
        &[
            entry("main", "m.a", 31.0),
            entry("run", "m.a.B", 31.0),
            entry("go", "m.a.B", 31.0),
        ],
        &sources,
        THRESHOLD,
        None,
    );
    assert_eq!(
        problems,
        [
            "src/m/a.ts:3: main scores 31, above 30",
            "src/m/a.ts:5: run scores 31, above 30",
            "src/m/a.ts:6: go scores 31, above 30",
        ]
    );
}

#[test]
fn skips_a_function_containing_jsx_but_not_a_generic_that_looks_like_a_tag() {
    let sources = [source(
        "src/m/view.tsx",
        "export function View() { return <div />; }\nexport function logic() { return new Map<string, number>(); }\nexport const Frag = () => <></>;\n",
    )];
    assert!(check_crap(&[entry("View", "m.view", 99.0)], &sources, THRESHOLD, None).is_empty());
    assert!(check_crap(&[entry("Frag", "m.view", 99.0)], &sources, THRESHOLD, None).is_empty());
    assert_eq!(
        check_crap(&[entry("logic", "m.view", 99.0)], &sources, THRESHOLD, None).len(),
        1
    );
}

#[test]
fn skips_demo_and_generated_files() {
    let sources = [
        source("src/m/a.demo.tsx", "export function a() {}\n"),
        source("src/generated/b.ts", "export function b() {}\n"),
    ];
    assert!(check_crap(&[entry("a", "m.a.demo", 99.0)], &sources, THRESHOLD, None).is_empty());
    assert!(
        check_crap(
            &[entry("b", "generated.b", 99.0)],
            &sources,
            THRESHOLD,
            None
        )
        .is_empty()
    );
}

#[test]
fn maps_convex_namespaces_and_resolves_a_class_method_through_its_module() {
    let sources = [
        source("convex/door.ts", "export function open() {}\n"),
        source("src/m/box.ts", "export class Box { pack() {} }\n"),
    ];
    assert!(
        check_crap(
            &[entry("open", "convex.door", 99.0)],
            &sources,
            THRESHOLD,
            None
        )[0]
        .contains("convex/door.ts")
    );
    assert!(
        check_crap(
            &[entry("pack", "m.box.Box", 99.0)],
            &sources,
            THRESHOLD,
            None
        )[0]
        .contains("src/m/box.ts")
    );
}

#[test]
fn scores_a_class_constructor() {
    let sources = [source(
        "src/m/box.ts",
        "export class Box { constructor() {} }\n",
    )];
    let problems = check_crap(
        &[entry("constructor", "m.box.Box", 99.0)],
        &sources,
        THRESHOLD,
        None,
    );
    assert_eq!(problems.len(), 1);
    assert!(problems[0].contains("src/m/box.ts:1"));
}

#[test]
fn matches_a_method_to_its_own_class_when_two_classes_share_a_method_name() {
    let sources = [source(
        "src/m/views.ts",
        "export class First {\n\trender() {}\n}\nexport class Second {\n\trender() {}\n}\n",
    )];
    let first = check_crap(
        &[entry("render", "m.views.First", 99.0)],
        &sources,
        THRESHOLD,
        None,
    );
    let second = check_crap(
        &[entry("render", "m.views.Second", 99.0)],
        &sources,
        THRESHOLD,
        None,
    );
    assert!(first[0].contains("src/m/views.ts:2"));
    assert!(second[0].contains("src/m/views.ts:5"));
}

#[test]
fn does_not_match_a_plain_function_to_a_class_method_of_the_same_name() {
    let sources = [source("src/m/a.ts", "export class Box { pack() {} }\n")];
    assert!(
        check_crap(&[entry("pack", "m.a", 99.0)], &sources, THRESHOLD, None)[0]
            .contains("cannot resolve function")
    );
}

#[test]
fn a_crap_ignore_above_a_jsx_function_is_stale_because_jsx_is_skipped_anyway() {
    let sources = [source(
        "src/m/view.tsx",
        "// crap-ignore -- not needed\nexport function View() { return <div />; }\n",
    )];
    let problems = check_crap(&[entry("View", "m.view", 99.0)], &sources, THRESHOLD, None);
    assert_eq!(problems.len(), 1);
    assert!(problems[0].contains("stale"));
}

#[test]
fn reports_a_namespace_or_function_it_cannot_resolve_never_skips_it() {
    let sources = [source("src/m/a.ts", "function a() {}\n")];
    assert!(
        check_crap(&[entry("a", "m.gone", 1.0)], &sources, THRESHOLD, None)[0]
            .contains("cannot resolve")
    );
    assert!(
        check_crap(&[entry("gone", "m.a", 99.0)], &sources, THRESHOLD, None)[0]
            .contains("cannot resolve")
    );
}

#[test]
fn reports_an_ambiguous_namespace() {
    let sources = [
        source("src/m/a.ts", "function a() {}\n"),
        source("src/m/a.tsx", "function a() {}\n"),
    ];
    assert!(
        check_crap(&[entry("a", "m.a", 1.0)], &sources, THRESHOLD, None)[0]
            .contains("cannot resolve")
    );
}

#[test]
fn crap_ignore_with_a_reason_exempts_the_function_below_it() {
    let sources = [source(
        "src/m/a.ts",
        "// crap-ignore -- pointer drag\nexport function drag() {}\n",
    )];
    assert!(check_crap(&[entry("drag", "m.a", 99.0)], &sources, THRESHOLD, None).is_empty());
}

#[test]
fn crap_ignore_without_a_reason_is_a_problem() {
    let sources = [source(
        "src/m/a.ts",
        "// crap-ignore\nexport function drag() {}\n",
    )];
    let problems = check_crap(&[entry("drag", "m.a", 99.0)], &sources, THRESHOLD, None);
    assert!(problems.iter().any(|problem| problem.contains("reason")));
}

#[test]
fn a_crap_ignore_the_function_no_longer_needs_is_a_problem() {
    let sources = [source(
        "src/m/a.ts",
        "// crap-ignore -- pointer drag\nexport function drag() {}\n",
    )];
    assert!(
        check_crap(&[entry("drag", "m.a", 2.0)], &sources, THRESHOLD, None)[0].contains("stale")
    );
}

#[test]
fn a_crap_ignore_not_directly_above_a_function_is_a_problem() {
    let sources = [source(
        "src/m/a.ts",
        "// crap-ignore -- pointer drag\n\nexport function drag() {}\n",
    )];
    assert!(
        check_crap(&[entry("drag", "m.a", 2.0)], &sources, THRESHOLD, None)[0].contains("stale")
    );
}

#[test]
fn ignore_comments_use_javascript_whitespace_and_word_boundaries() {
    let spaced = [source(
        "src/m/a.ts",
        "\u{feff} //\u{a0}crap-ignore\u{3000}--\u{2003}reason  \nexport function drag() {}\n",
    )];
    assert!(check_crap(&[entry("drag", "m.a", 99.0)], &spaced, THRESHOLD, None).is_empty());
    let glued = [source(
        "src/m/a.ts",
        "// crap-ignored -- reason\nexport function drag() {}\n",
    )];
    assert_eq!(
        check_crap(&[entry("drag", "m.a", 99.0)], &glued, THRESHOLD, None).len(),
        1
    );
}

mod with_a_changed_files_list {
    use super::*;

    fn sources() -> [Source; 2] {
        [
            source("src/m/a.ts", "export function a() {}\n"),
            source(
                "src/m/b.ts",
                "// crap-ignore -- stale\nexport function b() {}\n",
            ),
        ]
    }

    fn only(paths: &[&str]) -> HashSet<String> {
        paths.iter().map(|path| (*path).to_string()).collect()
    }

    #[test]
    fn reports_a_finding_in_a_listed_file() {
        let problems = check_crap(
            &[entry("a", "m.a", 99.0)],
            &sources(),
            THRESHOLD,
            Some(&only(&["src/m/a.ts"])),
        );
        assert_eq!(problems.len(), 1);
        assert!(problems[0].contains("src/m/a.ts"));
    }

    #[test]
    fn skips_a_finding_and_a_stale_ignore_outside_the_list() {
        let problems = check_crap(
            &[entry("a", "m.a", 99.0)],
            &sources(),
            THRESHOLD,
            Some(&only(&["src/m/other.ts"])),
        );
        assert!(problems.is_empty());
    }

    #[test]
    fn still_reports_a_stale_ignore_inside_the_list() {
        let problems = check_crap(
            &[entry("a", "m.a", 1.0)],
            &sources(),
            THRESHOLD,
            Some(&only(&["src/m/b.ts"])),
        );
        assert_eq!(problems, ["src/m/b.ts:1: stale crap-ignore, remove it"]);
    }

    #[test]
    fn still_reports_a_namespace_it_cannot_resolve() {
        let problems = check_crap(
            &[entry("x", "m.gone", 99.0)],
            &sources(),
            THRESHOLD,
            Some(&HashSet::new()),
        );
        assert!(problems[0].contains("cannot resolve"));
    }

    #[test]
    fn without_a_list_checks_every_file() {
        assert_eq!(
            check_crap(&[entry("a", "m.a", 99.0)], &sources(), THRESHOLD, None).len(),
            2
        );
    }
}

fn pair() -> DryPair {
    DryPair {
        left: Side {
            file: "a.ts".into(),
            start_line: 2,
        },
        right: Side {
            file: "b.ts".into(),
            start_line: 1,
        },
    }
}

#[test]
fn dry_fails_on_a_pair_with_no_comment() {
    let sources = [
        source("a.ts", "\nfunction a() {}\n"),
        source("b.ts", "function b() {}\n"),
    ];
    let problems = check_dry(&[pair()], &sources);
    assert_eq!(problems, ["duplicate: a.ts:2 and b.ts:1"]);
}

#[test]
fn dry_ignore_on_either_side_exempts_the_pair() {
    let sources = [
        source(
            "a.ts",
            "// dry-ignore -- different tables\nfunction a() {}\n",
        ),
        source("b.ts", "function b() {}\n"),
    ];
    assert!(check_dry(&[pair()], &sources).is_empty());
    let right = [
        source("a.ts", "\nfunction a() {}\n"),
        source("b.ts", "// dry-ignore -- other side\nfunction b() {}\n"),
    ];
    let mut swapped = pair();
    swapped.right.start_line = 2;
    assert!(check_dry(&[swapped], &right).is_empty());
}

#[test]
fn dry_ignore_with_no_reason_or_no_pair_is_a_problem() {
    let unreasoned = [
        source("a.ts", "// dry-ignore\nfunction a() {}\n"),
        source("b.ts", "function b() {}\n"),
    ];
    assert!(
        check_dry(&[pair()], &unreasoned)
            .iter()
            .any(|problem| problem.contains("reason"))
    );
    let stale = [source("a.ts", "// dry-ignore -- old\nfunction a() {}\n")];
    assert!(check_dry(&[], &stale)[0].contains("stale"));
}

#[test]
fn dry_reports_a_pair_whose_file_it_cannot_find() {
    assert!(check_dry(&[pair()], &[])[0].contains("cannot resolve"));
}

fn manifest(path: &str, body: &serde_json::Value) {
    fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
    fs::write(path, serde_json::to_string(body).unwrap()).unwrap();
}

fn fixture(workspaces: &serde_json::Value) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap().to_string();
    let runner = serde_json::json!({
        "scripts": { "test": "bun ../../packages/config-vite/src/cli.ts" },
        "jos": { "tests": { "runner": "turbo-test", "coverage": true } }
    });
    manifest(
        &format!("{root}/package.json"),
        &serde_json::json!({ "workspaces": workspaces }),
    );
    manifest(&format!("{root}/apps/a/package.json"), &runner);
    fs::create_dir_all(format!("{root}/apps/a/src")).unwrap();
    manifest(&format!("{root}/apps/b/package.json"), &runner);
    fs::create_dir_all(format!("{root}/apps/b/src")).unwrap();
    fs::create_dir_all(format!("{root}/apps/b/convex")).unwrap();
    manifest(
        &format!("{root}/packages/c/package.json"),
        &serde_json::json!({ "scripts": {} }),
    );
    fs::create_dir_all(format!("{root}/packages/c/src")).unwrap();
    manifest(&format!("{root}/apps/d/package.json"), &runner);
    manifest(
        &format!("{root}/packages/e/package.json"),
        &serde_json::json!({
            "scripts": { "test": "bun test" },
            "jos": { "tests": { "runner": "bun", "coverage": false } }
        }),
    );
    fs::create_dir_all(format!("{root}/packages/e/src")).unwrap();
    dir
}

fn expected() -> Vec<ScoredPackage> {
    vec![
        ScoredPackage {
            dir: "apps/a".into(),
            roots: vec!["src".into()],
        },
        ScoredPackage {
            dir: "apps/b".into(),
            roots: vec!["convex".into(), "src".into()],
        },
    ]
}

#[test]
fn lists_scored_packages_sorted_in_both_workspace_forms() {
    let object = fixture(&serde_json::json!({ "packages": ["apps/*", "packages/*"] }));
    assert_eq!(scored_packages(object.path()).unwrap(), expected());
    let array = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    assert_eq!(scored_packages(array.path()).unwrap(), expected());
}

#[test]
fn fails_on_a_workspace_pattern_it_cannot_expand() {
    let dir = fixture(&serde_json::json!(["apps/**"]));
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("apps/**")
    );
}

#[test]
fn fails_on_a_package_with_a_test_script_and_no_metadata() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/packages/c/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("packages/c")
    );
}

#[test]
fn fails_on_metadata_without_a_test_script() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/packages/c/package.json"),
        &serde_json::json!({ "jos": { "tests": { "runner": "turbo-test", "coverage": true } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("no test script")
    );
}

#[test]
fn fails_when_the_test_script_runs_turbo_test_but_the_metadata_says_otherwise() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/apps/a/package.json"),
        &serde_json::json!({ "scripts": { "test": "bun ../../packages/config-vite/src/cli.ts" }, "jos": { "tests": { "runner": "bun", "coverage": false } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("test script runs turbo-test")
    );
    manifest(
        &format!("{root}/apps/a/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" }, "jos": { "tests": { "runner": "turbo-test", "coverage": false } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("must score coverage")
    );
    // An empty reason is no reason.
    manifest(
        &format!("{root}/apps/a/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" }, "jos": { "tests": { "runner": "turbo-test", "coverage": false, "coverageReason": "  " } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("must score coverage")
    );
}

#[test]
fn a_turbo_test_package_may_opt_out_of_scoring_with_a_reason_but_not_keep_one_while_scored() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/apps/a/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" }, "jos": { "tests": { "runner": "turbo-test", "coverage": false, "coverageReason": "needs tests first" } } }),
    );
    let dirs: Vec<String> = scored_packages(dir.path())
        .unwrap()
        .into_iter()
        .map(|package| package.dir)
        .collect();
    assert_eq!(dirs, ["apps/b"]);
    // The opted-out package keeps its duplication check.
    let roots = dry_roots(dir.path()).unwrap();
    assert!(is_dry_file("apps/a/src/x.ts", &roots));
    assert!(is_dry_file("apps/b/convex/x.ts", &roots));
    manifest(
        &format!("{root}/apps/a/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" }, "jos": { "tests": { "runner": "turbo-test", "coverage": true, "coverageReason": "stale" } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("coverageReason belongs")
    );
}

#[test]
fn fails_on_coverage_without_turbo_test_and_on_bad_metadata() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/packages/e/package.json"),
        &serde_json::json!({ "scripts": { "test": "bun test" }, "jos": { "tests": { "runner": "bun", "coverage": true } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("only turbo-test")
    );
    manifest(
        &format!("{root}/packages/e/package.json"),
        &serde_json::json!({ "scripts": { "test": "bun test" }, "jos": { "tests": { "runner": "jest", "coverage": false } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("runner")
    );
    manifest(
        &format!("{root}/packages/e/package.json"),
        &serde_json::json!({ "scripts": { "test": "bun test" }, "jos": { "tests": { "runner": "bun", "coverage": "no" } } }),
    );
    assert!(
        scored_packages(dir.path())
            .unwrap_err()
            .0
            .contains("boolean")
    );
}

#[test]
fn a_new_workspace_package_is_picked_up_without_a_list() {
    let dir = fixture(&serde_json::json!(["apps/*", "packages/*"]));
    let root = dir.path().to_str().unwrap();
    manifest(
        &format!("{root}/packages/new/package.json"),
        &serde_json::json!({ "scripts": { "test": "turbo-test" }, "jos": { "tests": { "runner": "turbo-test", "coverage": true } } }),
    );
    fs::create_dir_all(format!("{root}/packages/new/src")).unwrap();
    let dirs: Vec<String> = scored_packages(dir.path())
        .unwrap()
        .into_iter()
        .map(|package| package.dir)
        .collect();
    assert_eq!(dirs, ["apps/a", "apps/b", "packages/new"]);
}

fn is_dry(path: &str) -> bool {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let roots = dry_roots(&repository).unwrap();
    is_dry_file(path, &roots)
}

#[test]
fn keeps_ts_source_root_scripts_included_and_drops_tests_generated_code_declarations_and_tsx() {
    assert!(is_dry("apps/web/convex/door.ts"));
    assert!(is_dry("apps/web/src/lib/time.ts"));
    assert!(is_dry("packages/design-system/src/utils/swipe.ts"));
    assert!(!is_dry("apps/web/convex/door.test.ts"));
    assert!(!is_dry("apps/web/convex/emails/generated/a.ts"));
    assert!(!is_dry("apps/web/convex/_generated/api.ts"));
    assert!(!is_dry("apps/web/src/types.d.ts"));
    assert!(!is_dry("apps/web/src/view.tsx"));
    assert!(is_dry("scripts/leaks.ts"));
    assert!(!is_dry("scripts/leaks.test.ts"));
    assert!(!is_dry("legacy/landing-page/src/lib/format.ts"));
    assert!(is_dry("scripts/quality/gate.ts"));
}

#[test]
fn covers_every_scored_package_root_still_dropping_tests_and_declarations() {
    assert!(is_dry("apps/tv/src/storage.ts"));
    // apps/cli opted out of risk scores, not of duplication.
    assert!(is_dry("apps/cli/src/flags.ts"));
    assert!(!is_dry("apps/tv/src/storage.test.ts"));
    assert!(!is_dry("apps/tv/src/env.d.ts"));
    assert!(!is_dry("apps/tv/src/generated/a.ts"));
    assert!(!is_dry("apps/tv/src/clock.demo.ts"));
}
