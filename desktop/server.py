"""Local Voxloom engine. Only the desktop window can call its API."""
import gc
import hashlib
import hmac
import json
import os
import re
import shutil
import threading
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

APP = Path(__file__).resolve().parent
ROOT = APP.parent
RUNTIME = ROOT / 'runtime'
LOCAL_DATA = RUNTIME / 'voxloom-data'
DATA = Path(os.environ.get('VOXLOOM_DATA', LOCAL_DATA))
MODELS = DATA / 'models'
RECORDINGS = (ROOT if DATA == LOCAL_DATA else DATA) / 'recordings'
CACHE = DATA / 'cache'
TOKEN = os.environ.get('VOXLOOM_TOKEN', 'preview')
PORT = int(os.environ.get('VOXLOOM_PORT', '7871'))
PARENT_PID = os.environ.get('VOXLOOM_PARENT_PID')
PREVIEW = TOKEN == 'preview'
MAX_UPLOAD = 20 * 1024 * 1024
for path in (MODELS, RECORDINGS, CACHE):
    path.mkdir(parents=True, exist_ok=True)
os.environ.update(HF_HOME=str(CACHE / 'huggingface'), HF_HUB_DISABLE_TELEMETRY='1',
                  HF_HUB_DISABLE_XET='1', HF_HUB_DOWNLOAD_TIMEOUT='90',
                  NUMBA_CACHE_DIR=str(CACHE / 'numba'), OMP_NUM_THREADS='8', MKL_NUM_THREADS='8')
os.environ['PATH'] = str(RUNTIME / 'ffmpeg') + os.pathsep + os.environ.get('PATH', '')

CATALOG = json.loads((APP / 'models.json').read_text(encoding='utf-8'))
JOBS = {}
DOWNLOADS = threading.Lock()
ENGINE = threading.Lock()
ACTIVE_MODEL = None
ACTIVE_ID = None
DEFAULT_VOICE = None


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware('http')
async def authorize(request: Request, call_next):
    if request.headers.get('host') != f'127.0.0.1:{PORT}':
        return JSONResponse({'detail': 'Open Voxloom from its local address.'}, 403)
    if request.url.path.startswith('/api/') and not hmac.compare_digest(
        request.headers.get('x-voxloom-token', '').encode(), TOKEN.encode()
    ):
        return JSONResponse({'detail': 'This request did not come from Voxloom.'}, 403)
    if request.url.path == '/api/generate':
        try:
            size = int(request.headers.get('content-length', '0'))
        except ValueError:
            return JSONResponse({'detail': 'Invalid upload size.'}, 400)
        if size > MAX_UPLOAD + 128 * 1024:
            return JSONResponse({'detail': 'Choose an audio file under 20 MB.'}, 413)
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['X-Frame-Options'] = 'DENY'
    return response


def model_dir(model_id):
    if model_id == 'nano' and not (MODELS / model_id).exists() and (RUNTIME / 'model').is_dir():
        return RUNTIME / 'model'
    return MODELS / model_id


def installed(model_id):
    directory = model_dir(model_id)
    return all((directory / name).is_file() and (directory / name).stat().st_size == info['size']
               for name, info in CATALOG[model_id]['files'].items())


@app.get('/health')
def health():
    return {'app': 'Voxloom', 'version': '0.2.0', 'preview': PREVIEW}


@app.get('/api/models')
def catalog():
    with DOWNLOADS:
        active_jobs = {mid: state.copy() for mid, state in JOBS.items()}
    entries = []
    for model_id, profile in CATALOG.items():
        job = active_jobs.get(model_id, {})
        folder = MODELS / model_id
        total = sum(info['size'] for info in profile['files'].values())
        complete = installed(model_id) and job.get('state') not in ('downloading', 'error')
        received = total if complete else sum((folder / name).stat().st_size for name in profile['files'] if (folder / name).is_file())
        if job.get('state') == 'downloading':
            for file in (folder / '.cache' / 'huggingface' / 'download').glob('*.incomplete'):
                try:
                    received += file.stat().st_size
                except FileNotFoundError:
                    continue
        entries.append({**{k: v for k, v in profile.items() if k != 'files'}, 'id': model_id,
                        'installed': complete, 'total': total, 'received': min(received, total),
                        'state': job.get('state', 'ready' if complete else 'available'),
                        'error': job.get('error')})
    return entries


