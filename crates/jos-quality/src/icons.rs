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
use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BinaryExpression, BinaryOperator, ComputedMemberExpression, Directive, ExportAllDeclaration,
    ExportDeclaration, ExportFromDeclaration, ExportNamedDeclaration, Expression,
    ImportDeclaration, ImportExpression, JSXAttributeItem, JSXAttributeValue, JSXElementName,
    JSXOpeningElement, JSXText, ObjectProperty, PropertyKey, StringLiteral, TSType,
    TemplateLiteral, UnaryOperator,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::SourceType;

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

fn is_icon_word(text: &str) -> bool {
    let mut bytes = text.bytes();
    matches!(bytes.next(), Some(b'a'..=b'z'))
        && bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

/// The expression inside any parentheses.
fn unparenthesized<'b, 'a>(expression: &'b Expression<'a>) -> &'b Expression<'a> {
    let mut current = expression;
    while let Expression::ParenthesizedExpression(inner) = current {
        current = &inner.expression;
    }
    current
}

/// A string literal, or a template literal with no `${}`: a value that is only text.
fn is_plain_text(expression: &Expression<'_>) -> bool {
    match unparenthesized(expression) {
        Expression::StringLiteral(_) => true,
        Expression::TemplateLiteral(template) => template.expressions.is_empty(),
        _ => false,
    }
}

fn is_typeof(expression: &Expression<'_>) -> bool {
    matches!(
        unparenthesized(expression),
        Expression::UnaryExpression(unary) if unary.operator == UnaryOperator::Typeof
    )
}

/// A lowercase tag (`<div>`) or a namespaced one (`<svg:path>`): a DOM element, not a component.
fn is_intrinsic(name: &JSXElementName<'_>) -> bool {
    match name {
        JSXElementName::Identifier(identifier) => identifier
            .name
            .starts_with(|c: char| c.is_ascii_lowercase()),
        JSXElementName::NamespacedName(_) => true,
        _ => false,
    }
}

/// An attribute whose value is only text: `role="article"`, `type={"text"}`.
fn is_plain_attribute(item: &JSXAttributeItem<'_>) -> bool {
    let JSXAttributeItem::Attribute(attribute) = item else {
        return false;
    };
    match &attribute.value {
        Some(JSXAttributeValue::StringLiteral(_)) => true,
        Some(JSXAttributeValue::ExpressionContainer(container)) => container
            .expression
            .as_expression()
            .is_some_and(is_plain_text),
        _ => false,
    }
}

/// Collects the icon-name candidates of one file. Skips what the spec lists (see
/// `candidate_names`); keeps every other string, so a missed icon is the only costly mistake.
#[derive(Default)]
struct NameFinder {
    names: Vec<String>,
}

impl NameFinder {
    fn keep(&mut self, text: &str) {
        if is_icon_word(text) {
            self.names.push(text.to_string());
        }
    }
}

impl<'a> Visit<'a> for NameFinder {
    fn visit_string_literal(&mut self, literal: &StringLiteral<'a>) {
        if let Some(text) = literal.value.as_str() {
            self.keep(text);
        }
    }

    fn visit_template_literal(&mut self, template: &TemplateLiteral<'a>) {
        match template.quasis.first() {
            Some(quasi) if template.expressions.is_empty() => self.keep(&quasi.value.raw),
            _ => walk::walk_template_literal(self, template),
        }
    }

    fn visit_jsx_text(&mut self, text: &JSXText<'a>) {
        self.keep(text.value.trim());
    }

    fn visit_jsx_opening_element(&mut self, element: &JSXOpeningElement<'a>) {
        let intrinsic = is_intrinsic(&element.name);
        for item in &element.attributes {
            if !(intrinsic && is_plain_attribute(item)) {
                self.visit_jsx_attribute_item(item);
            }
        }
    }

    fn visit_directive(&mut self, _directive: &Directive<'a>) {}

    fn visit_ts_type(&mut self, _ts_type: &TSType<'a>) {}

    fn visit_import_declaration(&mut self, _import: &ImportDeclaration<'a>) {}

    fn visit_import_expression(&mut self, _import: &ImportExpression<'a>) {}

    fn visit_export_all_declaration(&mut self, _export: &ExportAllDeclaration<'a>) {}

    /// `export const a = ...` declares code that may name an icon. The `export { ... }` forms
    /// name only modules and export names, so they are skipped.
    fn visit_export_declaration(&mut self, export: &ExportDeclaration<'a>) {
        self.visit_declaration(&export.declaration);
    }

    fn visit_export_named_declaration(&mut self, _export: &ExportNamedDeclaration<'a>) {}

    fn visit_export_from_declaration(&mut self, _export: &ExportFromDeclaration<'a>) {}

    /// `typeof x === "string"` compares a type name, not an icon.
    fn visit_binary_expression(&mut self, binary: &BinaryExpression<'a>) {
        let equality = matches!(
            binary.operator,
            BinaryOperator::Equality
                | BinaryOperator::Inequality
                | BinaryOperator::StrictEquality
                | BinaryOperator::StrictInequality
        );
        if equality && (is_typeof(&binary.left) || is_typeof(&binary.right)) {
            for side in [&binary.left, &binary.right] {
                if !is_plain_text(side) {
                    self.visit_expression(side);
                }
            }
        } else {
            walk::walk_binary_expression(self, binary);
        }
    }

    /// `x["name"]` addresses a member; the string is its key.
    fn visit_computed_member_expression(&mut self, member: &ComputedMemberExpression<'a>) {
        self.visit_expression(&member.object);
        if !is_plain_text(&member.expression) {
            self.visit_expression(&member.expression);
        }
    }

    /// `{ "name": value }` names a key; only the value can be an icon.
    fn visit_object_property(&mut self, property: &ObjectProperty<'a>) {
        let text_key = matches!(property.key, PropertyKey::StaticStringLiteral(_))
            || property.key.as_expression().is_some_and(is_plain_text);
        if text_key {
            self.visit_expression(&property.value);
        } else {
            walk::walk_object_property(self, property);
        }
    }
}

/// Every candidate icon name in one source file, in source order. The file is parsed with Oxc,
/// so comments, types, import and export sources, directives, `typeof` comparisons, plain-HTML
/// attributes (`role`, `type`, `class`), computed keys and object keys are not candidates. Every
/// other string literal, plain template literal and JSX text is one. A file that does not parse
/// is an error that names it.
pub fn candidate_names(path: &str, source: &str) -> Result<Vec<String>> {
    let allocator = Allocator::default();
    let source_type = if path.ends_with(".tsx") {
        SourceType::tsx()
    } else {
        SourceType::ts()
    };
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if parsed.diagnostics.has_errors() {
        let reason = parsed
            .diagnostics
            .errors()
            .next()
            .map(ToString::to_string)
            .unwrap_or_default();
        return Err(Error(format!("cannot parse {path}: {reason}")));
    }
    let mut finder = NameFinder::default();
    finder.visit_program(&parsed.program);
    Ok(finder.names)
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

/// Every icon name the code uses that is an icon of the full font (see `candidate_names`).
/// Deliberately generous: a plain word that happens to be an icon name costs one glyph, a missed
/// icon renders as text.
pub fn used_icon_names(repo_root: &Path, source_font: &FontFile) -> Result<Vec<String>> {
    let mut shaper = source_font.shaper()?;
    let mut names: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for root in SCAN_ROOTS {
        let mut files = Vec::new();
        source_files(&repo_root.join(root), &mut files)?;
        for file in files {
            let bytes = fs::read(&file).context(|| format!("cannot read {}", file.display()))?;
            let text = String::from_utf8_lossy(&bytes);
            for name in candidate_names(&file.display().to_string(), &text)? {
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

/// The used icon names of the repository, sorted, read from the source font; what `icons-used`
/// prints and what the font build lists.
pub fn used_names(repo_root: &Path) -> Result<Vec<String>> {
    let source = FontFile::read(&repo_root.join(SOURCE_FONT))?;
    used_icon_names(repo_root, &source)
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
