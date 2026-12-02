# Third-party components

Voxloom's own source is under the MIT license. The Windows app uses third-party components under their respective licenses. The package includes their notices beside the components and in the Python distribution metadata.

| Component | Source and license information |
| --- | --- |
| CPython 3.11.16 | [Python Build Standalone release](https://github.com/astral-sh/python-build-standalone/releases/tag/20260901), [CPython source](https://github.com/python/cpython/tree/v3.11.16) |
| Chatterbox TTS | [Pinned Resemble AI source](https://github.com/resemble-ai/chatterbox/tree/5de7a54aa4e5e2baadb0182dde554908b48b85c2), MIT |
| PyTorch and TorchAudio | [PyTorch source](https://github.com/pytorch/pytorch/tree/v2.6.0), [TorchAudio source](https://github.com/pytorch/audio/tree/v2.6.0) |
| Microsoft Edge WebView2 SDK | [WebView2 distribution](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution), SDK license and notices in the package |
| FFmpeg command line tool | [Gyan build information and external libraries](https://www.gyan.dev/ffmpeg/builds/), [FFmpeg 9.0.1 source](https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz), GPL-3.0-or-later for this build. Voxloom invokes the unmodified tool as a separate process. Its license and build configuration ship with the runtime. |
| DM Sans and Instrument Serif | [DM Sans](https://github.com/google/fonts/tree/main/ofl/dmsans), [Instrument Serif](https://github.com/google/fonts/tree/main/ofl/instrumentserif), SIL Open Font License 1.1 |

Voice models are downloaded at the user's request. See their own [Nano](https://huggingface.co/ResembleAI/chatterbox-nano), [Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo), and [Chatterbox](https://huggingface.co/ResembleAI/chatterbox) model cards. Model weights and user audio are not part of the app release.
