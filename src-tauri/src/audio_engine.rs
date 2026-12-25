use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub mod devices;
pub mod dsp;
pub mod pipeline;
pub mod mixer;
pub mod sessions;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ChannelState {
    pub id: String,
    pub name: String,
    pub volume: f32,
    pub muted: bool,
    pub solo: bool,
    pub peak_l: f32,
    pub peak_r: f32,
    pub rms_l: f32,
    pub rms_r: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct EffectState {
    pub enabled: bool,
    pub params: serde_json::Value,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct MicProcessingState {
    pub pre_gain: f32,
    pub monitor: bool,
    pub noise_gate: NoiseGateParams,
    pub compressor: CompressorParams,
    pub eq: EqParams,
    pub limiter: LimiterParams,
    pub de_esser: DeEsserParams,
    pub reverb: ReverbParams,
    pub echo: EchoParams,
    pub pitch: PitchParams,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct NoiseGateParams {
    pub enabled: bool,
    pub threshold: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    pub hold_ms: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct CompressorParams {
    pub enabled: bool,
    pub threshold: f32,
    pub ratio: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    pub knee: f32,
    pub makeup_gain: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct EqBand {
    pub frequency: f32,
    pub gain: f32,
    pub q: f32,
    pub band_type: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct EqParams {
    pub enabled: bool,
    pub bands: Vec<EqBand>,
    pub high_pass: f32,
    pub low_pass: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct LimiterParams {
    pub enabled: bool,
    pub threshold: f32,
    pub release_ms: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct DeEsserParams {
    pub enabled: bool,
    pub threshold: f32,
    pub frequency: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ReverbParams {
    pub enabled: bool,
    pub decay: f32,
    pub mix: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct EchoParams {
    pub enabled: bool,
    pub delay_ms: f32,
    pub feedback: f32,
    pub mix: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PitchParams {
    pub enabled: bool,
    pub semitones: f32,
    pub mix: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub category: String,
    pub channels: Vec<ChannelState>,
    pub mic_processing: MicProcessingState,
}

pub struct AudioEngine {
    pub channels: Arc<RwLock<Vec<ChannelState>>>,
    pub mic_processing: Arc<RwLock<MicProcessingState>>,
    pub presets: Arc<RwLock<Vec<Preset>>>,
    pub master_volume: Arc<RwLock<f32>>,
}

pub fn default_mic_processing() -> MicProcessingState {
    MicProcessingState {
        pre_gain: 0.0,
        monitor: false,
        noise_gate: NoiseGateParams {
            enabled: true, threshold: -40.0, attack_ms: 1.0, release_ms: 50.0, hold_ms: 20.0,
        },
        compressor: CompressorParams {
            enabled: true, threshold: -18.0, ratio: 3.0, attack_ms: 10.0, release_ms: 100.0, knee: 6.0, makeup_gain: 4.0,
        },
        eq: EqParams {
            enabled: true,
            bands: vec![
                EqBand { frequency: 80.0, gain: -2.0, q: 1.0, band_type: "low_shelf".into() },
                EqBand { frequency: 250.0, gain: -1.0, q: 1.4, band_type: "peak".into() },
                EqBand { frequency: 2000.0, gain: 2.0, q: 1.0, band_type: "peak".into() },
                EqBand { frequency: 5000.0, gain: 3.0, q: 0.8, band_type: "high_shelf".into() },
            ],
            high_pass: 80.0, low_pass: 16000.0,
        },
        limiter: LimiterParams {
            enabled: true, threshold: -1.0, release_ms: 50.0,
        },
        de_esser: DeEsserParams {
            enabled: false, threshold: -20.0, frequency: 6000.0,
        },
        reverb: ReverbParams {
            enabled: false, decay: 0.5, mix: 0.2,
        },
        echo: EchoParams {
            enabled: false, delay_ms: 250.0, feedback: 0.3, mix: 0.2,
        },
        pitch: PitchParams {
            enabled: false, semitones: 0.0, mix: 1.0,
        },
    }
}

impl AudioEngine {
    pub fn new() -> Self {
        let mic = Arc::new(RwLock::new(default_mic_processing()));
        Self::new_with_mic(mic)
    }

    pub fn new_with_mic(mic_params: Arc<RwLock<MicProcessingState>>) -> Self {
        let default_channels = vec![
            ChannelState {
                id: "mic".into(),
                name: "Microphone".into(),
                volume: 0.8,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
            ChannelState {
                id: "system".into(),
                name: "System".into(),
                volume: 1.0,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
            ChannelState {
                id: "game".into(),
                name: "Game".into(),
                volume: 0.9,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
            ChannelState {
                id: "chat".into(),
                name: "Chat".into(),
                volume: 1.0,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
            ChannelState {
                id: "music".into(),
                name: "Music".into(),
                volume: 0.7,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
            ChannelState {
                id: "browser".into(),
                name: "Browser".into(),
                volume: 0.8,
                muted: false,
                solo: false,
                peak_l: 0.0, peak_r: 0.0,
                rms_l: 0.0, rms_r: 0.0,
            },
        ];

        let presets = vec![
            Self::make_preset("gaming", "Gaming", "Gaming"),
            Self::make_preset("streaming", "Streaming", "Streaming"),
            Self::make_preset("discord", "Discord Chat", "Voice Chat"),
            Self::make_preset("music", "Music Listening", "Music"),
            Self::make_preset("podcast", "Podcasting", "Recording"),
            Self::make_preset("studio", "Studio Mic", "Recording"),
        ];

        Self {
            channels: Arc::new(RwLock::new(default_channels)),
            mic_processing: mic_params,
            presets: Arc::new(RwLock::new(presets)),
            master_volume: Arc::new(RwLock::new(1.0)),
        }
    }

    fn make_preset(id: &str, name: &str, category: &str) -> Preset {
        Preset {
            id: id.into(),
            name: name.into(),
            category: category.into(),
            channels: vec![],
            mic_processing: MicProcessingState {
                pre_gain: 0.0,
                monitor: false,
                noise_gate: NoiseGateParams {
                    enabled: true, threshold: -40.0,
                    attack_ms: 1.0, release_ms: 50.0, hold_ms: 20.0,
                },
                compressor: CompressorParams {
                    enabled: true, threshold: -18.0, ratio: 3.0,
                    attack_ms: 10.0, release_ms: 100.0, knee: 6.0, makeup_gain: 4.0,
                },
                eq: EqParams {
                    enabled: false, bands: vec![], high_pass: 80.0, low_pass: 16000.0,
                },
                limiter: LimiterParams {
                    enabled: true, threshold: -1.0, release_ms: 50.0,
                },
                de_esser: DeEsserParams {
                    enabled: false, threshold: -20.0, frequency: 6000.0,
                },
                reverb: ReverbParams {
                    enabled: false, decay: 0.5, mix: 0.2,
                },
                echo: EchoParams {
                    enabled: false, delay_ms: 250.0, feedback: 0.3, mix: 0.2,
                },
                pitch: PitchParams {
                    enabled: false, semitones: 0.0, mix: 1.0,
                },
            },
        }
    }
}
