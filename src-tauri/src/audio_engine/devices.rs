use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub device_type: String,
    pub is_default: bool,
    pub sample_rates: Vec<u32>,
    pub channels: u16,
}

pub fn list_devices() -> Vec<AudioDevice> {
    let host = cpal::default_host();
    let mut devices = Vec::new();

    let default_in = host.default_input_device()
        .and_then(|d| d.name().ok());
    let default_out = host.default_output_device()
        .and_then(|d| d.name().ok());

    if let Ok(input_devices) = host.input_devices() {
        for device in input_devices {
            let name = device.name().unwrap_or_default();
            let is_default = default_in.as_deref() == Some(&name);
            let (sample_rates, channels) = get_device_config(&device, true);
            devices.push(AudioDevice {
                id: format!("in_{}", name.replace(' ', "_").to_lowercase()),
                name: name.clone(),
                device_type: "input".into(),
                is_default,
                sample_rates,
                channels,
            });
        }
    }

    if let Ok(output_devices) = host.output_devices() {
        for device in output_devices {
            let name = device.name().unwrap_or_default();
            let is_default = default_out.as_deref() == Some(&name);
            let (sample_rates, channels) = get_device_config(&device, false);
            devices.push(AudioDevice {
                id: format!("out_{}", name.replace(' ', "_").to_lowercase()),
                name: name.clone(),
                device_type: "output".into(),
                is_default,
                sample_rates,
                channels,
            });
        }
    }

    devices
}

fn get_device_config(device: &cpal::Device, is_input: bool) -> (Vec<u32>, u16) {
    let mut rates = Vec::new();
    let mut ch = 2u16;

    let process = |configs: Box<dyn Iterator<Item = cpal::SupportedStreamConfigRange>>| {
        let mut rates = Vec::new();
        let mut ch = 2u16;
        for config in configs {
            ch = config.channels();
            for &rate in &[44100u32, 48000, 96000, 192000] {
                let sr = cpal::SampleRate(rate);
                if sr >= config.min_sample_rate() && sr <= config.max_sample_rate() && !rates.contains(&rate) {
                    rates.push(rate);
                }
            }
        }
        (rates, ch)
    };

    if is_input {
        if let Ok(configs) = device.supported_input_configs() {
            let (r, c) = process(Box::new(configs));
            rates = r;
            ch = c;
        }
    } else {
        if let Ok(configs) = device.supported_output_configs() {
            let (r, c) = process(Box::new(configs));
            rates = r;
            ch = c;
        }
    }

    if rates.is_empty() { rates.push(48000); }
    (rates, ch)
}
