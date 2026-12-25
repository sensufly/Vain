use std::f32::consts::PI;

pub struct NoiseGate {
    threshold: f32,
    attack_coeff: f32,
    release_coeff: f32,
    hold_samples: usize,
    envelope: f32,
    hold_counter: usize,
    is_open: bool,
}

impl NoiseGate {
    pub fn new(sample_rate: f32, threshold_db: f32, attack_ms: f32, release_ms: f32, hold_ms: f32) -> Self {
        Self {
            threshold: db_to_linear(threshold_db),
            attack_coeff: 1.0 - (-1.0 / (attack_ms * sample_rate / 1000.0)).exp(),
            release_coeff: 1.0 - (-1.0 / (release_ms * sample_rate / 1000.0)).exp(),
            hold_samples: (hold_ms * sample_rate / 1000.0) as usize,
            envelope: 0.0,
            hold_counter: 0,
            is_open: false,
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let abs_sample = sample.abs();

        if abs_sample > self.threshold {
            self.hold_counter = self.hold_samples;
            self.is_open = true;
        } else if self.hold_counter > 0 {
            self.hold_counter -= 1;
        } else {
            self.is_open = false;
        }

        let target = if self.is_open { 1.0 } else { 0.0 };
        let coeff = if target > self.envelope { self.attack_coeff } else { self.release_coeff };
        self.envelope += coeff * (target - self.envelope);

        sample * self.envelope
    }
}

pub struct Compressor {
    threshold: f32,
    ratio: f32,
    attack_coeff: f32,
    release_coeff: f32,
    knee: f32,
    makeup_gain: f32,
    envelope: f32,
}

impl Compressor {
    pub fn new(sample_rate: f32, threshold_db: f32, ratio: f32, attack_ms: f32, release_ms: f32, knee_db: f32, makeup_db: f32) -> Self {
        Self {
            threshold: threshold_db,
            ratio,
            attack_coeff: 1.0 - (-1.0 / (attack_ms * sample_rate / 1000.0)).exp(),
            release_coeff: 1.0 - (-1.0 / (release_ms * sample_rate / 1000.0)).exp(),
            knee: knee_db,
            makeup_gain: db_to_linear(makeup_db),
            envelope: 0.0,
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let input_db = linear_to_db(sample.abs());
        let overshoot = input_db - self.threshold;

        let gain_db = if overshoot <= -self.knee / 2.0 {
            0.0
        } else if overshoot >= self.knee / 2.0 {
            overshoot * (1.0 / self.ratio - 1.0)
        } else {
            let x = overshoot + self.knee / 2.0;
            x * x * (1.0 / self.ratio - 1.0) / (2.0 * self.knee)
        };

        let target = gain_db.min(0.0);
        let coeff = if target < self.envelope { self.attack_coeff } else { self.release_coeff };
        self.envelope += coeff * (target - self.envelope);

        sample * db_to_linear(self.envelope) * self.makeup_gain
    }
}

pub struct BiquadFilter {
    b0: f32, b1: f32, b2: f32,
    a1: f32, a2: f32,
    x1: f32, x2: f32,
    y1: f32, y2: f32,
}

impl BiquadFilter {
    pub fn peak(sample_rate: f32, freq: f32, gain_db: f32, q: f32) -> Self {
        let a = db_to_linear(gain_db / 2.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / (2.0 * q);

        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * w0.cos();
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * w0.cos();
        let a2 = 1.0 - alpha / a;

        Self { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn high_pass(sample_rate: f32, freq: f32, q: f32) -> Self {
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / (2.0 * q);
        let cos_w0 = w0.cos();

        let b0 = (1.0 + cos_w0) / 2.0;
        let b1 = -(1.0 + cos_w0);
        let b2 = (1.0 + cos_w0) / 2.0;
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha;

        Self { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn low_pass(sample_rate: f32, freq: f32, q: f32) -> Self {
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / (2.0 * q);
        let cos_w0 = w0.cos();

        let b0 = (1.0 - cos_w0) / 2.0;
        let b1 = 1.0 - cos_w0;
        let b2 = (1.0 - cos_w0) / 2.0;
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha;

        Self { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn low_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        let a = db_to_linear(gain_db / 2.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / 2.0 * ((a + 1.0/a) * (1.0/0.7 - 1.0) + 2.0).sqrt();
        let cos_w0 = w0.cos();
        let sq = 2.0 * a.sqrt() * alpha;

        let b0 = a * ((a + 1.0) - (a - 1.0) * cos_w0 + sq);
        let b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w0);
        let b2 = a * ((a + 1.0) - (a - 1.0) * cos_w0 - sq);
        let a0 = (a + 1.0) + (a - 1.0) * cos_w0 + sq;
        let a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cos_w0);
        let a2 = (a + 1.0) + (a - 1.0) * cos_w0 - sq;

        Self { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn high_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        let a = db_to_linear(gain_db / 2.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / 2.0 * ((a + 1.0/a) * (1.0/0.7 - 1.0) + 2.0).sqrt();
        let cos_w0 = w0.cos();
        let sq = 2.0 * a.sqrt() * alpha;

        let b0 = a * ((a + 1.0) + (a - 1.0) * cos_w0 + sq);
        let b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0);
        let b2 = a * ((a + 1.0) + (a - 1.0) * cos_w0 - sq);
        let a0 = (a + 1.0) - (a - 1.0) * cos_w0 + sq;
        let a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cos_w0);
        let a2 = (a + 1.0) - (a - 1.0) * cos_w0 - sq;

        Self { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let out = self.b0 * sample + self.b1 * self.x1 + self.b2 * self.x2
                 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = sample;
        self.y2 = self.y1;
        self.y1 = out;
        out
    }
}

pub struct Limiter {
    threshold: f32,
    release_coeff: f32,
    envelope: f32,
}

impl Limiter {
    pub fn new(sample_rate: f32, threshold_db: f32, release_ms: f32) -> Self {
        Self {
            threshold: db_to_linear(threshold_db),
            release_coeff: 1.0 - (-1.0 / (release_ms * sample_rate / 1000.0)).exp(),
            envelope: 1.0,
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let abs_sample = sample.abs();
        let target = if abs_sample > self.threshold {
            self.threshold / abs_sample
        } else {
            1.0
        };

        if target < self.envelope {
            self.envelope = target;
        } else {
            self.envelope += self.release_coeff * (target - self.envelope);
        }

        sample * self.envelope
    }
}

pub struct DeEsser {
    threshold: f32,
    detector: BiquadFilter,
    envelope: f32,
    attack_coeff: f32,
    release_coeff: f32,
}

impl DeEsser {
    pub fn new(sample_rate: f32, threshold_db: f32, frequency: f32) -> Self {
        Self {
            threshold: db_to_linear(threshold_db),
            detector: BiquadFilter::peak(sample_rate, frequency, 12.0, 2.0),
            envelope: 0.0,
            attack_coeff: 1.0 - (-1.0 / (0.5 * sample_rate / 1000.0)).exp(),
            release_coeff: 1.0 - (-1.0 / (10.0 * sample_rate / 1000.0)).exp(),
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let detected = self.detector.process(sample).abs();
        let coeff = if detected > self.envelope { self.attack_coeff } else { self.release_coeff };
        self.envelope += coeff * (detected - self.envelope);

        if self.envelope > self.threshold {
            let reduction = self.threshold / self.envelope;
            sample * reduction.sqrt()
        } else {
            sample
        }
    }
}

// ─── Reverb (Schroeder) ───
pub struct Reverb {
    comb_buffers: [Vec<f32>; 4],
    comb_indices: [usize; 4],
    comb_feedback: f32,
    ap_buffers: [Vec<f32>; 2],
    ap_indices: [usize; 2],
    mix: f32,
}

impl Reverb {
    pub fn new(sample_rate: f32, decay: f32, mix: f32) -> Self {
        let comb_lengths: [usize; 4] = [
            (0.0297 * sample_rate) as usize,
            (0.0371 * sample_rate) as usize,
            (0.0411 * sample_rate) as usize,
            (0.0437 * sample_rate) as usize,
        ];
        let ap_lengths: [usize; 2] = [
            (0.005 * sample_rate) as usize,
            (0.0017 * sample_rate) as usize,
        ];
        Self {
            comb_buffers: [
                vec![0.0; comb_lengths[0].max(1)],
                vec![0.0; comb_lengths[1].max(1)],
                vec![0.0; comb_lengths[2].max(1)],
                vec![0.0; comb_lengths[3].max(1)],
            ],
            comb_indices: [0; 4],
            comb_feedback: decay.clamp(0.0, 0.99),
            ap_buffers: [
                vec![0.0; ap_lengths[0].max(1)],
                vec![0.0; ap_lengths[1].max(1)],
            ],
            ap_indices: [0; 2],
            mix: mix.clamp(0.0, 1.0),
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let mut comb_sum = 0.0;
        for i in 0..4 {
            let len = self.comb_buffers[i].len();
            let delayed = self.comb_buffers[i][self.comb_indices[i]];
            let new_val = sample + delayed * self.comb_feedback;
            self.comb_buffers[i][self.comb_indices[i]] = new_val;
            self.comb_indices[i] = (self.comb_indices[i] + 1) % len;
            comb_sum += delayed;
        }
        comb_sum *= 0.25;

        let mut ap_out = comb_sum;
        for i in 0..2 {
            let len = self.ap_buffers[i].len();
            let delayed = self.ap_buffers[i][self.ap_indices[i]];
            let new_val = ap_out + delayed * 0.5;
            self.ap_buffers[i][self.ap_indices[i]] = new_val;
            self.ap_indices[i] = (self.ap_indices[i] + 1) % len;
            ap_out = delayed - ap_out * 0.5;
        }

        sample * (1.0 - self.mix) + ap_out * self.mix
    }
}

// ─── Echo (Delay) ───
pub struct Echo {
    buffer: Vec<f32>,
    write_pos: usize,
    delay_samples: usize,
    feedback: f32,
    mix: f32,
}

impl Echo {
    pub fn new(sample_rate: f32, delay_ms: f32, feedback: f32, mix: f32) -> Self {
        let delay_samples = (delay_ms * sample_rate / 1000.0) as usize;
        let buf_size = (sample_rate * 2.0) as usize; // max 2 sec
        Self {
            buffer: vec![0.0; buf_size.max(1)],
            write_pos: 0,
            delay_samples: delay_samples.min(buf_size - 1),
            feedback: feedback.clamp(0.0, 0.95),
            mix: mix.clamp(0.0, 1.0),
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let buf_len = self.buffer.len();
        let read_pos = (self.write_pos + buf_len - self.delay_samples) % buf_len;
        let delayed = self.buffer[read_pos];
        self.buffer[self.write_pos] = sample + delayed * self.feedback;
        self.write_pos = (self.write_pos + 1) % buf_len;
        sample * (1.0 - self.mix) + delayed * self.mix
    }
}

// ─── Pitch Shifter (granular) ───
pub struct PitchShifter {
    buffer: Vec<f32>,
    write_pos: usize,
    read_pos: f64,
    pitch_ratio: f64,
    grain_size: usize,
    mix: f32,
}

impl PitchShifter {
    pub fn new(sample_rate: f32, semitones: f32, mix: f32) -> Self {
        let pitch_ratio = 2.0_f64.powf(semitones as f64 / 12.0);
        let grain_size = (0.040 * sample_rate) as usize; // 40ms grains
        let buf_size = grain_size * 4;
        Self {
            buffer: vec![0.0; buf_size.max(1)],
            write_pos: 0,
            read_pos: 0.0,
            pitch_ratio,
            grain_size,
            mix: mix.clamp(0.0, 1.0),
        }
    }

    pub fn process(&mut self, sample: f32) -> f32 {
        let buf_len = self.buffer.len();
        self.buffer[self.write_pos] = sample;
        self.write_pos = (self.write_pos + 1) % buf_len;

        let idx = self.read_pos as usize % buf_len;
        let frac = self.read_pos - self.read_pos.floor();
        let next_idx = (idx + 1) % buf_len;
        let interpolated = self.buffer[idx] * (1.0 - frac as f32) + self.buffer[next_idx] * frac as f32;

        self.read_pos += self.pitch_ratio;
        if self.read_pos >= buf_len as f64 {
            self.read_pos -= buf_len as f64;
        }

        // Crossfade at grain boundaries to reduce artifacts
        let grain_pos = (self.read_pos as usize) % self.grain_size;
        let fade_len = self.grain_size / 8;
        let gain = if grain_pos < fade_len {
            grain_pos as f32 / fade_len as f32
        } else if grain_pos > self.grain_size - fade_len {
            (self.grain_size - grain_pos) as f32 / fade_len as f32
        } else {
            1.0
        };

        let shifted = interpolated * gain;
        sample * (1.0 - self.mix) + shifted * self.mix
    }
}

#[inline]
pub fn db_to_linear(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
}

#[inline]
pub fn linear_to_db(linear: f32) -> f32 {
    if linear <= 0.000001 { -120.0 } else { 20.0 * linear.log10() }
}
