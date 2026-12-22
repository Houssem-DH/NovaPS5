//! Facts about the PC: displays, graphics cards, disk space, and quiet child processes.

use serde_json::{json, Value};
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
        Foundation::{HWND, LPARAM},
        System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        UI::WindowsAndMessaging::{
            EnumWindows, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE,
        },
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

    pub fn memory() -> Option<u64> {
        // SAFETY: the struct is plain data and its size field is set as the API requires.
        unsafe {
            let mut status: MEMORYSTATUSEX = std::mem::zeroed();
            status.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
            (GlobalMemoryStatusEx(&mut status) != 0).then_some(status.ullTotalPhys)
        }
    }

    struct Search {
        process: u32,
        found: bool,
    }

    /// `EnumWindows` callback; `search` points at a `Search`. Returns 1 to go on.
    unsafe extern "system" fn close_if_owned(window: HWND, search: LPARAM) -> i32 {
        // SAFETY: `close_windows` passes a `Search` that outlives the enumeration, and nothing
        // else refers to it meanwhile. The window calls accept any handle.
        unsafe {
            let search = &mut *(search as *mut Search);
            let mut owner = 0;
            GetWindowThreadProcessId(window, &mut owner);
            if owner == search.process && IsWindowVisible(window) != 0 {
                search.found |= PostMessageW(window, WM_CLOSE, 0, 0) != 0;
            }
        }
        1
    }

    pub fn close_windows(process: u32) -> bool {
        let mut search = Search {
            process,
            found: false,
        };
        // SAFETY: the callback matches the expected signature and `search` outlives the call.
        unsafe { EnumWindows(Some(close_if_owned), &raw mut search as LPARAM) };
        search.found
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
    pub fn memory() -> Option<u64> {
        None
    }
    pub fn close_windows(_process: u32) -> bool {
        false
    }
}

/// Ask every visible window of a process to close, as its close button would. False when it has none.
pub fn close_windows(process: u32) -> bool {
    native::close_windows(process)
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

/// Processor name, and the PS5 instructions it lacks. Converted games run natively and AnyPS5
/// refuses to start one on a processor without all of them.
#[cfg(target_arch = "x86_64")]
fn processor() -> (String, Vec<&'static str>) {
    use std::arch::x86_64::__cpuid;
    let mut name = Vec::new();
    if __cpuid(0x8000_0000).eax >= 0x8000_0004 {
        for leaf in 0x8000_0002..=0x8000_0004u32 {
            let part = __cpuid(leaf);
            for register in [part.eax, part.ebx, part.ecx, part.edx] {
                name.extend(register.to_le_bytes());
            }
        }
    }
    let name = String::from_utf8_lossy(&name).replace('\0', "");
    let missing = [
        ("AVX2", is_x86_feature_detected!("avx2")),
        ("FMA", is_x86_feature_detected!("fma")),
        ("F16C", is_x86_feature_detected!("f16c")),
        ("BMI1", is_x86_feature_detected!("bmi1")),
        ("BMI2", is_x86_feature_detected!("bmi2")),
        ("LZCNT", is_x86_feature_detected!("lzcnt")),
        ("MOVBE", is_x86_feature_detected!("movbe")),
    ]
    .into_iter()
    .filter_map(|(feature, present)| (!present).then_some(feature))
    .collect();
    (name.trim().to_owned(), missing)
}

#[cfg(not(target_arch = "x86_64"))]
fn processor() -> (String, Vec<&'static str>) {
    (String::new(), vec!["x86-64"])
}

/// What decides whether converted games can run on this PC.
pub fn specs(games_dir: &Path) -> Value {
    let (cpu, missing) = processor();
    // The folder is only created by the first install; its drive is what matters.
    let free = games_dir.ancestors().find(|dir| dir.is_dir()).and_then(free_space);
    json!({
        "cpu": cpu, "cpuMissing": missing, "gpus": gpus(),
        "memoryBytes": native::memory(), "freeBytes": free,
    })
}
