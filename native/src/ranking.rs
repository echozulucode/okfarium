//! Comparable across bundles and generations. FTS only selects candidates.
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

fn fold(s: &str) -> String {
    if s.is_ascii() {
        return s.to_ascii_lowercase();
    }
    s.nfd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

pub struct Query {
    pub(crate) text: String,
    pub(crate) terms: Vec<String>,
}
impl Query {
    pub fn new(raw: &str) -> Self {
        let text = fold(raw.trim());
        let terms = text
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| !t.is_empty())
            .take(12)
            .map(str::to_owned)
            .collect();
        Self { text, terms }
    }
    pub fn score(&self, title: &str, path: &str, body: &str) -> Option<i64> {
        if self.text.is_empty() {
            return Some(i64::from(path == "index.md"));
        }
        let title = fold(title);
        let path = fold(path);
        let body = fold(body);
        if self.terms.is_empty() {
            return [title, path, body]
                .iter()
                .any(|s| s.contains(&self.text))
                .then_some(1);
        }
        let mut counts = [0u32; 12];
        let mut quality = 0i64;
        for (field, weight) in [(&title, 12), (&path, 4), (&body, 1)] {
            let mut freq = [0u32; 12];
            let mut length = 0;
            for word in field
                .split(|c: char| !c.is_alphanumeric())
                .filter(|s| !s.is_empty())
            {
                length += 1;
                for (i, term) in self.terms.iter().enumerate() {
                    if word.starts_with(term) {
                        freq[i] += 1;
                        counts[i] += 1;
                    }
                }
            }
            // Saturating term frequency with a fixed length pivot, independent of corpus size.
            let pivot = if weight == 1 { 180 } else { 8 };
            for n in freq.iter().take(self.terms.len()) {
                let tf = i64::from(*n);
                quality += weight * 100_000 * tf * pivot / ((tf + 1) * pivot + length);
            }
        }
        if counts[..self.terms.len()].contains(&0) {
            return None;
        }
        let tier = if title == self.text {
            4
        } else if title.contains(&self.text) {
            3
        } else if path.contains(&self.text) {
            2
        } else {
            1
        };
        if body.contains(&self.text) {
            quality += 100_000
        }
        // Content breaks equal scores before the mutable folder name.
        let tie = body.bytes().fold(2166136261u32, |h, b| {
            (h ^ u32::from(b)).wrapping_mul(16777619)
        });
        Some((tier << 60) + (quality << 32) + i64::from(tie))
    }
}
