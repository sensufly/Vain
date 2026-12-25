mod audio_engine;

use audio_engine::{AudioEngine, ChannelState, MicProcessingState, Preset};
use audio_engine::devices::{self, AudioDevice};
use audio_engine::mixer::MixerState;
use audio_engine::pipeline::MicPipeline;
use audio_engine::sessions::{self, AudioSession};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::path::PathBuf;
use tauri::Manager;
use tauri::tray::{TrayIconBuilder, MouseButton, MouseButtonState, TrayIconEvent};
use tauri::menu::{MenuBuilder, MenuItemBuilder};

struct AppState {
    engine: AudioEngine,
    mixer: Arc<RwLock<MixerState>>,
    pipeline: Arc<RwLock<MicPipeline>>,
    mic_muted: Arc<AtomicBool>,
}

#[derive(Serialize, Deserialize)]
struct PipelineStatus {
    running: bool,
    input_level: f32,
    output_level: f32,
    gain_reduction: f32,
}

#[derive(Serialize, Deserialize, Clone)]
struct SavedSettings {
    master_volume: f32,
    channels: Vec<ChannelState>,
    mic_processing: MicProcessingState,
}

fn settings_path() -> PathBuf {
    let mut p = dirs_next::config_dir().unwrap_or_else(|| PathBuf::from("."));
    p.push("Vain");
    let _ = std::fs::create_dir_all(&p);
    p.push("settings.json");
    p
}

// ─── Channel Commands ───

#[tauri::command]
fn get_channels(state: tauri::State<'_, AppState>) -> Vec<ChannelState> {
    state.engine.channels.read().clone()
}

#[tauri::command]
fn set_channel_volume(state: tauri::State<'_, AppState>, id: String, volume: f32) {
    let mut channels = state.engine.channels.write();
    if let Some(ch) = channels.iter_mut().find(|c| c.id == id) {
        ch.volume = volume.clamp(0.0, 1.0);
    }
}

#[tauri::command]
fn set_channel_mute(state: tauri::State<'_, AppState>, id: String, muted: bool) {
    let mut channels = state.engine.channels.write();
    if let Some(ch) = channels.iter_mut().find(|c| c.id == id) {
        ch.muted = muted;
    }
}

#[tauri::command]
fn set_channel_solo(state: tauri::State<'_, AppState>, id: String, solo: bool) {
    let mut channels = state.engine.channels.write();
    if let Some(ch) = channels.iter_mut().find(|c| c.id == id) {
        ch.solo = solo;
    }
}

#[tauri::command]
fn get_master_volume(state: tauri::State<'_, AppState>) -> f32 {
    *state.engine.master_volume.read()
}

#[tauri::command]
fn set_master_volume(state: tauri::State<'_, AppState>, volume: f32) {
    *state.engine.master_volume.write() = volume.clamp(0.0, 1.0);
}

// ─── Device Commands ───

#[tauri::command]
fn get_devices() -> Vec<AudioDevice> {
    devices::list_devices()
}

// ─── Mic Processing Commands ───

#[tauri::command]
fn get_mic_processing(state: tauri::State<'_, AppState>) -> MicProcessingState {
    state.engine.mic_processing.read().clone()
}

#[tauri::command]
fn set_mic_processing(state: tauri::State<'_, AppState>, processing: MicProcessingState) {
    *state.engine.mic_processing.write() = processing;
}

// ─── Mic Mute ───

#[tauri::command]
fn toggle_mic_mute(state: tauri::State<'_, AppState>) -> bool {
    let was = state.mic_muted.load(Ordering::SeqCst);
    state.mic_muted.store(!was, Ordering::SeqCst);
    let mut channels = state.engine.channels.write();
    if let Some(ch) = channels.iter_mut().find(|c| c.id == "mic") {
        ch.muted = !was;
    }
    !was
}

#[tauri::command]
fn get_mic_muted(state: tauri::State<'_, AppState>) -> bool {
    state.mic_muted.load(Ordering::SeqCst)
}

// ─── Pipeline Commands ───

#[tauri::command]
fn start_pipeline(state: tauri::State<'_, AppState>, input_device: Option<String>, output_device: Option<String>) -> Result<String, String> {
    let mut pipeline = state.pipeline.write();
    pipeline.start(input_device.as_deref(), output_device.as_deref())?;
    Ok("Pipeline started".into())
}

#[tauri::command]
fn stop_pipeline(state: tauri::State<'_, AppState>) -> String {
    state.pipeline.write().stop();
    "Pipeline stopped".into()
}

