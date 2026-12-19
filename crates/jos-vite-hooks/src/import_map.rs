//! Moves Rolldown's chunk import map into `index.html` and hashes it for the
//! Content-Security-Policy.

use std::sync::LazyLock;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use regex::Regex;
use sha2::{Digest, Sha256};

/// ECMAScript's `\s`: its WhiteSpace and LineTerminator code points. The
/// Unicode `White_Space` property Rust's `\s` uses differs (it has U+0085 and
/// lacks U+FEFF), and the tag search must match what the browser-side rule
/// was written against.
const JS_WHITESPACE: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

static FIRST_MODULE_TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r#"<script{JS_WHITESPACE}+type="module"|<link{JS_WHITESPACE}+rel="modulepreload""#
    ))
    .expect("the module tag pattern is valid")
});

pub const NO_MODULE_TAG: &str = "index.html has no module script or modulepreload";

/// The page with the import map inserted, and the CSP source that allows it.
#[derive(Debug, PartialEq, Eq)]
pub struct Injected {
    pub html: String,
    pub csp_source: String,
}

/// Inserts `<script type="importmap">` before the page's first module script
/// or modulepreload, and returns `'sha256-…'` of the exact inserted text.
pub fn inject_import_map(html: &str, import_map_json: &str) -> Result<Injected, &'static str> {
    let index = FIRST_MODULE_TAG.find(html).ok_or(NO_MODULE_TAG)?.start();
    let hash = STANDARD.encode(Sha256::digest(import_map_json.as_bytes()));
    let tag = format!(r#"<script type="importmap">{import_map_json}</script>"#);
    Ok(Injected {
        html: format!("{}{tag}{}", &html[..index], &html[index..]),
        csp_source: format!("'sha256-{hash}'"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAP: &str = r#"{"imports":{"a":"/assets/a-123.js"}}"#;

    #[test]
    fn inserts_before_the_first_module_script() {
        let html = r#"<head><meta charset="UTF-8" /><script type="module" crossorigin src="/a.js"></script><link rel="modulepreload" href="/x.js"></head>"#;
        let injected = inject_import_map(html, MAP).unwrap();
        assert_eq!(
            injected.html,
            format!(
                r#"<head><meta charset="UTF-8" /><script type="importmap">{MAP}</script><script type="module" crossorigin src="/a.js"></script><link rel="modulepreload" href="/x.js"></head>"#
            )
        );
    }

    #[test]
    fn inserts_before_a_modulepreload_that_comes_first() {
        let html = r#"<link rel="modulepreload" href="/x.js"><script type="module"></script>"#;
        let injected = inject_import_map(html, MAP).unwrap();
        assert!(injected.html.starts_with(r#"<script type="importmap">"#));
    }

    #[test]
    fn hashes_the_inserted_text_as_node_does() {
        // node -e 'console.log(require("crypto").createHash("sha256").update(MAP).digest("base64"))'
        let injected = inject_import_map(r#"<script type="module">"#, MAP).unwrap();
        assert_eq!(
            injected.csp_source,
            "'sha256-CbKndIlo09DSnUHezfa2Kxxc0eAqGOKMTkyi7/3hIsM='"
        );
    }

    #[test]
    fn matches_javascript_whitespace_only() {
        assert!(inject_import_map("<script\u{FEFF}type=\"module\">", MAP).is_ok());
        assert_eq!(
            inject_import_map("<script\u{85}type=\"module\">", MAP),
            Err(NO_MODULE_TAG)
        );
    }

    #[test]
    fn errors_without_a_module_tag() {
        assert_eq!(inject_import_map("<head></head>", MAP), Err(NO_MODULE_TAG));
    }
}
