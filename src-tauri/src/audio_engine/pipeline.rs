use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleRate, StreamConfig};
use crossbeam_channel::{bounded, Receiver, Sender};
use parking_lot::RwLock;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::dsp::*;
use super::MicProcessingState;

struct ProcessorChain {
    gate: NoiseGate,
    compressor: Compressor,
    limiter: Limiter,
    de_esser: DeEsser,
    eq_filters: Vec<BiquadFilter>,
    reverb: Reverb,
    echo: Echo,
    pitch: PitchShifter,
    gate_enabled: bool,
    comp_enabled: bool,
    limiter_enabled: bool,
    de_esser_enabled: bool,
    eq_enabled: bool,
    reverb_enabled: bool,
    echo_enabled: bool,
    pitch_enabled: bool,
    pre_gain: f32,
    monitor: bool,
}

impl ProcessorChain {
    fn from_params(sr: f32, p: &MicProcessingState) -> Self {
        let mut eq_filters = Vec::new();
        if p.eq.high_pass > 20.0 {
            eq_filters.push(BiquadFilter::high_pass(sr, p.eq.high_pass, 0.707));
        }
        for band in &p.eq.bands {
            match band.band_type.as_str() {
                "low_shelf" => eq_filters.push(BiquadFilter::low_shelf(sr, band.frequency, band.gain)),
                "high_shelf" => eq_filters.push(BiquadFilter::high_shelf(sr, band.frequency, band.gain)),
                _ => eq_filters.push(BiquadFilter::peak(sr, band.frequency, band.gain, band.q)),
            }
        }
        if p.eq.low_pass < 20000.0 {
            eq_filters.push(BiquadFilter::low_pass(sr, p.eq.low_pass, 0.707));
        }

        Self {
            gate: NoiseGate::new(sr, p.noise_gate.threshold, p.noise_gate.attack_ms, p.noise_gate.release_ms, p.noise_gate.hold_ms),
            compressor: Compressor::new(sr, p.compressor.threshold, p.compressor.ratio, p.compressor.attack_ms, p.compressor.release_ms, p.compressor.knee, p.compressor.makeup_gain),
            limiter: Limiter::new(sr, p.limiter.threshold, p.limiter.release_ms),
            de_esser: DeEsser::new(sr, p.de_esser.threshold, p.de_esser.frequency),
            reverb: Reverb::new(sr, p.reverb.decay, p.reverb.mix),
            echo: Echo::new(sr, p.echo.delay_ms, p.echo.feedback, p.echo.mix),
            pitch: PitchShifter::new(sr, p.pitch.semitones, p.pitch.mix),
            eq_filters,
            gate_enabled: p.noise_gate.enabled,
            comp_enabled: p.compressor.enabled,
            limiter_enabled: p.limiter.enabled,
            de_esser_enabled: p.de_esser.enabled,
            eq_enabled: p.eq.enabled,
            reverb_enabled: p.reverb.enabled,
            echo_enabled: p.echo.enabled,
            pitch_enabled: p.pitch.enabled,
            pre_gain: db_to_linear(p.pre_gain),
            monitor: p.monitor,
        }
    }

    fn process(&mut self, sample: f32) -> f32 {
        let mut s = sample * self.pre_gain;
        if self.gate_enabled { s = self.gate.process(s); }
        if self.pitch_enabled { s = self.pitch.process(s); }
        if self.eq_enabled {
            for f in self.eq_filters.iter_mut() { s = f.process(s); }
        }
        if self.comp_enabled { s = self.compressor.process(s); }
        if self.de_esser_enabled { s = self.de_esser.process(s); }
        if self.reverb_enabled { s = self.reverb.process(s); }
        if self.echo_enabled { s = self.echo.process(s); }
        if self.limiter_enabled { s = self.limiter.process(s); }
        s
    }
}

pub struct MicPipeline {
    running: Arc<AtomicBool>,
    input_stream: Option<cpal::Stream>,
    output_stream: Option<cpal::Stream>,
    pub mic_params: Arc<RwLock<MicProcessingState>>,
    pub input_level: Arc<RwLock<f32>>,
    pub output_level: Arc<RwLock<f32>>,
    pub gain_reduction: Arc<RwLock<f32>>,
}