#[tauri::command]
fn get_pipeline_status(state: tauri::State<'_, AppState>) -> PipelineStatus {
    let pipeline = state.pipeline.read();
    PipelineStatus {
        running: pipeline.is_running(),
        input_level: *pipeline.input_level.read(),
        output_level: *pipeline.output_level.read(),
        gain_reduction: *pipeline.gain_reduction.read(),
    }
}

// ─── Preset Commands ───

#[tauri::command]
fn get_presets(state: tauri::State<'_, AppState>) -> Vec<Preset> {
    state.engine.presets.read().clone()
}

// ─── Session Commands ───

#[tauri::command]
fn get_audio_sessions() -> Vec<AudioSession> {
    sessions::get_audio_sessions()
}

#[tauri::command]
fn set_app_volume(pid: u32, volume: f32) -> Result<(), String> {
    sessions::set_session_volume(pid, volume)
}

// ─── Mixer Commands ───

#[tauri::command]
fn get_mixer_state(state: tauri::State<'_, AppState>) -> MixerState {
    state.mixer.read().clone()
}

// ─── Settings Save/Load ───

#[tauri::command]
fn save_settings(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let settings = SavedSettings {
        master_volume: *state.engine.master_volume.read(),
        channels: state.engine.channels.read().clone(),
        mic_processing: state.engine.mic_processing.read().clone(),
    };
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(settings_path(), json).map_err(|e| e.to_string())?;
    Ok("Settings saved".into())
}

#[tauri::command]
fn load_settings(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let path = settings_path();
    if !path.exists() {
        return Ok("No saved settings found".into());
    }
    let json = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let settings: SavedSettings = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    *state.engine.master_volume.write() = settings.master_volume;
    *state.engine.channels.write() = settings.channels;
    *state.engine.mic_processing.write() = settings.mic_processing;
    Ok("Settings loaded".into())
}

// ─── Window Commands ───

#[tauri::command]
async fn close_window(window: tauri::Window) {
    let _ = window.hide();
}

#[tauri::command]
async fn minimize_window(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
async fn maximize_window(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mic_params = Arc::new(RwLock::new(audio_engine::default_mic_processing()));
    let pipeline = MicPipeline::new(mic_params.clone());

    let state = AppState {
        engine: AudioEngine::new_with_mic(mic_params),
        mixer: Arc::new(RwLock::new(MixerState::default_routes())),
        pipeline: Arc::new(RwLock::new(pipeline)),
        mic_muted: Arc::new(AtomicBool::new(false)),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            get_channels,
            set_channel_volume,
            set_channel_mute,
            set_channel_solo,
            get_master_volume,
            set_master_volume,
            get_devices,
            get_mic_processing,
            set_mic_processing,
            toggle_mic_mute,
            get_mic_muted,
            get_presets,
            get_audio_sessions,
            set_app_volume,
            get_mixer_state,
            start_pipeline,
            stop_pipeline,
            get_pipeline_status,
            save_settings,
            load_settings,
            close_window,
            minimize_window,
            maximize_window,
        ])
        .setup(|app| {
            // Load saved settings on startup
            let state: tauri::State<AppState> = app.state();
            let path = settings_path();
            if path.exists() {
                if let Ok(json) = std::fs::read_to_string(&path) {
                    if let Ok(settings) = serde_json::from_str::<SavedSettings>(&json) {
                        *state.engine.master_volume.write() = settings.master_volume;
                        *state.engine.channels.write() = settings.channels;
                        *state.engine.mic_processing.write() = settings.mic_processing;
                    }
                }
            }

            // System tray
            let show_item = MenuItemBuilder::with_id("show", "Show Vain").build(app)?;
            let mute_item = MenuItemBuilder::with_id("mute", "Toggle Mute").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .item(&show_item)
                .item(&mute_item)
                .separator()
                .item(&quit_item)
                .build()?;

            let _tray = TrayIconBuilder::new()
                .tooltip("Vain Audio")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&tray_menu)
                .on_menu_event(move |app, event| {
                    match event.id().as_ref() {
                        "show" => {
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        "mute" => {
                            let st: tauri::State<AppState> = app.state();
                            let was = st.mic_muted.load(Ordering::SeqCst);
                            st.mic_muted.store(!was, Ordering::SeqCst);
                            let mut channels = st.engine.channels.write();
                            if let Some(ch) = channels.iter_mut().find(|c| c.id == "mic") {
                                ch.muted = !was;
                            }
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Vain");
}
