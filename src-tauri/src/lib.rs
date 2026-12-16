use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::WebviewWindow;
use tauri_plugin_dialog::DialogExt;

fn root_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("nkw-skin-figura")
}

fn skins_dir() -> PathBuf {
    root_dir().join("skins")
}

fn global_dir() -> PathBuf {
    root_dir().join("global")
}

fn avatars_dir() -> PathBuf {
    global_dir().join("avatars")
}

fn mc_cache_dir() -> PathBuf {
    root_dir().join("cache").join("minecraft")
}

fn check_id(id: &str) -> Result<&str, String> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("invalid id".into());
    }
    Ok(id)
}

fn check_uuid(id: &str) -> Result<&str, String> {
    if id.len() != 36
        || !id
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-')
    {
        return Err("invalid avatar id".into());
    }
    Ok(id)
}

fn to_data_url(bytes: &[u8], mime: &str) -> String {
    format!("data:{};base64,{}", mime, B64.encode(bytes))
}

fn from_data_url(url: &str) -> Result<Vec<u8>, String> {
    let idx = url.find(',').ok_or_else(|| "invalid data url".to_string())?;
    B64.decode(&url[idx + 1..]).map_err(|e| e.to_string())
}

fn read_json_val(path: &Path) -> Option<serde_json::Value> {
    let s = fs::read_to_string(path).ok()?;
    serde_json::from_str(&s).ok()
}

fn read_png_url(path: &Path) -> Option<String> {
    let b = fs::read(path).ok()?;
    Some(to_data_url(&b, "image/png"))
}

#[derive(Serialize)]
struct SkinEntry {
    project: serde_json::Value,
    thumb: Option<String>,
}

#[derive(Serialize)]
struct LoadedSkin {
    project: serde_json::Value,
    layers: HashMap<String, String>,
}

#[derive(Deserialize)]
struct SavePayload {
    project: serde_json::Value,
    layers: HashMap<String, String>,
    thumb: Option<String>,
}

#[tauri::command]
fn lib_list() -> Result<Vec<SkinEntry>, String> {
    let dir = skins_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if check_id(&name).is_err() {
            continue;
        }
        let p_path = entry.path().join("project.json");
        if let Some(project) = read_json_val(&p_path) {
            let thumb = read_png_url(&entry.path().join("thumb.png"));
            out.push(SkinEntry { project, thumb });
        }
    }
    Ok(out)
}

#[tauri::command]
fn lib_load(id: String) -> Result<Option<LoadedSkin>, String> {
    let id = check_id(&id)?;
    let dir = skins_dir().join(id);
    let Some(project) = read_json_val(&dir.join("project.json")) else {
        return Ok(None);
    };
    let mut ids: Vec<String> = Vec::new();
    if let Some(arr) = project.get("layers").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(lid) = item.get("id").and_then(|v| v.as_str()) {
                ids.push(lid.to_string());
            }
        }
    }
    if let Some(arr) = project.get("hair").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(lid) = item.get("id").and_then(|v| v.as_str()) {
                ids.push(lid.to_string());
            }
        }
    }
    if let Some(arr) = project.get("faceFrames").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(f) = item.as_str() {
                ids.push(format!("face_{}", f));
            }
        }
    }
    let mut layers = HashMap::new();
    for lid in ids {
        if let Ok(valid) = check_id(&lid) {
            if let Some(png) = read_png_url(&dir.join("layers").join(format!("{}.png", valid))) {
                layers.insert(lid, png);
            }
        }
    }
    Ok(Some(LoadedSkin { project, layers }))
}

