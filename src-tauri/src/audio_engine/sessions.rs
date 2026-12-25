use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct AudioSession {
    pub pid: u32,
    pub name: String,
    pub display_name: String,
    pub volume: f32,
    pub muted: bool,
    pub peak: f32,
    pub channel: String,
    pub icon_path: String,
}

#[cfg(windows)]
pub fn get_audio_sessions() -> Vec<AudioSession> {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::*;

    let mut sessions = Vec::new();

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

        let enumerator: IMMDeviceEnumerator = match CoCreateInstance(
            &MMDeviceEnumerator,
            None,
            CLSCTX_ALL,
        ) {
            Ok(e) => e,
            Err(_) => return sessions,
        };

        let device = match enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
            Ok(d) => d,
            Err(_) => return sessions,
        };

        let mgr: IAudioSessionManager2 = match device.Activate(CLSCTX_ALL, None) {
            Ok(m) => m,
            Err(_) => return sessions,
        };

        let session_enum = match mgr.GetSessionEnumerator() {
            Ok(e) => e,
            Err(_) => return sessions,
        };

        let count = session_enum.GetCount().unwrap_or(0);

        for i in 0..count {
            let session = match session_enum.GetSession(i) {
                Ok(s) => s,
                Err(_) => continue,
            };

            let session2: IAudioSessionControl2 = match session.cast() {
                Ok(s) => s,
                Err(_) => continue,
            };

            let pid = session2.GetProcessId().unwrap_or(0);
            if pid == 0 { continue; }

            let display = match session.GetDisplayName() {
                Ok(s) => s.to_string().unwrap_or_default(),
                Err(_) => String::new(),
            };

            let volume_ctl: ISimpleAudioVolume = match session.cast() {
                Ok(v) => v,
                Err(_) => continue,
            };

            let vol = volume_ctl.GetMasterVolume().unwrap_or(1.0);
            let muted_raw = volume_ctl.GetMute().unwrap_or_default();
            let muted: bool = muted_raw.into();

            let peak = 0.0f32;

            let proc_name = get_process_name(pid).unwrap_or_else(|| format!("PID {}", pid));

            sessions.push(AudioSession {
                pid,
                name: proc_name.clone(),
                display_name: if display.is_empty() { proc_name } else { display },
                volume: vol,
                muted,
                peak,
                channel: "system".into(),
                icon_path: String::new(),
            });
        }
    }

    sessions
}

#[cfg(not(windows))]
pub fn get_audio_sessions() -> Vec<AudioSession> {
    Vec::new()
}

#[cfg(windows)]
fn get_process_name(pid: u32) -> Option<String> {
    use windows::Win32::System::Threading::*;
    use windows::Win32::Foundation::*;

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 260];
        let mut size = buf.len() as u32;
        let pwstr = windows::core::PWSTR(buf.as_mut_ptr());
        QueryFullProcessImageNameW(handle, PROCESS_NAME_FORMAT(0), pwstr, &mut size).ok()?;
        let _ = CloseHandle(handle);
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        path.rsplit('\\').next().map(|s| s.replace(".exe", ""))
    }
}

#[cfg(windows)]
pub fn set_session_volume(pid: u32, volume: f32) -> Result<(), String> {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::*;

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

        let enumerator: IMMDeviceEnumerator = CoCreateInstance(
            &MMDeviceEnumerator, None, CLSCTX_ALL,
        ).map_err(|e| e.to_string())?;

        let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| e.to_string())?;

        let mgr: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;

        let session_enum = mgr.GetSessionEnumerator().map_err(|e| e.to_string())?;
        let count = session_enum.GetCount().unwrap_or(0);

        for i in 0..count {
            let session = match session_enum.GetSession(i) {
                Ok(s) => s,
                Err(_) => continue,
            };
            let session2: IAudioSessionControl2 = match session.cast() {
                Ok(s) => s,
                Err(_) => continue,
            };
            if session2.GetProcessId().unwrap_or(0) == pid {
                let vol: ISimpleAudioVolume = session.cast().map_err(|e| e.to_string())?;
                vol.SetMasterVolume(volume.clamp(0.0, 1.0), std::ptr::null())
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }
        }

        Err("Session not found".into())
    }
}

#[cfg(not(windows))]
pub fn set_session_volume(_pid: u32, _volume: f32) -> Result<(), String> {
    Err("Not supported on this platform".into())
}
