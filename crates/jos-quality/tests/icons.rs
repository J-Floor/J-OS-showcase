//! The icon subset check: names, glyph ids and the error paths, on the tracked subset font.

use std::fs;
use std::path::{Path, PathBuf};

use jos_quality::icons::{
    FontFile, ICON_LIST, SOURCE_FONT, SUBSET_FONT, candidate_names, check, listed_icon_names,
    used_names,
};

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Each form the scan keeps and each it skips, on real icon words (`add`, `distance`, `article`,
/// `settings`, `close`, `info`).
#[test]
fn candidates_keep_code_strings_and_skip_comments_types_and_keys() {
    let cases: &[(&str, &str, &[&str])] = &[
        // Kept: strings, plain templates, JSX text (trimmed), and what a component receives.
        ("a.ts", r#"const a = "add";"#, &["add"]),
        ("a.ts", "const a = 'settings';", &["settings"]),
        ("a.ts", "const a = `close`;", &["close"]),
        ("a.tsx", r#"const a = <Icon icon="add" />;"#, &["add"]),
        ("a.tsx", "const a = <b> info </b>;", &["info"]),
        ("a.ts", r#"const o = { icon: "distance" };"#, &["distance"]),
        (
            "a.ts",
            r#"const xs = ["article", "info"];"#,
            &["article", "info"],
        ),
        ("a.ts", r#"render("settings");"#, &["settings"]),
        (
            "a.ts",
            r#"const c = ok ? "add" : "close";"#,
            &["add", "close"],
        ),
        ("a.ts", r#"function f(icon = "add") {}"#, &["add"]),
        ("a.ts", "let t: \"close\" = \"info\";", &["info"]),
        (
            "a.tsx",
            r#"const b = <button onClick={() => open("settings")} />;"#,
            &["settings"],
        ),
        ("a.tsx", "const b = <b>{`add`}</b>;", &["add"]),
        ("a.ts", "const t = `${x}distance`;", &[]),
        ("a.ts", r#"const s = "Upper" + "9bad" + "two words";"#, &[]),
        // Skipped: comments are not in the syntax tree.
        ("a.ts", "// the `distance` value\nconst a = 1;", &[]),
        ("a.ts", r#"/* "article" */ const a = 1;"#, &[]),
        // Skipped: attributes of an intrinsic (lowercase) element.
        ("a.tsx", r#"const a = <div role="article" />;"#, &[]),
        ("a.tsx", r#"const a = <input type="text" />;"#, &[]),
        ("a.tsx", r#"const a = <div class={"add"} />;"#, &[]),
        ("a.tsx", r#"const a = <svg:path d="settings" />;"#, &[]),
        // Skipped: import and export sources, dynamic imports, directives.
        ("a.ts", r#"import x from "settings";"#, &[]),
        ("a.ts", r#"export * from "distance";"#, &[]),
        ("a.ts", r#"export { a } from "close";"#, &[]),
        ("a.ts", r#"const m = import("article");"#, &[]),
        ("a.ts", "\"use client\";\nconst a = 1;", &[]),
        // Skipped: TypeScript types, including literal types under a value annotation.
        ("a.ts", r#"type T = "add";"#, &[]),
        ("a.ts", r#"type Props = { icon: "add" | "close" };"#, &[]),
        // Skipped: comparisons with typeof, computed member keys and object keys.
        ("a.ts", r#"if (typeof value === "string") {}"#, &[]),
        ("a.ts", r#"if ("settings" !== typeof value) {}"#, &[]),
        ("a.ts", r#"const v = x["settings"] + x[`close`];"#, &[]),
        ("a.ts", r#"const o = { "article": 1 };"#, &[]),
    ];
    for &(path, source, expected) in cases {
        let names = candidate_names(path, source).unwrap();
        assert_eq!(names, expected.to_vec(), "{path}: {source}");
    }
}

#[test]
fn a_file_that_does_not_parse_is_an_error_naming_it() {
    let error = candidate_names("apps/web/src/broken.tsx", "const = <b>;").unwrap_err();
    assert!(
        error.0.starts_with("cannot parse apps/web/src/broken.tsx:"),
        "{error}"
    );
}

#[test]
fn a_single_character_is_never_an_icon() {
    let subset = FontFile::read(&repository().join(SUBSET_FONT)).unwrap();
    let mut shaper = subset.shaper().unwrap();
    assert_eq!(shaper.icon_glyph_id("a").unwrap(), None);
    assert_eq!(shaper.icon_glyph_id("").unwrap(), None);
    assert_eq!(shaper.icon_glyph_id("é").unwrap(), None);
}

#[test]
fn the_tracked_subset_renders_every_listed_name_as_one_glyph() {
    let subset = FontFile::read(&repository().join(SUBSET_FONT)).unwrap();
    let mut shaper = subset.shaper().unwrap();
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    assert!(names.len() > 100);
    for name in &names {
        assert!(shaper.icon_glyph_id(name).unwrap().is_some(), "{name}");
    }
    assert_eq!(shaper.icon_glyph_id("not_an_icon_name").unwrap(), None);
    // Plain words shape to their letters, not to one glyph.
    assert_eq!(shaper.icon_glyph_id("zzzz").unwrap(), None);
}

#[test]
fn malformed_font_data_and_collections_are_errors() {
    for bytes in [
        Vec::new(),
        b"garbage".to_vec(),
        b"wOF2\0\0\0\0junkjunkjunkjunkjunkjunk".to_vec(),
        fs::read(repository().join(SUBSET_FONT)).unwrap()[..1000].to_vec(),
    ] {
        assert!(FontFile::from_bytes("x.woff2", bytes).is_err());
    }
    let mut collection = b"ttcf".to_vec();
    for word in [0x0001_0000u32, 1, 16, 0] {
        collection.extend(word.to_be_bytes());
    }
    collection.extend([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    let error = FontFile::from_bytes("c.ttc", collection).err().unwrap();
    assert!(error.0.contains("is a font collection"), "{error}");
}

/// A scratch repository slice with the tracked subset font standing in for the source font, so
/// the check runs without `node_modules`.
fn slice(files: &[(&str, &str)], list: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let font = fs::read(repository().join(SUBSET_FONT)).unwrap();
    for (path, bytes) in [(SOURCE_FONT, &font), (SUBSET_FONT, &font)] {
        fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
        fs::write(root.join(path), bytes).unwrap();
    }
    fs::write(root.join(ICON_LIST), list).unwrap();
    for directory in [
        "packages/design-system/src",
        "packages/design-system/demo",
        "apps/web/src",
        "apps/web/convex",
    ] {
        fs::create_dir_all(root.join(directory)).unwrap();
    }
    for (path, text) in files {
        fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
        fs::write(root.join(path), text).unwrap();
    }
    dir
}

#[test]
fn check_passes_when_the_list_covers_the_used_icons() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let dir = slice(
        &[("apps/web/src/a.ts", &format!("const a = \"{}\";", names[0]))],
        &names.join("\n"),
    );
    check(dir.path()).unwrap();
}

#[test]
fn check_names_icons_used_in_code_but_missing_from_the_list() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let used = format!("const a = \"{}\"; const b = \"{}\";", names[0], names[1]);
    let dir = slice(&[("apps/web/src/a.ts", &used)], &names[..1].join("\n"));
    let error = check(dir.path()).unwrap_err();
    assert_eq!(
        error.0,
        format!(
            "Icons used in code but missing from {ICON_LIST}: {}. Run `bun run icons:build`.",
            names[1]
        )
    );
}

#[test]
fn check_names_listed_icons_the_subset_does_not_render() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let list = format!("{}\nnot_an_icon_name\n", names[0]);
    let dir = slice(&[], &list);
    let error = check(dir.path()).unwrap_err();
    assert_eq!(
        error.0,
        format!("{SUBSET_FONT} does not render: not_an_icon_name. Run `bun run icons:build`.")
    );
}

#[test]
fn check_skips_tests_generated_code_and_dependencies_when_scanning() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let hidden = format!("const a = \"{}\";", names[0]);
    let dir = slice(
        &[
            ("apps/web/src/a.test.ts", &hidden),
            ("apps/web/src/generated/a.ts", &hidden),
            ("apps/web/src/node_modules/a.ts", &hidden),
            ("apps/web/src/a.js", &hidden),
        ],
        "",
    );
    check(dir.path()).unwrap();
}

#[test]
fn check_fails_on_a_corrupt_subset_or_a_missing_scan_root() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let dir = slice(&[], &names.join("\n"));
    fs::write(dir.path().join(SUBSET_FONT), b"garbage").unwrap();
    assert!(check(dir.path()).is_err());
    let dir = slice(&[], &names.join("\n"));
    fs::remove_dir_all(dir.path().join("apps/web/convex")).unwrap();
    assert!(check(dir.path()).unwrap_err().0.contains("apps/web/convex"));
}

#[test]
fn check_fails_on_a_file_that_does_not_parse() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let dir = slice(
        &[("apps/web/src/broken.ts", "const = ;")],
        &names.join("\n"),
    );
    let error = check(dir.path()).unwrap_err();
    assert!(error.0.contains("broken.ts"), "{error}");
}

#[test]
fn used_names_lists_the_names_the_code_uses_sorted() {
    let names = listed_icon_names(&repository().join(ICON_LIST)).unwrap();
    let dir = slice(
        &[(
            "apps/web/src/a.tsx",
            &format!(
                "const a = <b>{}</b>; const b = \"{}\"; const c = \"distance\";",
                names[1], names[0]
            ),
        )],
        "",
    );
    let used = used_names(dir.path()).unwrap();
    assert_eq!(used.len(), 2, "{used:?}");
    assert!(
        used.contains(&names[0]) && used.contains(&names[1]),
        "{used:?}"
    );
}
