//! Facts about the PC: displays, graphics cards, disk space, and quiet child processes.

use serde_json::Value;
use std::{ffi::OsStr, path::Path, process::Command};

/// A child process that does not flash a console window over the app.
pub fn command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[cfg(windows)]
mod native {
    use serde_json::{json, Value};
    use std::{ffi::OsStr, mem::size_of, os::windows::ffi::OsStrExt, path::Path, ptr::null};
    use windows_sys::Win32::{
        Graphics::Gdi::{
            EnumDisplayDevicesW, EnumDisplaySettingsW, DEVMODEW, DISPLAY_DEVICEW,
            DISPLAY_DEVICE_ATTACHED_TO_DESKTOP, DISPLAY_DEVICE_PRIMARY_DEVICE,
            ENUM_CURRENT_SETTINGS,
        },
        Storage::FileSystem::GetDiskFreeSpaceExW,
    };

    fn wide(text: &OsStr) -> Vec<u16> {
        text.encode_wide().chain([0]).collect()
    }

    fn text(wide: &[u16]) -> String {
        let end = wide.iter().position(|c| *c == 0).unwrap_or(wide.len());
        String::from_utf16_lossy(&wide[..end])
    }

    fn device(parent: *const u16, index: u32) -> Option<DISPLAY_DEVICEW> {
        // SAFETY: the struct is plain data, its size field is set as the API requires, and
        // `parent` is null or a NUL-terminated string that outlives the call.
        unsafe {
            let mut device: DISPLAY_DEVICEW = std::mem::zeroed();
            device.cb = size_of::<DISPLAY_DEVICEW>() as u32;
            (EnumDisplayDevicesW(parent, index, &mut device, 0) != 0).then_some(device)
        }
    }

    pub fn displays() -> Vec<Value> {
        let mut displays = Vec::new();
        for adapter in (0..).map_while(|index| device(null(), index)) {
            if adapter.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP == 0 {
                continue;
            }
            // SAFETY: as above; `DeviceName` is NUL-terminated by the API.
            let mode = unsafe {
                let mut mode: DEVMODEW = std::mem::zeroed();
                mode.dmSize = size_of::<DEVMODEW>() as u16;
                let name = adapter.DeviceName.as_ptr();
                (EnumDisplaySettingsW(name, ENUM_CURRENT_SETTINGS, &mut mode) != 0).then_some(mode)
            };
            let Some(mode) = mode else { continue };
            let label = device(adapter.DeviceName.as_ptr(), 0)
                .map(|monitor| text(&monitor.DeviceString))
                .filter(|label| !label.is_empty())
                .unwrap_or_else(|| text(&adapter.DeviceName));
            displays.push(json!({
                "id": displays.len() + 1, "label": label, "width": mode.dmPelsWidth,
                "height": mode.dmPelsHeight, "refreshRate": mode.dmDisplayFrequency,
                "primary": adapter.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE != 0,
            }));
        }
        displays
    }

    pub fn gpus() -> Vec<String> {
        let mut names: Vec<String> = Vec::new();
        for adapter in (0..).map_while(|index| device(null(), index)) {
            let name = text(&adapter.DeviceString);
            // Virtual and remote-desktop adapters have no PCI id and cannot run Vulkan games.
            if text(&adapter.DeviceID).starts_with("PCI\\") && !names.contains(&name) {
                names.push(name);
            }
        }
        names
    }

    pub fn free_space(dir: &Path) -> Option<u64> {
        let dir = wide(dir.as_os_str());
        let mut free = 0u64;
        // SAFETY: `dir` is NUL-terminated and `free` outlives the call; null outputs are allowed.
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                dir.as_ptr(),
                &mut free,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        (ok != 0).then_some(free)
    }
}

#[cfg(not(windows))]
mod native {
    use serde_json::Value;
    use std::path::Path;

    pub fn displays() -> Vec<Value> {
        Vec::new()
    }
    pub fn gpus() -> Vec<String> {
        Vec::new()
    }
    pub fn free_space(_dir: &Path) -> Option<u64> {
        None
    }
}

pub fn displays() -> Vec<Value> {
    native::displays()
}

pub fn gpus() -> Vec<String> {
    native::gpus()
}

pub fn free_space(dir: &Path) -> Option<u64> {
    native::free_space(dir)
}
