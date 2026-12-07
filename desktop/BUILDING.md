# Building Voxloom

Use 64-bit Windows, .NET Framework 4.8, Git, Python 3.11, and [Inno Setup](https://jrsoftware.org/inno-setup/downloads) 7 or 6.3+. Build inputs are kept in the ignored local `runtime/` directory. Release files are written to `build/release/`.

1. Extract the x64 install-only [CPython 3.11.16 standalone distribution](https://github.com/astral-sh/python-build-standalone/releases/tag/20260901) into `runtime/python`. Its executable should be at `runtime/python/python.exe`.
2. Clone [Chatterbox](https://github.com/resemble-ai/chatterbox) into `runtime/chatterbox-source`. Check out `5de7a54aa4e5e2baadb0182dde554908b48b85c2`.
3. Put `ffmpeg.exe` and its `LICENSE` in `runtime/ffmpeg`. The release used the unmodified FFmpeg 9.0.1 Essentials build. See [third-party notices](../THIRD-PARTY-NOTICES.md).
4. Run the following from the project root.

```powershell
& .\runtime\python\python.exe -m venv runtime/chatterbox-env
$python = '.\runtime\chatterbox-env\Scripts\python.exe'
& $python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.6.0+cpu torchaudio==2.6.0+cpu
& $python -m pip install -r desktop/requirements.txt
& $python -m pip install --no-deps ./runtime/chatterbox-source
& .\desktop\build.ps1
& $python .\desktop\package.py
```

`build.ps1` compiles the optimized native app and copies its production UI assets. `package.py` creates `Voxloom-Setup.exe` and `Voxloom-Windows-x64.zip`. The ZIP contains only `Voxloom-Setup.exe`. Model weights and user audio are excluded from release builds.

Pass `--iscc` if `ISCC.exe` is outside the standard locations. The installer adds a Start menu shortcut and an Installed apps entry. Voxloom keeps user data in `%LOCALAPPDATA%\Voxloom` across upgrades and uninstalls.

Run `node desktop/verify-ui.cjs --studio-only` with Playwright and Edge against a running studio to check the desktop UI. For the upload and removal checks, start the engine with `VOXLOOM_DATA` pointing to a disposable data folder containing Nano, then pass that same folder as `VOXLOOM_UI_FIXTURE_DATA`. Set `VOXLOOM_STUDIO_URL` for a preview engine on a port other than 7871.
