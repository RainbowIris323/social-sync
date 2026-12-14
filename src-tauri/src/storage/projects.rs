//! Project documents and their posters.

use super::{
    ErrorCode, Result, StorageError, remove_if_present, update_atomically, validate_id,
    write_atomically,
};
use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// One project as the projects home lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    /// The project id, which is also its file name.
    pub id: String,
    /// The project name, or the id when the file cannot be read.
    pub name: String,
    /// When the project was last changed, in milliseconds since 1970.
    pub updated_at: f64,
    /// The sum of the lengths of the top-level `segments`, in seconds.
    pub duration_seconds: f64,
    /// The poster image's absolute path, if the project has one.
    pub poster_path: Option<String>,
    /// When the poster was last written, in milliseconds since 1970, if the project has one. The
    /// interface adds it to the poster's URL, so a new poster is not served from a cache.
    pub poster_modified: Option<f64>,
    /// Whether the file is a JSON object; an unreadable file is still listed.
    pub readable: bool,
}

/// The folder of project files under the root.
fn projects_dir(root: &Path) -> PathBuf {
    root.join("projects")
}

/// The project file of a checked id.
fn project_path(root: &Path, id: &str) -> Result<PathBuf> {
    validate_id(id)?;
    Ok(projects_dir(root).join(format!("{id}.json")))
}

/// The poster file of a checked id.
fn poster_path(root: &Path, id: &str) -> Result<PathBuf> {
    validate_id(id)?;
    Ok(root.join("posters").join(format!("{id}.jpg")))
}

/// Parses project text, requiring a JSON object.
fn parse_object(text: &str) -> Option<Map<String, Value>> {
    match serde_json::from_str(text) {
        Ok(Value::Object(object)) => Some(object),
        _ => None,
    }
}

/// The sum of `sourceEnd - sourceStart` over the top-level `segments`, ignoring malformed entries.
fn duration_of(project: &Map<String, Value>) -> f64 {
    let Some(Value::Array(segments)) = project.get("segments") else {
        return 0.0;
    };
    segments
        .iter()
        .filter_map(|segment| {
            let start = segment.get("sourceStart")?.as_f64()?;
            let end = segment.get("sourceEnd")?.as_f64()?;
            Some((end - start).max(0.0))
        })
        .sum()
}

/// A file's modification time in milliseconds since 1970, or 0 when it cannot be read.
fn modified_millis(path: &Path) -> f64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0.0, |elapsed| elapsed.as_secs_f64() * 1000.0)
}

/// Lists every `<id>.json` file in `projects/`, newest first. A file that is not a JSON object is
/// listed with `readable: false`, its id as its name and its modification time, rather than
/// failing the whole list. A missing `projects/` folder gives an empty list.
pub fn list(root: &Path) -> Result<Vec<ProjectSummary>> {
    const ACTION: &str = "Listing the projects";
    let entries = match fs::read_dir(projects_dir(root)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(StorageError::io(ACTION, &error)),
    };
    let mut summaries = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| StorageError::io(ACTION, &e))?;
        let file_name = entry.file_name();
        let Some(id) = file_name
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
        else {
            continue;
        };
        if validate_id(id).is_err() || !entry.path().is_file() {
            continue;
        }
        let path = entry.path();
        let project = fs::read_to_string(&path)
            .ok()
            .as_deref()
            .and_then(parse_object);
        let poster = poster_path(root, id)?;
        let has_poster = poster.is_file();
        let poster_path = has_poster.then(|| poster.to_string_lossy().into_owned());
        let poster_modified = has_poster.then(|| modified_millis(&poster));
        let summary = match project {
            Some(project) => ProjectSummary {
                id: id.to_string(),
                name: project
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(id)
                    .to_string(),
                updated_at: project
                    .get("updatedAt")
                    .and_then(Value::as_f64)
                    .unwrap_or_else(|| modified_millis(&path)),
                duration_seconds: duration_of(&project),
                poster_path,
                poster_modified,
                readable: true,
            },
            None => ProjectSummary {
                id: id.to_string(),
                name: id.to_string(),
                updated_at: modified_millis(&path),
                duration_seconds: 0.0,
                poster_path,
                poster_modified,
                readable: false,
            },
        };
        summaries.push(summary);
    }
    summaries.sort_by(|a, b| {
        b.updated_at
            .total_cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(summaries)
}

/// Returns a project file's JSON text, unchanged. Fails with `not-found` when there is none.
pub fn load(root: &Path, id: &str) -> Result<String> {
    let path = project_path(root, id)?;
    fs::read_to_string(path).map_err(|e| StorageError::io("Opening the project", &e))
}

/// Saves a project atomically (see [`write_atomically`]). The text must be a JSON object whose
/// `id` equals `id`, or nothing is written and the error is `invalid-json`.
pub fn save(root: &Path, id: &str, json: &str) -> Result<()> {
    let path = project_path(root, id)?;
    let matches = parse_object(json)
        .is_some_and(|project| project.get("id").and_then(Value::as_str) == Some(id));
    if !matches {
        return Err(StorageError::new(
            ErrorCode::InvalidJson,
            "The project could not be saved: it is not a project with this id.",
        ));
    }
    write_atomically(&path, json.as_bytes(), "Saving the project")
}

/// Changes a project's `name` field and nothing else, atomically and with no other write to the
/// file in between. Fails with `not-found` when there is no such project and `invalid-json` when
/// the file is not a JSON object.
pub fn rename(root: &Path, id: &str, name: &str) -> Result<()> {
    const ACTION: &str = "Renaming the project";
    let path = project_path(root, id)?;
    update_atomically(&path, ACTION, |current| {
        let current = current.ok_or_else(|| {
            StorageError::new(
                ErrorCode::NotFound,
                format!("{ACTION} failed: the file is missing."),
            )
        })?;
        let mut project = match serde_json::from_slice(&current) {
            Ok(Value::Object(project)) => project,
            _ => {
                return Err(StorageError::new(
                    ErrorCode::InvalidJson,
                    "The project could not be renamed: its file cannot be read.",
                ));
            }
        };
        project.insert("name".to_string(), Value::String(name.to_string()));
        serde_json::to_vec(&project)
            .map(Some)
            .map_err(|e| StorageError::new(ErrorCode::Io, format!("{ACTION} failed: {e}")))
    })
}

/// Removes a project's file, its poster and its `media/<id>/` folder. Parts that are already gone
/// are not an error.
pub fn delete(root: &Path, id: &str) -> Result<()> {
    const ACTION: &str = "Deleting the project";
    remove_if_present(&project_path(root, id)?, ACTION)?;
    remove_if_present(&poster_path(root, id)?, ACTION)?;
    match fs::remove_dir_all(root.join("media").join(id)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(StorageError::io(ACTION, &error))
        }
        _ => Ok(()),
    }
}

