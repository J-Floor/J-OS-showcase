//! `icons:check`: every icon name used in code is in the checked-in list, and the checked-in
//! subset font renders every listed name as a single ligature glyph. Reads the source font and the
//! subset with Allsorts; never writes a font (`icons:build` still does that, in the design system).

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use allsorts::binary::read::ReadScope;
use allsorts::font::{Font, MatchingPresentation};
use allsorts::font_data::{DynamicFontTableProvider, FontData};
use allsorts::gsub::{Feature, FeatureMask};
use allsorts::tables::OpenTypeData;
use allsorts::tag;
use regex::Regex;

use crate::error::{Context, Error, Result};

pub const ICON_LIST: &str = "packages/design-system/src/styles/icons.txt";
pub const SUBSET_FONT: &str =
    "packages/design-system/src/styles/material-symbols-sharp-subset.woff2";
pub const SOURCE_FONT: &str = "packages/design-system/node_modules/@fontsource-variable/material-symbols-sharp/files/material-symbols-sharp-latin-fill-normal.woff2";
const SCAN_ROOTS: [&str; 4] = [
    "packages/design-system/src",
    "packages/design-system/demo",
    "apps/web/src",
    "apps/web/convex",
];
const SKIPPED_DIRS: [&str; 4] = ["node_modules", "dist", "generated", "_generated"];

/// JavaScript's `\s`, which the original scan used.
const JS_SPACE: &str = r"\t\n\x0B\f\r \u{00a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}";

fn is_source_file(name: &str) -> bool {
    (name.ends_with(".ts") || name.ends_with(".tsx"))
        && !(name.ends_with(".test.ts") || name.ends_with(".test.tsx"))
}

fn source_files(directory: &Path, found: &mut Vec<PathBuf>) -> Result<()> {
    let entries =
        fs::read_dir(directory).context(|| format!("cannot read {}", directory.display()))?;
    for entry in entries {
        let entry = entry.context(|| format!("cannot read {}", directory.display()))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_directory = entry
            .file_type()
            .context(|| format!("cannot read {}", directory.display()))?
            .is_dir();
        if is_directory {
            if !SKIPPED_DIRS.contains(&name.as_str()) {
                source_files(&entry.path(), found)?;
            }
        } else if is_source_file(&name) {
            found.push(entry.path());
        }
    }
    Ok(())
}

fn name_patterns() -> [Regex; 2] {
    let space = format!("[{JS_SPACE}]");
    [
        Regex::new(r#"["'`]([a-z][a-z0-9_]*)["'`]"#).expect("valid quoted-name pattern"),
        Regex::new(&format!(">{space}*([a-z][a-z0-9_]*){space}*<"))
            .expect("valid jsx-name pattern"),
    ]
}

/// Every candidate icon name in `text`: quoted names first, then names between JSX tags.
pub fn candidate_names(text: &str) -> Vec<String> {
    name_patterns()
        .iter()
        .flat_map(|pattern| {
            pattern
                .captures_iter(text)
                .filter_map(|captures| captures.get(1).map(|name| name.as_str().to_string()))
                .collect::<Vec<_>>()
        })
        .collect()
}

/// ICU's root collation order for `[a-z0-9_]`: underscore, then digits, then letters.
fn collation_weight(byte: u8) -> u8 {
    match byte {
        b'_' => 0,
        b'0'..=b'9' => 1 + (byte - b'0'),
        b'a'..=b'z' => 11 + (byte - b'a'),
        other => 100u8.saturating_add(other),
    }
}

fn locale_order(left: &str, right: &str) -> std::cmp::Ordering {
    left.bytes()
        .map(collation_weight)
        .cmp(right.bytes().map(collation_weight))
}

/// A font file held in memory, opened on demand for shaping.
pub struct FontFile {
    path: String,
    bytes: Vec<u8>,
}

pub struct Shaper<'a> {
    font: Font<DynamicFontTableProvider<'a>>,
}

impl FontFile {
    pub fn read(path: &Path) -> Result<Self> {
        let bytes = fs::read(path).context(|| format!("cannot read {}", path.display()))?;
        let file = Self {
            path: path.display().to_string(),
            bytes,
        };
        file.shaper()?;
        Ok(file)
    }

    pub fn from_bytes(path: &str, bytes: Vec<u8>) -> Result<Self> {
        let file = Self {
            path: path.to_string(),
            bytes,
        };
        file.shaper()?;
        Ok(file)
    }