unsafe impl Send for MicPipeline {}
unsafe impl Sync for MicPipeline {}

impl MicPipeline {
    pub fn new(mic_params: Arc<RwLock<MicProcessingState>>) -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            input_stream: None,
            output_stream: None,
            mic_params,
            input_level: Arc::new(RwLock::new(0.0)),
            output_level: Arc::new(RwLock::new(0.0)),
            gain_reduction: Arc::new(RwLock::new(0.0)),
        }
    }

    pub fn start(&mut self, input_device_name: Option<&str>, output_device_name: Option<&str>) -> Result<(), String> {
        self.stop();

        let host = cpal::default_host();

        let input_device = if let Some(name) = input_device_name {
            host.input_devices()
                .map_err(|e| e.to_string())?
                .find(|d| d.name().map(|n| n == name).unwrap_or(false))
                .ok_or_else(|| format!("Input device '{}' not found", name))?
        } else {
            host.default_input_device().ok_or("No default input device")?
        };

        let output_device = if let Some(name) = output_device_name {
            host.output_devices()
                .map_err(|e| e.to_string())?
                .find(|d| d.name().map(|n| n == name).unwrap_or(false))
                .ok_or_else(|| format!("Output device '{}' not found", name))?
        } else {
            host.default_output_device().ok_or("No default output device")?
        };

        let input_default = input_device.default_input_config().map_err(|e| e.to_string())?;
        let output_default = output_device.default_output_config().map_err(|e| e.to_string())?;

        let input_sr = input_default.sample_rate().0;
        let output_sr = output_default.sample_rate().0;
        let input_channels = input_default.channels();
        let output_channels = output_default.channels();

        let input_config = StreamConfig {
            channels: input_channels,
            sample_rate: SampleRate(input_sr),
            buffer_size: cpal::BufferSize::Default,
        };

        let output_config = StreamConfig {
            channels: output_channels,
            sample_rate: SampleRate(output_sr),
            buffer_size: cpal::BufferSize::Default,
        };

        let sample_rate = input_sr;

        let (tx, rx): (Sender<f32>, Receiver<f32>) = bounded(4096);

        let params = self.mic_params.clone();
        let input_level = self.input_level.clone();
        let output_level = self.output_level.clone();
        let running = self.running.clone();

        running.store(true, Ordering::SeqCst);

        let sr = sample_rate as f32;

        let in_ch = input_channels as usize;
        let input_stream = input_device.build_input_stream(
            &input_config,
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                let mut peak = 0.0f32;
                for frame in data.chunks(in_ch) {
                    let sample = frame[0];
                    peak = peak.max(sample.abs());
                    let _ = tx.try_send(sample);
                }
                *input_level.write() = peak;
            },
            |err| eprintln!("Input stream error: {}", err),
            None,
        ).map_err(|e| e.to_string())?;

        let mut chain = ProcessorChain::from_params(sr, &params.read());
        let mut rebuild_counter = 0u32;
        let out_ch = output_channels as usize;

        let output_stream = output_device.build_output_stream(
            &output_config,
            move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                rebuild_counter += 1;
                if rebuild_counter % 187 == 0 {
                    chain = ProcessorChain::from_params(sr, &params.read());
                }

                let mut peak = 0.0f32;
                for frame in data.chunks_mut(out_ch) {
                    let s = rx.try_recv().unwrap_or(0.0);
                    let out = chain.process(s);
                    let val = if chain.monitor { out } else { 0.0 };
                    for ch in frame.iter_mut() {
                        *ch = val;
                    }
                    peak = peak.max(out.abs());
                }
                *output_level.write() = peak;
            },
            |err| eprintln!("Output stream error: {}", err),
            None,
        ).map_err(|e| e.to_string())?;

        input_stream.play().map_err(|e| e.to_string())?;
        output_stream.play().map_err(|e| e.to_string())?;

        self.input_stream = Some(input_stream);
        self.output_stream = Some(output_stream);

        Ok(())
    }

    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        self.input_stream = None;
        self.output_stream = None;
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }
}

impl Drop for MicPipeline {
    fn drop(&mut self) {
        self.stop();
    }
}
