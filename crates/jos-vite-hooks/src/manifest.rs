//! The web manifest without `theme_color`.

use serde_json::Value;

use crate::js_json::stringify;

/// Why the manifest could not be rewritten. The names match the J-OS
/// `parseJson` error and the plugin's own check.
#[derive(Debug, PartialEq, Eq)]
pub enum ManifestError {
    InvalidJson,
    NotAnObject,
}

impl ManifestError {
    pub fn as_str(&self) -> &'static str {
        match self {
            ManifestError::InvalidJson => "InvalidJson",
            ManifestError::NotAnObject => "NotAnObject",
        }
    }
}

/// The manifest JSON with its `theme_color` key removed, printed as
/// `JSON.stringify` prints the parsed object.
pub fn without_theme_color(manifest_json: &str) -> Result<String, ManifestError> {
    let mut manifest: Value =
        serde_json::from_str(manifest_json).map_err(|_| ManifestError::InvalidJson)?;
    let object = manifest.as_object_mut().ok_or(ManifestError::NotAnObject)?;
    object.shift_remove("theme_color");
    Ok(stringify(&manifest))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_theme_color_and_keeps_the_order_of_the_rest() {
        let manifest = r##"{"name":"App","theme_color":"#42b883","background_color":"#ffffff","icons":[{"src":"a.png","sizes":"64x64"}]}"##;
        assert_eq!(
            without_theme_color(manifest),
            Ok(r##"{"name":"App","background_color":"#ffffff","icons":[{"src":"a.png","sizes":"64x64"}]}"##.to_owned())
        );
    }

    #[test]
    fn rejects_text_that_is_not_a_json_object() {
        assert_eq!(without_theme_color("[1]"), Err(ManifestError::NotAnObject));
        assert_eq!(without_theme_color("{"), Err(ManifestError::InvalidJson));
        assert_eq!(without_theme_color("null"), Err(ManifestError::NotAnObject));
    }
}
