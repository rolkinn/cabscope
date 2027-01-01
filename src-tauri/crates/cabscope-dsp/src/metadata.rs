#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedMetadata {
    pub pack: String,
    pub cab: Option<String>,
    pub speaker: Option<String>,
    pub mic: Option<String>,
}

/// Extracts guitar cab size, speaker model, microphone, and pack name from filename & relative path.
pub fn parse_ir_metadata(file_name: &str, relative_path: &str) -> ParsedMetadata {
    let normalized = format!(
        " {} ",
        relative_path
            .replace(['\\', '/', '_', '-', '.', '(', ')', '[', ']'], " ")
            .to_lowercase()
    );
    let file_norm = format!(
        " {} ",
        file_name
            .replace(['_', '-', '.', '(', ')', '[', ']'], " ")
            .to_lowercase()
    );

    let pack = relative_path
        .replace('\\', "/")
        .split('/')
        .rev()
        .nth(1)
        .filter(|s| !s.is_empty())
        .unwrap_or("Root")
        .to_string();

    let cab = detect_cab(&file_norm).or_else(|| detect_cab(&normalized));
    let speaker = detect_speaker(&file_norm).or_else(|| detect_speaker(&normalized));
    let mic = detect_mic(&file_norm).or_else(|| detect_mic(&normalized));

    ParsedMetadata {
        pack,
        cab,
        speaker,
        mic,
    }
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

fn detect_cab(s: &str) -> Option<String> {
    let rules: &[(&str, &[&str])] = &[
        ("4x12", &[" 4x12 ", " 412 ", " 4 12 "]),
        ("2x12", &[" 2x12 ", " 212 ", " 2 12 "]),
        ("1x12", &[" 1x12 ", " 112 ", " 1 12 "]),
        ("4x10", &[" 4x10 ", " 410 ", " 4 10 "]),
        ("2x10", &[" 2x10 ", " 210 ", " 2 10 "]),
        ("1x10", &[" 1x10 ", " 110 ", " 1 10 "]),
        ("1x15", &[" 1x15 ", " 115 ", " 1 15 "]),
    ];
    for (label, tokens) in rules {
        if contains_any(s, tokens) {
            return Some((*label).to_string());
        }
    }
    None
}

fn detect_speaker(s: &str) -> Option<String> {
    let rules: &[(&str, &[&str])] = &[
        ("V30", &[" v30 ", " vintage 30 ", " vintage30 ", " mesav30 ", " v30s "]),
        ("Greenback", &[" greenback ", " g12m ", " m25 ", " g12m25 ", " gb "]),
        ("Creamback H75", &[" h75 ", " g12h75 ", " creamback 75 ", " g12h 75 "]),
        ("Creamback M65", &[" m65 ", " g12m65 ", " creamback 65 ", " creamback "]),
        ("G12T-75", &[" t75 ", " g12t75 ", " g12t 75 "]),
        ("G12K-100", &[" k100 ", " g12k100 ", " g12k 100 "]),
        ("G12H-30", &[" h30 ", " g12h30 ", " g12h 30 ", " anniversary "]),
        ("Alnico Blue", &[" alnico blue ", " blue ", " g12 blue "]),
        ("Alnico Gold", &[" alnico gold ", " gold "]),
        ("EV12L", &[" ev12l ", " evm12l ", " evm 12l "]),
        ("Jensen", &[" jensen ", " c12n ", " c12k ", " p12q ", " p12r ", " c10r "]),
        ("EVH", &[" evh ", " g12evh "]),
        ("DV-77", &[" dv77 ", " dv 77 "]),
        ("V-Type", &[" vtype ", " v type "]),
    ];
    for (label, tokens) in rules {
        if contains_any(s, tokens) {
            return Some((*label).to_string());
        }
    }
    None
}

fn detect_mic(s: &str) -> Option<String> {
    let rules: &[(&str, &[&str])] = &[
        ("Mix", &[" mix ", " blend ", " fredman ", " dual ", " multi ", " summary ", " sum "]),
        ("SM57", &[" sm57 ", " 57 ", " 57m ", " 57off ", " 57cap "]),
        ("R121", &[" r121 ", " 121 ", " royer "]),
        ("MD421", &[" md421 ", " 421 "]),
        ("U87", &[" u87 ", " 87 "]),
        ("M160", &[" m160 ", " 160 "]),
        ("e906", &[" e906 ", " 906 "]),
        ("e609", &[" e609 ", " 609 "]),
        ("C414", &[" c414 ", " 414 "]),
        ("SM7B", &[" sm7b ", " sm7 ", " 7b "]),
        ("KSM313", &[" ksm313 ", " 313 "]),
        ("U47", &[" u47 ", " 47 "]),
        ("M201", &[" m201 ", " 201 "]),
        ("Room", &[" room ", " amb ", " ambient ", " far "]),
    ];
    for (label, tokens) in rules {
        if contains_any(s, tokens) {
            return Some((*label).to_string());
        }
    }
    None
}
