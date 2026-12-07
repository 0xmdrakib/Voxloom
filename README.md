# Voxloom

Voxloom is a local Windows desktop app for English voice cloning and narration. Choose a voice model, add an optional reference recording, and export a WAV from your own PC.

[Website](https://voxloom.rakibhq.xyz/) · [Windows releases](https://github.com/0xmdrakib/Voxloom/releases/latest)

---

## Overview

Voxloom has three views: Studio for text and voice generation, Model Library for downloads, and Recordings for playback and WAV export. The Windows release contains the app and its local engine. Voice models are installed separately from Hugging Face when you choose Download model.

## Features

- English text-to-speech with a built-in voice or a short reference recording
- Model search, download progress, and removal of local model files
- Reusable local voice profiles created from reference audio
- Local CPU generation with one model loaded at a time
- Playback, deletion, and 24 kHz, 16-bit PCM WAV export
- A responsive interface with the same color palette and typography as the website

## Supported models

| Model | Best for | Model files |
| --- | --- | ---: |
| [Chatterbox Nano](https://huggingface.co/ResembleAI/chatterbox-nano) | Lower memory use and everyday narration | 1.94 GB |
| [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) | Recommended for dialogue and expressive narration | 2.99 GB |
| [Chatterbox](https://huggingface.co/ResembleAI/chatterbox) | An alternative for studio takes when generation time is flexible | 3.19 GB |

All three support English voice cloning. Generation quality and speed vary by model, reference recording, and hardware.

## Getting started

1. Download **Voxloom-Setup.exe** from [Windows releases](https://github.com/0xmdrakib/Voxloom/releases/latest). The ZIP contains the same installer. Run it, then open **Voxloom** from the Start menu.
2. Open **Model Library**, select **Download model**, then select **Use model**.
3. Enter a script. For voice cloning, choose **Add voice profile** and upload 6–15 seconds of clear speech you have permission to use. Your profile is available in the **Voice** menu the next time you open Voxloom.
4. Select **Generate audio**. Use **Recordings** to play, export, or delete the generated WAV.

Use **Remove** in Model Library to free model storage. Select a saved voice in Studio to delete its reference audio. You can uninstall Voxloom in **Settings → Apps → Installed apps**. Your voice profiles, recordings, and downloaded models are kept in `%LOCALAPPDATA%\Voxloom` for future installations.

Use 64-bit Windows 10 or 11 with Microsoft Edge WebView2. We recommend 16 GB RAM and 8 GB of free space for the app and one model. An internet connection is needed to download models. After installation, generation works offline.

## Tech stack

- C# and Windows Forms with Microsoft Edge WebView2
- HTML, CSS, and JavaScript for the studio and website
- Python, FastAPI, PyTorch CPU, Chatterbox, and FFmpeg for local audio generation

See [the build instructions](desktop/BUILDING.md) for development.

---

## License

Voxloom source is licensed under [MIT](LICENSE). Bundled components and voice models retain their own licenses. See [third-party notices](THIRD-PARTY-NOTICES.md).
