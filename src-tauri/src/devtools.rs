//! `quadflow screenshot` on the app side: capture QuadFlow's own main window (never the
//! desktop) and crop it to one tile if asked. The request / answer protocol is
//! `quadflow_core::domains::app::screenshot`; the frontend resolves the tile's rect
//! (`src/lib/devtoolsScreenshot.ts`) and calls `devtools_screenshot_answer`.

use quadflow_core::CoreError;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Wry};
use xcap::image::{ImageFormat, RgbaImage};

/// A rect in CSS pixels relative to the main window's client area (`getBoundingClientRect`).
#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type)]
pub struct DevtoolsRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

fn err(e: impl std::fmt::Display) -> CoreError {
    CoreError::external(e.to_string())
}

/// PNG of the main window's client area, or of `rect` inside it. Returns (png, width, height).
pub fn capture_main(app: &AppHandle<Wry>, rect: Option<DevtoolsRect>) -> Result<(Vec<u8>, u32, u32), CoreError> {
    let win = app.get_webview_window("main").ok_or_else(|| CoreError::not_found("the main window is not open"))?;
    if win.is_minimized().unwrap_or(false) {
        return Err(CoreError::invalid_input("the QuadFlow window is minimized"));
    }
    let img = capture_client(&win)?;
    let (iw, ih) = (img.width() as i32, img.height() as i32);
    let (x, y, w, h) = match rect {
        None => (0, 0, iw, ih),
        Some(r) => {
            let s = win.scale_factor().map_err(err)?;
            ((r.x * s).round() as i32, (r.y * s).round() as i32, (r.width * s).round() as i32, (r.height * s).round() as i32)
        }
    };
    let (x0, y0) = (x.clamp(0, iw), y.clamp(0, ih));
    let (x1, y1) = ((x + w).clamp(0, iw), (y + h).clamp(0, ih));
    if x1 <= x0 || y1 <= y0 {
        return Err(CoreError::invalid_input("the area to capture is empty or outside the window"));
    }
    let cropped = xcap::image::imageops::crop_imm(&img, x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32).to_image();
    let mut png = std::io::Cursor::new(Vec::new());
    cropped.write_to(&mut png, ImageFormat::Png).map_err(err)?;
    Ok((png.into_inner(), cropped.width(), cropped.height()))
}

/// The main window's client area, from the window's own pixels: `PrintWindow` with
/// `PW_CLIENTONLY | PW_RENDERFULLCONTENT` (WebView2 content included), so windows on top of
/// QuadFlow are never in the picture. Must not run on the UI thread (PrintWindow sends it
/// WM_PRINT); commands call it from a blocking worker.
#[cfg(windows)]
fn capture_client(win: &tauri::WebviewWindow<Wry>) -> Result<RgbaImage, CoreError> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
    const PW_CLIENTONLY: u32 = 1;
    const PW_RENDERFULLCONTENT: u32 = 2;

    let hwnd = HWND(win.hwnd().map_err(err)?.0 as _);
    unsafe {
        let mut rc = RECT::default();
        GetClientRect(hwnd, &mut rc).map_err(err)?;
        let (w, h) = (rc.right - rc.left, rc.bottom - rc.top);
        if w <= 0 || h <= 0 {
            return Err(CoreError::invalid_input("the QuadFlow window has no visible area"));
        }
        let wdc = GetDC(hwnd);
        let mdc = CreateCompatibleDC(wdc);
        let bmp = CreateCompatibleBitmap(wdc, w, h);
        let old = SelectObject(mdc, bmp);
        let printed = PrintWindow(hwnd, mdc, PRINT_WINDOW_FLAGS(PW_CLIENTONLY | PW_RENDERFULLCONTENT)).as_bool();
        SelectObject(mdc, old);
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w * h * 4) as usize];
        let lines = if printed {
            GetDIBits(mdc, bmp, 0, h as u32, Some(buf.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS)
        } else {
            0
        };
        let _ = DeleteObject(bmp);
        let _ = DeleteDC(mdc);
        ReleaseDC(hwnd, wdc);
        if !printed {
            return Err(CoreError::external("PrintWindow failed for the QuadFlow window"));
        }
        if lines != h {
            return Err(CoreError::external("reading the captured pixels failed"));
        }
        for px in buf.as_chunks_mut::<4>().0 {
            px.swap(0, 2); // BGRA -> RGBA
            px[3] = 255;
        }
        RgbaImage::from_raw(w as u32, h as u32, buf).ok_or_else(|| CoreError::internal("capture buffer size mismatch"))
    }
}

#[cfg(not(windows))]
fn capture_client(_win: &tauri::WebviewWindow<Wry>) -> Result<RgbaImage, CoreError> {
    Err(CoreError::unsupported("quadflow screenshot is only supported on Windows so far"))
}