#[tauri::command]
fn lib_save(payload: SavePayload) -> Result<bool, String> {
    let pid = payload
        .project
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "missing project.id".to_string())?;
    let pid = check_id(pid)?;
    let dir = skins_dir().join(pid);
    let layer_dir = dir.join("layers");
    fs::create_dir_all(&layer_dir).map_err(|e| e.to_string())?;

    let mut keep = HashSet::new();
    for (lid, url) in &payload.layers {
        let valid = check_id(lid)?;
        let fname = format!("{}.png", valid);
        keep.insert(fname.clone());
        let bytes = from_data_url(url)?;
        fs::write(layer_dir.join(fname), bytes).map_err(|e| e.to_string())?;
    }
    for entry in fs::read_dir(&layer_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let fname = entry.file_name().to_string_lossy().to_string();
        if !keep.contains(&fname) {
            let _ = fs::remove_file(entry.path());
        }
    }
    if let Some(thumb) = &payload.thumb {
        fs::write(dir.join("thumb.png"), from_data_url(thumb)?).map_err(|e| e.to_string())?;
    }
    let pretty = serde_json::to_string_pretty(&payload.project).map_err(|e| e.to_string())?;
    fs::write(dir.join("project.json"), pretty).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn lib_delete(id: String) -> Result<bool, String> {
    let id = check_id(&id)?;
    let target = skins_dir().join(id);
    if target.exists() {
        trash::delete(target).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

#[tauri::command]
async fn global_get(name: String) -> Result<Option<serde_json::Value>, String> {
    let valid = check_id(&name)?.to_string();
    tokio::task::spawn_blocking(move || read_json_val(&global_dir().join(format!("{}.json", valid))))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn global_set(name: String, value: serde_json::Value) -> Result<bool, String> {
    let valid = check_id(&name)?.to_string();
    tokio::task::spawn_blocking(move || {
        let dir = global_dir();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let raw = serde_json::to_string(&value).map_err(|e| e.to_string())?;
        fs::write(dir.join(format!("{}.json", valid)), raw).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn asset_path(kind: &str, id: &str) -> Result<PathBuf, String> {
    Ok(global_dir()
        .join(check_id(kind)?)
        .join(format!("{}.png", check_id(id)?)))
}

#[tauri::command]
fn asset_get(kind: String, id: String) -> Result<Option<String>, String> {
    Ok(read_png_url(&asset_path(&kind, &id)?))
}

#[tauri::command]
fn asset_set(kind: String, id: String, data_url: String) -> Result<bool, String> {
    let file = asset_path(&kind, &id)?;
    if let Some(p) = file.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    fs::write(file, from_data_url(&data_url)?).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn asset_delete(kind: String, id: String) -> Result<bool, String> {
    let file = asset_path(&kind, &id)?;
    if file.exists() {
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

fn validate_rel_path(rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.contains("..") || rel.starts_with('/') || rel.starts_with('\\') {
        return Err("bad file name".into());
    }
    let mut pb = PathBuf::new();
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err("bad file name".into());
        }
        pb.push(seg);
    }
    Ok(pb)
}

#[derive(Deserialize)]
#[serde(untagged)]
enum FileContent {
    Text(String),
    Bytes(Vec<u8>),
}

impl FileContent {
    fn as_bytes(&self) -> &[u8] {
        match self {
            FileContent::Text(s) => s.as_bytes(),
            FileContent::Bytes(b) => b,
        }
    }
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst_path)?;
        } else {
            fs::copy(entry.path(), dst_path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn figura_export(
    app: tauri::AppHandle,
    folder: String,
    files: HashMap<String, FileContent>,
    attach_ids: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Choose where to save the Figura avatar")
        .blocking_pick_folder();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let base_dir = picked.into_path().map_err(|e| e.to_string())?;
    let safe: String = folder
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == ' ')
        .collect();
    let safe = safe.trim();
    let dir = base_dir.join(if safe.is_empty() { "avatar" } else { safe });
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    for (name, content) in files {
        let rel = validate_rel_path(&name)?;
        let target = dir.join(rel);
        if let Some(p) = target.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::write(target, content.as_bytes()).map_err(|e| e.to_string())?;
    }

    if let Some(ids) = attach_ids {
        for id in ids {
            if let Ok(valid) = check_uuid(&id) {
                let src = avatars_dir().join(valid).join("files");
                if src.exists() {
                    let meta = read_json_val(&avatars_dir().join(valid).join("meta.json"));
                    let name = meta
                        .as_ref()
                        .and_then(|m| m.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("avatar");
                    let _ = copy_dir_all(&src, &base_dir.join(name));
                }
            }
        }
    }

    Ok(Some(dir.to_string_lossy().to_string()))
}

#[tauri::command]
fn figura_export_zip(
    app: tauri::AppHandle,
    name: String,
    files: HashMap<String, FileContent>,
) -> Result<Option<String>, String> {
    let safe: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == ' ')
        .collect();
    let safe = if safe.trim().is_empty() {
        "avatar".to_string()
    } else {
        safe.trim().to_string()
    };
    let picked = app
        .dialog()
        .file()
        .add_filter("Zip", &["zip"])
        .set_file_name(format!("{}.zip", safe))
        .blocking_save_file();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let out_path = picked.into_path().map_err(|e| e.to_string())?;
    let file = fs::File::create(&out_path).map_err(|e| e.to_string())?;
    let mut zw = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (rel, content) in files {
        let _ = validate_rel_path(&rel)?;
        zw.start_file(format!("{}/{}", safe, rel), opts)
            .map_err(|e| e.to_string())?;
        zw.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
    }
    zw.finish().map_err(|e| e.to_string())?;
    Ok(Some(out_path.to_string_lossy().to_string()))
}

#[tauri::command]
fn avatars_list() -> Result<Vec<serde_json::Value>, String> {
    let dir = avatars_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if let Some(meta) = read_json_val(&entry.path().join("meta.json")) {
            out.push(meta);
        }
    }
    out.sort_by(|a, b| {
        let ta = a.get("importedAt").and_then(|v| v.as_i64()).unwrap_or(0);
        let tb = b.get("importedAt").and_then(|v| v.as_i64()).unwrap_or(0);
        tb.cmp(&ta)
    });
    Ok(out)
}

fn list_rel_files(root: &Path, rel: &Path, out: &mut Vec<(String, u64)>) {
    let Ok(rd) = fs::read_dir(root.join(rel)) else {
        return;
    };
    for ent in rd.flatten() {
        let r = rel.join(ent.file_name());
        if ent.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            list_rel_files(root, &r, out);
        } else {
            let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
            out.push((r.to_string_lossy().replace('\\', "/"), size));
        }
    }
}

fn is_avatar_dir(dir: &Path) -> bool {
    let mut files = Vec::new();
    list_rel_files(dir, Path::new(""), &mut files);
    files.iter().any(|(f, _)| {
        let l = f.to_lowercase();
        l == "avatar.json" || l.ends_with(".bbmodel") || l.ends_with(".lua")
    })
}

fn import_avatar_dir(src: &Path, fallback_name: Option<&str>) -> Option<serde_json::Value> {
    if !is_avatar_dir(src) {
        return None;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let dest = avatars_dir().join(&id).join("files");
    copy_dir_all(src, &dest).ok()?;
    let mut files = Vec::new();
    list_rel_files(&dest, Path::new(""), &mut files);
    let bytes: u64 = files.iter().map(|(_, s)| *s).sum();
    let info = read_json_val(&dest.join("avatar.json")).unwrap_or(serde_json::json!({}));
    let name = info
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| fallback_name.map(|s| s.to_string()))
        .unwrap_or_else(|| {
            src.file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "avatar".into())
        });
    let authors: Vec<String> = info
        .get("authors")
        .or_else(|| info.get("author"))
        .map(|v| match v {
            serde_json::Value::Array(arr) => arr
                .iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect(),
            serde_json::Value::String(s) => vec![s.clone()],
            _ => vec![],
        })
        .unwrap_or_default();
    let desc = info
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut thumb: Option<String> = None;
    for (rel, sz) in &files {
        if rel.to_lowercase().ends_with(".png") && *sz < 300_000 {
            if let Some(url) = read_png_url(&dest.join(rel)) {
                thumb = Some(url);
                break;
            }
        }
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let meta = serde_json::json!({
        "id": id,
        "name": name,
        "authors": authors,
        "description": desc,
        "files": files.len(),
        "bytes": bytes,
        "importedAt": now,
        "thumb": thumb
    });
    let _ = fs::write(
        avatars_dir().join(&id).join("meta.json"),
        serde_json::to_string_pretty(&meta).unwrap_or_default(),
    );
    Some(meta)
}

#[derive(Serialize)]
struct ImportResult {
    added: Vec<serde_json::Value>,
    failed: Vec<String>,
}

#[tauri::command]
fn avatars_import(
    app: tauri::AppHandle,
    paths: Option<Vec<String>>,
    archives: Option<bool>,
) -> Result<ImportResult, String> {
    let picked_paths: Vec<PathBuf> = if let Some(p) = paths.filter(|x| !x.is_empty()) {
        p.into_iter().map(PathBuf::from).collect()
    } else if archives.unwrap_or(false) {
        let Some(res) = app
            .dialog()
            .file()
            .set_title("Choose Figura avatar archives")
            .add_filter("Avatar archives", &["zip"])
            .blocking_pick_files()
        else {
            return Ok(ImportResult {
                added: vec![],
                failed: vec![],
            });
        };
        res.into_iter().filter_map(|p| p.into_path().ok()).collect()
    } else {
        let Some(res) = app
            .dialog()
            .file()
            .set_title("Choose Figura avatar folders")
            .blocking_pick_folders()
        else {
            return Ok(ImportResult {
                added: vec![],
                failed: vec![],
            });
        };
        res.into_iter().filter_map(|p| p.into_path().ok()).collect()
    };

    let mut added = Vec::new();
    let mut failed = Vec::new();

    for p in picked_paths {
        if p.is_dir() {
            if let Some(m) = import_avatar_dir(&p, None) {
                added.push(m);
            } else {
                failed.push(
                    p.file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_default(),
                );
            }
        } else if p.is_file()
            && p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("zip"))
                .unwrap_or(false)
        {
            let tmp = std::env::temp_dir().join(format!("nkw-imp-{}", uuid::Uuid::new_v4()));
            let ok = (|| -> Result<(), String> {
                let f = fs::File::open(&p).map_err(|e| e.to_string())?;
                let mut za = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
                za.extract(&tmp).map_err(|e| e.to_string())?;
                Ok(())
            })();
            if ok.is_ok() {
                if let Some(m) = import_avatar_dir(
                    &tmp,
                    p.file_stem().and_then(|s| s.to_str()),
                ) {
                    added.push(m);
                } else if let Ok(rd) = fs::read_dir(&tmp) {
                    for ent in rd.flatten() {
                        if ent.path().is_dir() {
                            if let Some(m) = import_avatar_dir(&ent.path(), None) {
                                added.push(m);
                            }
                        }
                    }
                }
            } else {
                failed.push(
                    p.file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_default(),
                );
            }
            let _ = fs::remove_dir_all(&tmp);
        }
    }

    Ok(ImportResult { added, failed })
}

#[derive(Serialize)]
struct AvatarFileEntry {
    path: String,
    size: u64,
}

#[tauri::command]
fn avatars_files(id: String) -> Result<Vec<AvatarFileEntry>, String> {
    let id = check_uuid(&id)?;
    let dir = avatars_dir().join(id).join("files");
    let mut out = Vec::new();
    list_rel_files(&dir, Path::new(""), &mut out);
    Ok(out
        .into_iter()
        .map(|(path, size)| AvatarFileEntry { path, size })
        .collect())
}

#[tauri::command]
fn avatars_read(id: String, rel: String) -> Result<Option<String>, String> {
    let id = check_uuid(&id)?;
    let dir = avatars_dir().join(id).join("files");
    let rel_pb = validate_rel_path(&rel)?;
    let target = dir.join(rel_pb);
    let Ok(bytes) = fs::read(&target) else {
        return Ok(None);
    };
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ["png", "jpg", "jpeg", "gif", "webp"].contains(&ext.as_str()) {
        let mime = if ext == "jpg" { "jpeg" } else { &ext };
        return Ok(Some(to_data_url(&bytes, &format!("image/{}", mime))));
    }
    if bytes.len() > 8_000_000 {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok())
}

#[tauri::command]
fn avatars_update(id: String, patch: serde_json::Value) -> Result<(), String> {
    let id = check_uuid(&id)?;
    let file = avatars_dir().join(id).join("meta.json");
    if let Some(mut meta) = read_json_val(&file) {
        if let (Some(obj), Some(pobj)) = (meta.as_object_mut(), patch.as_object()) {
            for (k, v) in pobj {
                obj.insert(k.clone(), v.clone());
            }
        }
        let _ = fs::write(file, serde_json::to_string_pretty(&meta).unwrap_or_default());
    }
    Ok(())
}

#[tauri::command]
fn avatars_delete(id: String) -> Result<bool, String> {
    let id = check_uuid(&id)?;
    let target = avatars_dir().join(id);
    if target.exists() {
        trash::delete(target).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

fn mc_candidates(version: &str) -> Vec<(String, PathBuf)> {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let appdata = dirs::data_dir().unwrap_or_else(|| home.join("AppData").join("Roaming"));
    vec![
        ("cache".into(), mc_cache_dir().join(format!("{}.jar", version))),
        (
            "Prism Launcher".into(),
            appdata
                .join("PrismLauncher")
                .join("libraries")
                .join("com")
                .join("mojang")
                .join("minecraft")
                .join(version)
                .join(format!("minecraft-{}-client.jar", version)),
        ),
        (
            "Minecraft Launcher".into(),
            appdata
                .join(".minecraft")
                .join("versions")
                .join(version)
                .join(format!("{}.jar", version)),
        ),
        (
            "CurseForge".into(),
            home.join("curseforge")
                .join("minecraft")
                .join("Install")
                .join("versions")
                .join(version)
                .join(format!("{}.jar", version)),
        ),
    ]
}

fn check_mc_ver(v: &str) -> Result<&str, String> {
    if ["1.20.1", "1.21.1", "1.21.4"].contains(&v) {
        Ok(v)
    } else {
        Err("unsupported version".into())
    }
}

#[tauri::command]
fn mc_find(v: String) -> Result<Option<String>, String> {
    let v = check_mc_ver(&v)?;
    for (src, path) in mc_candidates(v) {
        if path.is_file() {
            return Ok(Some(src));
        }
    }
    Ok(None)
}

#[tauri::command]
fn mc_read(v: String) -> Result<Option<Vec<u8>>, String> {
    let v = check_mc_ver(&v)?;
    for (_, path) in mc_candidates(v) {
        if path.is_file() {
            return Ok(Some(fs::read(path).map_err(|e| e.to_string())?));
        }
    }
    Ok(None)
}

#[tauri::command]
async fn mc_download(v: String) -> Result<Vec<u8>, String> {
    let v = check_mc_ver(&v)?.to_string();
    let client = reqwest::Client::new();
    let manifest: serde_json::Value = client
        .get("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let ver_url = manifest["versions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|x| x["id"].as_str() == Some(&v)))
        .and_then(|x| x["url"].as_str())
        .ok_or_else(|| "version not found".to_string())?
        .to_string();

    let meta: serde_json::Value = client
        .get(ver_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let jar_url = meta["downloads"]["client"]["url"]
        .as_str()
        .ok_or_else(|| "missing jar url".to_string())?;
    let expected_sha1 = meta["downloads"]["client"]["sha1"]
        .as_str()
        .ok_or_else(|| "missing sha1".to_string())?;

    let bytes = client
        .get(jar_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?
        .to_vec();

    let mut hasher = Sha1::new();
    hasher.update(&bytes);
    let actual = format!("{:x}", hasher.finalize());
    if actual != expected_sha1 {
        return Err("checksum mismatch".into());
    }

    let cache = mc_cache_dir();
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    fs::write(cache.join(format!("{}.jar", v)), &bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedImage {
    name: String,
    data_url: String,
}

#[tauri::command]
fn dialog_open_image(app: tauri::AppHandle) -> Result<Option<OpenedImage>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "gif", "bmp", "webp"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase()
        .replace("jpg", "jpeg");
    let name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image")
        .to_string();
    Ok(Some(OpenedImage {
        name,
        data_url: to_data_url(&bytes, &format!("image/{}", ext)),
    }))
}

#[tauri::command]
fn dialog_save_file(
    app: tauri::AppHandle,
    data: Vec<u8>,
    default_name: String,
    ext: String,
    label: String,
) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter(&label, &[&ext])
        .set_file_name(&default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
fn dialog_save_png(
    app: tauri::AppHandle,
    data_url: String,
    default_name: String,
) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("PNG", &["png"])
        .set_file_name(&default_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, from_data_url(&data_url)?).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
fn set_zoom(window: WebviewWindow, factor: f64) -> Result<(), String> {
    window.set_zoom(factor).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            lib_list,
            lib_load,
            lib_save,
            lib_delete,
            global_get,
            global_set,
            asset_get,
            asset_set,
            asset_delete,
            figura_export,
            figura_export_zip,
            avatars_list,
            avatars_import,
            avatars_files,
            avatars_read,
            avatars_update,
            avatars_delete,
            mc_find,
            mc_read,
            mc_download,
            dialog_open_image,
            dialog_save_file,
            dialog_save_png,
            set_zoom,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
