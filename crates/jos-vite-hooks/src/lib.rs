//! The web app's Vite build transforms, as plain functions with a Node-API
//! adapter. The Vite plugins in `apps/web/vite/` keep their hooks and call
//! these for the data work: the import map and its CSP hash, and the web
//! manifest without `theme_color`.

pub mod import_map;
mod js_json;
pub mod manifest;

#[cfg(feature = "node")]
#[allow(unsafe_code)] // The Node-API glue napi-derive generates.
pub mod node;
