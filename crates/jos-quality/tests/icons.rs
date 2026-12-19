//! The icon subset check: names, glyph ids and the error paths, on the tracked subset font.

use std::fs;
use std::path::{Path, PathBuf};

use jos_quality::icons::{
    FontFile, ICON_LIST, SOURCE_FONT, SUBSET_FONT, candidate_names, check, listed_icon_names,
};

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

#[test]
fn finds_quoted_names_and_names_between_jsx_tags() {
    let text = r#"icon="add" const a = 'arrow_back'; const b = `settings`; <b> info </b> <i>
 x_y1 </i> "Upper" "9bad""#;
    assert_eq!(
        candidate_names(text),
        ["add", "arrow_back", "settings", "info", "x_y1"]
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
