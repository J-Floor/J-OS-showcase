//! The glob subset Vitest coverage configs use (picomatch with `dot: true`):
//! `**` segments, `*` and `?` within a segment, and `{a,b}` alternation.

fn expand(pattern: &str) -> Vec<String> {
    let Some(open) = pattern.find('{') else {
        return vec![pattern.to_owned()];
    };
    let Some(close) = pattern[open..].find('}').map(|offset| open + offset) else {
        return vec![pattern.to_owned()];
    };
    pattern[open + 1..close]
        .split(',')
        .flat_map(|choice| {
            expand(&format!(
                "{}{choice}{}",
                &pattern[..open],
                &pattern[close + 1..]
            ))
        })
        .collect()
}

fn segment_matches(pattern: &[u8], text: &[u8]) -> bool {
    match (pattern.first(), text.first()) {
        (None, None) => true,
        (Some(b'*'), _) => {
            segment_matches(&pattern[1..], text)
                || (!text.is_empty() && segment_matches(pattern, &text[1..]))
        }
        (Some(b'?'), Some(_)) => segment_matches(&pattern[1..], &text[1..]),
        (Some(p), Some(t)) if p == t => segment_matches(&pattern[1..], &text[1..]),
        _ => false,
    }
}

fn path_matches(pattern: &[&str], path: &[&str]) -> bool {
    match (pattern.first(), path.first()) {
        (None, None) => true,
        (Some(&"**"), _) => {
            path_matches(&pattern[1..], path)
                || (!path.is_empty() && path_matches(pattern, &path[1..]))
        }
        (Some(p), Some(t)) => {
            segment_matches(p.as_bytes(), t.as_bytes()) && path_matches(&pattern[1..], &path[1..])
        }
        _ => false,
    }
}

/// Whether the package-relative `path` matches `pattern`.
pub fn matches(pattern: &str, path: &str) -> bool {
    let segments: Vec<&str> = path.split('/').collect();
    expand(pattern).iter().any(|pattern| {
        let pattern: Vec<&str> = pattern.trim_start_matches("./").split('/').collect();
        path_matches(&pattern, &segments)
    })
}

#[cfg(test)]
mod tests {
    use super::matches;

    #[test]
    fn vitest_config_patterns() {
        assert!(matches("src/**/*.{ts,tsx}", "src/a.tsx"));
        assert!(matches("src/**/*.{ts,tsx}", "src/x/y/a.ts"));
        assert!(!matches("src/**/*.{ts,tsx}", "convex/a.ts"));
        assert!(matches("**/*.test.*", "src/a.test.tsx"));
        assert!(matches("**/_generated/**", "convex/_generated/api.ts"));
        assert!(matches("src/test-helpers.ts", "src/test-helpers.ts"));
        assert!(!matches("**/*.test.*", "src/atest.ts"));
    }
}
