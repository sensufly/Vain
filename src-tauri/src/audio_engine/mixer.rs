use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct RouteEntry {
    pub source_id: String,
    pub target_id: String,
    pub gain: f32,
    pub enabled: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct MixerState {
    pub routes: Vec<RouteEntry>,
}

impl MixerState {
    pub fn default_routes() -> Self {
        Self {
            routes: vec![
                RouteEntry { source_id: "system".into(), target_id: "speakers".into(), gain: 1.0, enabled: true },
                RouteEntry { source_id: "game".into(), target_id: "speakers".into(), gain: 1.0, enabled: true },
                RouteEntry { source_id: "chat".into(), target_id: "speakers".into(), gain: 1.0, enabled: true },
                RouteEntry { source_id: "music".into(), target_id: "speakers".into(), gain: 1.0, enabled: true },
                RouteEntry { source_id: "browser".into(), target_id: "speakers".into(), gain: 1.0, enabled: true },
                RouteEntry { source_id: "mic".into(), target_id: "stream_out".into(), gain: 1.0, enabled: true },
            ],
        }
    }
}