/// Saves a project's poster JPEG atomically as `posters/<id>.jpg`.
pub fn save_poster(root: &Path, id: &str, jpeg: &[u8]) -> Result<()> {
    write_atomically(&poster_path(root, id)?, jpeg, "Saving the poster")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project_file(root: &Path, id: &str) -> std::path::PathBuf {
        root.join("projects").join(format!("{id}.json"))
    }

    #[test]
    fn save_then_load_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let text = r#"{"id":"p1","name":"A"}"#;
        save(dir.path(), "p1", text).unwrap();
        assert_eq!(load(dir.path(), "p1").unwrap(), text);
        let names: Vec<_> = fs::read_dir(dir.path().join("projects"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, ["p1.json"]);
    }

    #[test]
    fn save_keeps_the_old_file_when_the_new_text_is_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let text = r#"{"id":"p1","name":"A"}"#;
        save(dir.path(), "p1", text).unwrap();
        let error = save(dir.path(), "p1", "{").unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidJson);
        assert_eq!(load(dir.path(), "p1").unwrap(), text);
    }

    #[test]
    fn save_rejects_text_whose_id_does_not_match() {
        let dir = tempfile::tempdir().unwrap();
        for text in [r#"{"id":"p2"}"#, r#"{"name":"A"}"#, "[]", "1"] {
            let error = save(dir.path(), "p1", text).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidJson, "{text}");
        }
        assert_eq!(
            load(dir.path(), "p1").unwrap_err().code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn list_reports_unreadable_files_without_failing() {
        let dir = tempfile::tempdir().unwrap();
        let good = r#"{"id":"p1","name":"A","updatedAt":5,
            "segments":[{"sourceStart":2,"sourceEnd":5},{"sourceStart":8,"sourceEnd":10}]}"#;
        fs::create_dir_all(dir.path().join("projects")).unwrap();
        fs::write(project_file(dir.path(), "p1"), good).unwrap();
        fs::write(project_file(dir.path(), "bad"), "xx").unwrap();
        // Leftovers that are not project files are not listed.
        fs::write(dir.path().join("projects").join("p1.json.tmp"), "{").unwrap();

        let mut list = list(dir.path()).unwrap();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(list.len(), 2);
        let bad = &list[0];
        assert_eq!((bad.id.as_str(), bad.readable), ("bad", false));
        let p1 = &list[1];
        assert_eq!(p1.id, "p1");
        assert!(p1.readable);
        assert_eq!(p1.name, "A");
        assert_eq!(p1.duration_seconds, 5.0);
        assert_eq!(p1.updated_at, 5.0);
        assert_eq!(p1.poster_path, None);
    }

    #[test]
    fn list_of_an_empty_root_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        assert!(list(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn list_gives_the_poster_path() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "p1", r#"{"id":"p1","name":"A"}"#).unwrap();
        save_poster(dir.path(), "p1", &[0xff, 0xd8]).unwrap();
        let list = list(dir.path()).unwrap();
        let poster = list[0].poster_path.as_deref().unwrap();
        assert_eq!(Path::new(poster), dir.path().join("posters").join("p1.jpg"));
        assert_eq!(fs::read(poster).unwrap(), [0xff, 0xd8]);
    }

    #[test]
    fn list_gives_the_poster_modification_time_to_version_its_url() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "p1", r#"{"id":"p1","name":"A"}"#).unwrap();
        save(dir.path(), "p2", r#"{"id":"p2","name":"B"}"#).unwrap();
        save_poster(dir.path(), "p1", &[0xff, 0xd8]).unwrap();
        let mut list = list(dir.path()).unwrap();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        let expected = modified_millis(&dir.path().join("posters").join("p1.jpg"));
        assert!(expected > 0.0);
        assert_eq!(list[0].poster_modified, Some(expected));
        assert_eq!(list[1].poster_modified, None);
    }

    #[test]
    fn rejects_ids_that_escape_the_directory() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            load(dir.path(), "../x").unwrap_err().code,
            ErrorCode::InvalidId
        );
        assert_eq!(
            save(dir.path(), "../x", r#"{"id":"../x"}"#)
                .unwrap_err()
                .code,
            ErrorCode::InvalidId
        );
        assert_eq!(
            delete(dir.path(), "..").unwrap_err().code,
            ErrorCode::InvalidId
        );
        assert_eq!(
            save_poster(dir.path(), "a/b", &[]).unwrap_err().code,
            ErrorCode::InvalidId
        );
    }

    #[test]
    fn rename_changes_only_the_name() {
        let dir = tempfile::tempdir().unwrap();
        let text = r#"{"id":"p1","name":"A","updatedAt":7,"segments":[{"sourceStart":0}]}"#;
        save(dir.path(), "p1", text).unwrap();
        rename(dir.path(), "p1", "B").unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&load(dir.path(), "p1").unwrap()).unwrap();
        let mut expected: serde_json::Value = serde_json::from_str(text).unwrap();
        expected["name"] = "B".into();
        assert_eq!(after, expected);
    }

    #[test]
    fn delete_removes_the_project_its_media_and_its_poster() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "p1", r#"{"id":"p1","name":"A"}"#).unwrap();
        save(dir.path(), "p2", r#"{"id":"p2","name":"B"}"#).unwrap();
        save_poster(dir.path(), "p1", &[1]).unwrap();
        let media = dir.path().join("media").join("p1");
        fs::create_dir_all(&media).unwrap();
        fs::write(media.join("m1.mp4"), [1, 2]).unwrap();

        delete(dir.path(), "p1").unwrap();
        assert!(!project_file(dir.path(), "p1").exists());
        assert!(!dir.path().join("posters").join("p1.jpg").exists());
        assert!(!media.exists());
        assert!(project_file(dir.path(), "p2").exists());
        // Deleting again is not an error.
        delete(dir.path(), "p1").unwrap();
    }

    #[test]
    fn concurrent_saves_and_renames_leave_a_whole_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        // Large enough that an interleaved write would show as a torn file.
        let pad = "x".repeat(64 * 1024);
        save(
            root,
            "p1",
            &format!(r#"{{"id":"p1","name":"start","pad":"{pad}"}}"#),
        )
        .unwrap();
        let mut names = vec!["start".to_string()];
        let outcomes: Vec<_> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8)
                .map(|thread| {
                    let pad = &pad;
                    scope.spawn(move || {
                        (0..25)
                            .map(|round| {
                                let name = format!("t{thread}-r{round}");
                                let outcome = if thread % 2 == 0 {
                                    let json =
                                        format!(r#"{{"id":"p1","name":"{name}","pad":"{pad}"}}"#);
                                    save(root, "p1", &json)
                                } else {
                                    rename(root, "p1", &name)
                                };
                                (name, outcome)
                            })
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            handles
                .into_iter()
                .flat_map(|h| h.join().unwrap())
                .collect()
        });
        for (name, outcome) in outcomes {
            assert_eq!(outcome, Ok(()), "{name}");
            names.push(name);
        }
        let text = load(root, "p1").unwrap();
        let project: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(project["id"], "p1");
        assert_eq!(project["pad"], pad.as_str());
        assert!(names.iter().any(|name| project["name"] == name.as_str()));
        let leftovers: Vec<_> = fs::read_dir(root.join("projects"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(leftovers, ["p1.json"]);
    }
}