def download_model(model_id):
    model = CATALOG[model_id]
    folder = MODELS / model_id
    try:
        from huggingface_hub import snapshot_download
        folder.mkdir(parents=True, exist_ok=True)
        for name, info in model['files'].items():
            destination = folder / name
            if destination.exists():
                continue
            for alternative in CATALOG:
                source = model_dir(alternative) / name
                match = CATALOG[alternative]['files'].get(name)
                if alternative != model_id and match == info and info.get('sha256') and source.is_file():
                    with source.open('rb') as stream:
                        valid = hashlib.file_digest(stream, 'sha256').hexdigest() == info['sha256']
                    if valid:
                        try:
                            os.link(source, destination)
                        except OSError:
                            pass
                    break
        needed = [name for name in model['files'] if not (folder / name).is_file()]
        if needed:
            snapshot_download(model['repo'], revision=model['revision'], local_dir=folder,
                              allow_patterns=needed, max_workers=2, token=False)
        for name, info in model['files'].items():
            file = folder / name
            with file.open('rb') as stream:
                actual = hashlib.file_digest(stream, 'sha256').hexdigest()
            if file.stat().st_size != info['size'] or (info.get('sha256') and actual != info['sha256']):
                file.unlink(missing_ok=True)
                raise ValueError(f'Integrity check failed for {name}. Retry the download.')
        with DOWNLOADS:
            JOBS[model_id] = {'state': 'ready'}
    except Exception as error:
        print(f'Model download failed for {model_id}: {error}', flush=True)
        with DOWNLOADS:
            JOBS[model_id] = {'state': 'error', 'error': 'Download did not finish. Check your connection and free disk space, then retry.'}


@app.post('/api/models/{model_id}/download', status_code=202)
def start_download(model_id: str):
    if model_id not in CATALOG:
        raise HTTPException(404, 'This model is not supported by Voxloom.')
    with DOWNLOADS:
        if JOBS.get(model_id, {}).get('state') == 'downloading':
            return {'state': 'downloading'}
        if installed(model_id) and JOBS.get(model_id, {}).get('state') != 'error':
            return {'state': 'ready'}
        if any(job['state'] == 'downloading' for job in JOBS.values()):
            raise HTTPException(409, 'Wait for the current model download to finish.')
        if shutil.disk_usage(DATA).free < sum(file['size'] for file in CATALOG[model_id]['files'].values()) + 128 * 1024**2:
            raise HTTPException(507, 'Free up disk space before downloading this model.')
        JOBS[model_id] = {'state': 'downloading'}
        threading.Thread(target=download_model, args=(model_id,), daemon=True).start()
        return {'state': 'downloading'}


def get_model(model_id):
    global ACTIVE_MODEL, ACTIVE_ID, DEFAULT_VOICE
    import torch
    if ACTIVE_ID != model_id:
        ACTIVE_MODEL = None
        ACTIVE_ID = None
        DEFAULT_VOICE = None
        gc.collect()
        torch.set_num_threads(min(8, os.cpu_count() or 1))
        if model_id == 'standard':
            from chatterbox import ChatterboxTTS
            ACTIVE_MODEL = ChatterboxTTS.from_local(model_dir(model_id), 'cpu')
        else:
            from chatterbox.tts_turbo import ChatterboxTurboTTS
            ACTIVE_MODEL = ChatterboxTurboTTS.from_local(model_dir(model_id), 'cpu', nano=model_id == 'nano')
        ACTIVE_ID = model_id
        DEFAULT_VOICE = ACTIVE_MODEL.conds
    return ACTIVE_MODEL


def chunks(text, limit=185):
    current = ''
    for sentence in re.split(r'(?<=[.!?])\s+|\n+', text):
        if current and len(current) + len(sentence) + 1 > limit:
            yield current
            current = ''
        for word in sentence.split():
            if len(word) > limit:
                raise HTTPException(422, 'Split long unbroken text or URLs before generating.')
            if current and len(current) + len(word) + 1 > limit:
                yield current
                current = ''
            current = f'{current} {word}'.strip()
    if current:
        yield current


