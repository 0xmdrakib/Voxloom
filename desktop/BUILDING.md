# Building Voxloom

Use 64-bit Windows, .NET Framework 4.8, Git, and Python 3.11. Build inputs are kept in the ignored local `runtime/` directory. Release files are written to `build/release/`.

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

`build.ps1` compiles the native app and copies its UI assets. `package.py` embeds the runtime and writes a ZIP whose only entry is the same `Voxloom.exe`. Model weights and reference or generated audio are excluded.
