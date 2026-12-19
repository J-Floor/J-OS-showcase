//! The Node-API surface. Each function returns a plain object with either the
//! value or an `error`, so the TypeScript plugin keeps its own `Result`.

use napi_derive::napi;

#[napi(object)]
pub struct InjectedImportMap {
    pub html: Option<String>,
    pub csp_source: Option<String>,
    pub error: Option<String>,
}

#[napi]
pub fn inject_import_map(html: String, import_map_json: String) -> InjectedImportMap {
    match crate::import_map::inject_import_map(&html, &import_map_json) {
        Ok(injected) => InjectedImportMap {
            html: Some(injected.html),
            csp_source: Some(injected.csp_source),
            error: None,
        },
        Err(error) => InjectedImportMap {
            html: None,
            csp_source: None,
            error: Some(error.to_owned()),
        },
    }
}

#[napi(object)]
pub struct ManifestResult {
    pub json: Option<String>,
    pub error: Option<String>,
}

#[napi]
pub fn without_theme_color(manifest_json: String) -> ManifestResult {
    match crate::manifest::without_theme_color(&manifest_json) {
        Ok(json) => ManifestResult {
            json: Some(json),
            error: None,
        },
        Err(error) => ManifestResult {
            json: None,
            error: Some(error.as_str().to_owned()),
        },
    }
}