    /// The font; `Err` when it cannot be read or is a collection.
    pub fn shaper(&self) -> Result<Shaper<'_>> {
        let data = ReadScope::new(&self.bytes)
            .read::<FontData<'_>>()
            .context(|| format!("cannot parse {}", self.path))?;
        if let FontData::OpenType(open_type) = &data
            && matches!(open_type.data, OpenTypeData::Collection(_))
        {
            return Err(Error(format!("{} is a font collection", self.path)));
        }
        let provider = data
            .table_provider(0)
            .context(|| format!("cannot parse {}", self.path))?;
        let font = Font::new(provider).context(|| format!("cannot parse {}", self.path))?;
        Ok(Shaper { font })
    }
}

impl Shaper<'_> {
    /// The ligature glyph an icon name shapes to, or `None` when the name is not an icon in this
    /// font (it shapes to its plain letters). One-character names are never icons.
    pub fn icon_glyph_id(&mut self, name: &str) -> Result<Option<u16>> {
        if name.encode_utf16().count() <= 1 {
            return Ok(None);
        }
        let glyphs = self
            .font
            .map_glyphs(name, tag::LATN, MatchingPresentation::NotRequired);
        let mask = FeatureMask::from(Feature::CCMP)
            | Feature::LOCL
            | Feature::RLIG
            | Feature::CALT
            | Feature::CLIG
            | Feature::LIGA
            | Feature::RCLT;
        let shaped = self
            .font
            .shape(glyphs, tag::LATN, None, mask, &[], None, false)
            .map_err(|(error, _)| Error(format!("cannot shape {name}: {error}")))?;
        Ok(match shaped.as_slice() {
            [single] => Some(single.glyph.glyph_index),
            _ => None,
        })
    }
}

/// Every string in app and design-system code that is an icon name of the full font. Deliberately
/// generous: a plain word that happens to be an icon name costs one glyph, a missed icon renders
/// as text.
pub fn used_icon_names(repo_root: &Path, source_font: &FontFile) -> Result<Vec<String>> {
    let mut shaper = source_font.shaper()?;
    let mut names: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for root in SCAN_ROOTS {
        let mut files = Vec::new();
        source_files(&repo_root.join(root), &mut files)?;
        for file in files {
            let bytes = fs::read(&file).context(|| format!("cannot read {}", file.display()))?;
            for name in candidate_names(&String::from_utf8_lossy(&bytes)) {
                if seen.insert(name.clone()) {
                    names.push(name);
                }
            }
        }
    }
    let mut used = Vec::new();
    for name in names {
        if shaper.icon_glyph_id(&name)?.is_some() {
            used.push(name);
        }
    }
    used.sort_by(|left, right| locale_order(left, right));
    Ok(used)
}

pub fn listed_icon_names(path: &Path) -> Result<Vec<String>> {
    let text = fs::read(path).context(|| format!("cannot read {}", path.display()))?;
    Ok(String::from_utf8_lossy(&text)
        .split('\n')
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect())
}

/// The check: the list covers every used name, and the subset renders every listed name.
pub fn check(repo_root: &Path) -> Result<()> {
    let listed_names = listed_icon_names(&repo_root.join(ICON_LIST))?;
    let source = FontFile::read(&repo_root.join(SOURCE_FONT))?;
    let used = used_icon_names(repo_root, &source)?;
    let listed: HashSet<&str> = listed_names.iter().map(String::as_str).collect();
    let missing: Vec<&str> = used
        .iter()
        .map(String::as_str)
        .filter(|name| !listed.contains(name))
        .collect();
    if !missing.is_empty() {
        return Err(Error(format!(
            "Icons used in code but missing from {ICON_LIST}: {}. Run `bun run icons:build`.",
            missing.join(", ")
        )));
    }
    let subset = FontFile::read(&repo_root.join(SUBSET_FONT))?;
    let mut shaper = subset.shaper()?;
    let mut seen = HashSet::new();
    let mut unrendered: Vec<&str> = Vec::new();
    for name in listed_names.iter().map(String::as_str) {
        if seen.insert(name) && shaper.icon_glyph_id(name)?.is_none() {
            unrendered.push(name);
        }
    }
    if !unrendered.is_empty() {
        return Err(Error(format!(
            "{SUBSET_FONT} does not render: {}. Run `bun run icons:build`.",
            unrendered.join(", ")
        )));
    }
    Ok(())
}