@app.post('/api/generate')
def generate(text: str = Form(...), model: str = Form(...), reference: UploadFile | None = File(None)):
    text = text.strip()
    if not 0 < len(text) <= 3000:
        raise HTTPException(422, 'Enter between 1 and 3,000 characters.')
    parts = list(chunks(text))
    if model not in CATALOG or not installed(model) or JOBS.get(model, {}).get('state') in ('downloading', 'error'):
        raise HTTPException(409, 'Download and select a compatible model first.')
    if not ENGINE.acquire(blocking=False):
        raise HTTPException(409, 'A recording is already being generated.')
    ref = None
    partial = None
    try:
        import numpy as np
        import soundfile as sf
        import torch
        runtime = get_model(model)
        with torch.inference_mode():
            runtime.conds = DEFAULT_VOICE
            if reference:
                ext = Path(reference.filename or '').suffix.lower()
                if ext not in ('.wav', '.mp3', '.ogg', '.flac', '.m4a', '.webm'):
                    raise HTTPException(422, 'Choose a WAV, MP3, OGG, FLAC, M4A, or WebM file.')
                data = reference.file.read(MAX_UPLOAD + 1)
                if len(data) > MAX_UPLOAD:
                    raise HTTPException(413, 'Choose an audio file under 20 MB.')
                ref = CACHE / f'{uuid4().hex}{ext}'
                ref.write_bytes(data)
                import subprocess
                decoded = ref.with_suffix('.decoded.wav')
                try:
                    subprocess.run([str(RUNTIME / 'ffmpeg' / 'ffmpeg.exe'), '-hide_banner', '-loglevel', 'error',
                                    '-nostdin', '-i', str(ref), '-vn', '-t', '61', '-ar', '24000', '-ac', '1', str(decoded)],
                                   check=True, capture_output=True, timeout=25, creationflags=subprocess.CREATE_NO_WINDOW)
                    wave, rate = sf.read(decoded)
                    if not 5 < len(wave) / rate <= 60 or np.max(np.abs(wave)) < .001:
                        raise HTTPException(422, 'Use 6–15 seconds of clear speech, up to 60 seconds.')
                    runtime.prepare_conditionals(str(decoded))
                except (subprocess.SubprocessError, OSError):
                    raise HTTPException(422, 'This audio file could not be decoded. Try a different file.') from None
                finally:
                    decoded.unlink(missing_ok=True)
            audio = []
            for part in parts:
                wave = runtime.generate(part).squeeze(0).numpy()
                if not np.isfinite(wave).all() or not wave.size:
                    raise ValueError('Invalid audio output')
                if audio:
                    audio.append(np.zeros(runtime.sr // 5, dtype=np.float32))
                audio.append(wave)
        result = np.concatenate(audio)
        name = f'voice-{datetime.now():%Y%m%d-%H%M%S}-{uuid4().hex[:6]}.wav'
        partial = RECORDINGS / f'{name}.partial'
        sf.write(partial, result, runtime.sr, format='WAV', subtype='PCM_16')
        partial.replace(RECORDINGS / name)
        return {'name': name, 'seconds': round(len(result) / runtime.sr, 1)}
    except HTTPException:
        raise
    except Exception as error:
        print(f'Voice generation failed: {error}', flush=True)
        raise HTTPException(500, 'The voice engine could not finish. Try a shorter script or restart Voxloom.') from None
    finally:
        if ref:
            ref.unlink(missing_ok=True)
        if partial:
            partial.unlink(missing_ok=True)
        ENGINE.release()


@app.get('/api/recordings')
def recordings():
    paths = sorted(RECORDINGS.glob('voice-*.wav'), key=lambda path: path.stat().st_mtime, reverse=True)
    return [{'name': path.name, 'size': path.stat().st_size, 'timestamp': path.stat().st_mtime} for path in paths]


@app.get('/api/recordings/{name}')
def recording(name: str):
    if not re.fullmatch(r'voice-\d{8}-\d{6}-[a-f0-9]{6}\.wav', name):
        raise HTTPException(404, 'Recording not found.')
    path = RECORDINGS / name
    if not path.is_file():
        raise HTTPException(404, 'Recording not found.')
    return FileResponse(path, media_type='audio/wav', filename=name)


app.mount('/', StaticFiles(directory=APP / 'dist', html=True), name='desktop')


def watch_desktop_process(pid):
    """Release the model and listener even if the Windows host exits abnormally."""
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    handle = kernel.OpenProcess(0x00100000, False, pid)
    if not handle:
        raise OSError('Desktop host has already exited.')

    def wait():
        if kernel.WaitForSingleObject(handle, 0xFFFFFFFF) == 0:
            os._exit(0)

    threading.Thread(target=wait, daemon=True).start()


if __name__ == '__main__':
    if PARENT_PID:
        watch_desktop_process(int(PARENT_PID))
    uvicorn.run(app, host='127.0.0.1', port=PORT, log_level='warning')
