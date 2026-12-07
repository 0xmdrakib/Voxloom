"""Local Voxloom engine. Only the desktop window can call its API."""
import gc
import hashlib
import hmac
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import threading
import wave
from array import array
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import BinaryIO
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
import uvicorn

APP = Path(__file__).resolve().parent
ROOT = APP.parent
RUNTIME = ROOT / 'runtime'
LOCAL_DATA = RUNTIME / 'voxloom-data'
DATA = Path(os.environ.get('VOXLOOM_DATA', LOCAL_DATA))
MODELS = DATA / 'models'
RECORDINGS = (ROOT if DATA == LOCAL_DATA else DATA) / 'recordings'
PROFILES = DATA / 'voice-profiles'
CACHE = DATA / 'cache'
TOKEN = os.environ.get('VOXLOOM_TOKEN', 'preview')
PORT = int(os.environ.get('VOXLOOM_PORT', '7871'))
PARENT_PID = os.environ.get('VOXLOOM_PARENT_PID')
PREVIEW = TOKEN == 'preview'
MAX_UPLOAD = 20 * 1024 * 1024
AUDIO_TYPES = {'.wav', '.mp3', '.ogg', '.flac', '.m4a', '.webm'}
PROFILE_ID = re.compile(r'[a-f0-9]{32}')
RECORDING_NAME = re.compile(r'voice-\d{8}-\d{6}-[a-f0-9]{6}\.wav')
for path in (MODELS, RECORDINGS, PROFILES, CACHE):
    path.mkdir(parents=True, exist_ok=True)
os.environ.update(HF_HOME=str(CACHE / 'huggingface'), HF_HUB_DISABLE_TELEMETRY='1',
                  HF_HUB_DISABLE_XET='1', HF_HUB_DOWNLOAD_TIMEOUT='90',
                  NUMBA_CACHE_DIR=str(CACHE / 'numba'), OMP_NUM_THREADS='8', MKL_NUM_THREADS='8')
os.environ['PATH'] = str(RUNTIME / 'ffmpeg') + os.pathsep + os.environ.get('PATH', '')

CATALOG = json.loads((APP / 'models.json').read_text(encoding='utf-8'))
JOBS = {}
DOWNLOADS = threading.Lock()
ENGINE = threading.Lock()
PROFILE_FILES = threading.Lock()
RECORDING_FILES = threading.Lock()
RECORDING_READS = Counter()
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
    if request.url.path in ('/api/generate', '/api/voice-profiles') and request.method == 'POST':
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
    return all(file_size(directory / name) == info['size']
               for name, info in CATALOG[model_id]['files'].items())


def file_size(path):
    try:
        info = path.stat()
        return info.st_size if stat.S_ISREG(info.st_mode) else 0
    except FileNotFoundError:
        return 0


@app.get('/health')
def health():
    return {'app': 'Voxloom', 'version': '0.3.0', 'preview': PREVIEW}


@app.get('/api/models')
def catalog():
    entries = []
    with DOWNLOADS:
        busy = any(job['state'] == 'downloading' for job in JOBS.values())
        for model_id, profile in CATALOG.items():
            job = JOBS.get(model_id, {})
            folder = model_dir(model_id)
            total = sum(info['size'] for info in profile['files'].values())
            complete = installed(model_id) and job.get('state') not in ('downloading', 'error')
            received = total if complete else sum(file_size(folder / name) for name in profile['files'])
            if job.get('state') == 'downloading':
                received += sum(file_size(file) for file in
                                (folder / '.cache' / 'huggingface' / 'download').glob('*.incomplete'))
            entries.append({**{k: v for k, v in profile.items() if k != 'files'}, 'id': model_id,
                            'installed': complete, 'has_files': folder.is_dir(), 'total': total,
                            'received': min(received, total), 'download_busy': busy,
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


@app.delete('/api/models/{model_id}', status_code=204)
def delete_model(model_id: str):
    if model_id not in CATALOG:
        raise HTTPException(404, 'This model is not supported by Voxloom.')
    if not ENGINE.acquire(blocking=False):
        raise HTTPException(409, 'Wait for audio generation to finish before removing model files.')
    try:
        with DOWNLOADS:
            if any(job['state'] == 'downloading' for job in JOBS.values()):
                raise HTTPException(409, 'Wait for the current model download to finish.')
            if ACTIVE_ID == model_id:
                clear_model()
            folders = [MODELS / model_id]
            if model_id == 'nano':
                folders.insert(0, RUNTIME / 'model')
            try:
                for folder in folders:
                    if folder.is_dir():
                        shutil.rmtree(folder)
            except OSError as error:
                print(f'Model removal failed for {model_id}: {error}', flush=True)
                raise HTTPException(409, 'Some model files could not be removed. Close apps using them and try again.') from None
            JOBS.pop(model_id, None)
    finally:
        ENGINE.release()


def clear_model():
    global ACTIVE_MODEL, ACTIVE_ID, DEFAULT_VOICE
    ACTIVE_MODEL = None
    ACTIVE_ID = None
    DEFAULT_VOICE = None
    gc.collect()


def get_model(model_id):
    global ACTIVE_MODEL, ACTIVE_ID, DEFAULT_VOICE
    import torch
    if ACTIVE_ID != model_id:
        clear_model()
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


def save_reference(source: BinaryIO, extension: str, folder: Path):
    if extension not in AUDIO_TYPES:
        raise HTTPException(422, 'Choose a WAV, MP3, OGG, FLAC, M4A, or WebM file.')
    data = source.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, 'Choose an audio file under 20 MB.')
    path = folder / f'source{extension}'
    path.write_bytes(data)
    return path


def decode_reference(source, destination):
    try:
        subprocess.run([str(RUNTIME / 'ffmpeg' / 'ffmpeg.exe'), '-hide_banner', '-loglevel', 'error',
                        '-nostdin', '-i', str(source), '-vn', '-t', '61', '-ar', '24000', '-ac', '1',
                        '-c:a', 'pcm_s16le', str(destination)],
                       check=True, capture_output=True, timeout=25, creationflags=subprocess.CREATE_NO_WINDOW)
        with wave.open(str(destination), 'rb') as decoded:
            frames = decoded.getnframes()
            seconds = frames / decoded.getframerate()
            samples = array('h', decoded.readframes(frames))
    except FileNotFoundError:
        raise HTTPException(503, 'The local audio decoder is missing. Reinstall Voxloom and try again.') from None
    except (subprocess.SubprocessError, OSError, EOFError, wave.Error):
        raise HTTPException(422, 'This audio file could not be decoded. Try a different file.') from None
    if not 5 < seconds <= 60 or not any(abs(sample) >= 33 for sample in samples):
        raise HTTPException(422, 'Use 6–15 seconds of clear speech, up to 60 seconds.')
    return round(seconds, 1)


def read_profile(folder):
    try:
        data = json.loads((folder / 'profile.json').read_text(encoding='utf-8'))
        extension, name, seconds = data['extension'], data['name'], data['seconds']
        if extension in AUDIO_TYPES and isinstance(name, str) and isinstance(seconds, (int, float)):
            source = folder / f'source{extension}'
            if source.is_file():
                return {'id': folder.name, 'name': name, 'seconds': seconds}, source
    except (FileNotFoundError, KeyError, TypeError, ValueError):
        pass
    return None


def list_profiles():
    for folder in PROFILES.iterdir():
        saved = read_profile(folder) if PROFILE_ID.fullmatch(folder.name) else None
        if saved:
            yield saved[0]


@app.get('/api/voice-profiles')
def voice_profiles():
    with PROFILE_FILES:
        return sorted(list_profiles(), key=lambda item: (item['name'].casefold(), item['id']))


@app.post('/api/voice-profiles', status_code=201)
def create_voice_profile(reference: UploadFile = File(...)):
    original = (reference.filename or '').replace('\\', '/').rsplit('/', 1)[-1]
    extension = Path(original).suffix.lower()
    name = Path(original).stem.strip()[:120] or 'Voice reference'
    try:
        with tempfile.TemporaryDirectory(prefix='.upload-', dir=PROFILES) as staging:
            folder = Path(staging)
            source = save_reference(reference.file, extension, folder)
            with source.open('rb') as stream:
                profile_id = hashlib.file_digest(stream, 'sha256').hexdigest()[:32]
            decoded = folder / 'decoded.wav'
            with PROFILE_FILES:
                existing = read_profile(PROFILES / profile_id)
                if existing:
                    return existing[0]
            seconds = decode_reference(source, decoded)
            decoded.unlink()
            with PROFILE_FILES:
                target = PROFILES / profile_id
                existing = read_profile(target)
                if existing:
                    return existing[0]
                taken = {item['name'].casefold() for item in list_profiles()}
                base = name
                number = 2
                while name.casefold() in taken:
                    name = f'{base} ({number})'
                    number += 1
                (folder / 'profile.json').write_text(json.dumps({
                    'name': name, 'extension': extension, 'seconds': seconds,
                }), encoding='utf-8')
                if target.is_dir():
                    shutil.rmtree(target)
                folder.rename(target)
    except OSError as error:
        print(f'Voice profile save failed: {error}', flush=True)
        raise HTTPException(500, 'The voice profile could not be saved. Check your free disk space.') from None
    return {'id': profile_id, 'name': name, 'seconds': seconds}


@app.delete('/api/voice-profiles/{profile_id}', status_code=204)
def delete_voice_profile(profile_id: str):
    if not PROFILE_ID.fullmatch(profile_id):
        raise HTTPException(404, 'Voice profile not found.')
    with PROFILE_FILES:
        folder = PROFILES / profile_id
        try:
            if folder.is_dir():
                for source in folder.glob('source.*'):
                    source.unlink()
                shutil.rmtree(folder)
        except OSError as error:
            print(f'Voice profile removal failed: {error}', flush=True)
            raise HTTPException(409, 'The profile files could not be removed. Close apps using them and try again.') from None


def copy_voice_profile(profile_id, folder):
    with PROFILE_FILES:
        saved = read_profile(PROFILES / profile_id) if PROFILE_ID.fullmatch(profile_id) else None
        if not saved:
            raise HTTPException(404, 'This voice profile was removed. Choose another voice in Studio.')
        source = saved[1]
        destination = folder / source.name
        shutil.copyfile(source, destination)
        return destination


@app.post('/api/generate')
def generate(text: str = Form(...), model: str = Form(...), reference: UploadFile | None = File(None),
             profile_id: str | None = Form(None)):
    text = text.strip()
    if not 0 < len(text) <= 3000:
        raise HTTPException(422, 'Enter between 1 and 3,000 characters.')
    if reference and profile_id:
        raise HTTPException(422, 'Choose one voice reference for this recording.')
    parts = list(chunks(text))
    if not ENGINE.acquire(blocking=False):
        raise HTTPException(409, 'A recording is already being generated.')
    runtime = None
    partial = None
    try:
        with DOWNLOADS:
            if (model not in CATALOG or not installed(model)
                    or JOBS.get(model, {}).get('state') in ('downloading', 'error')):
                raise HTTPException(409, 'Download and select a compatible model first.')
        import numpy as np
        import soundfile as sf
        import torch
        with tempfile.TemporaryDirectory(prefix='reference-', dir=CACHE) as staging:
            folder = Path(staging)
            decoded = folder / 'decoded.wav'
            if profile_id:
                decode_reference(copy_voice_profile(profile_id, folder), decoded)
            elif reference:
                extension = Path(reference.filename or '').suffix.lower()
                decode_reference(save_reference(reference.file, extension, folder), decoded)
            runtime = get_model(model)
            audio = []
            with torch.inference_mode():
                if profile_id or reference:
                    runtime.prepare_conditionals(str(decoded))
                for part in parts:
                    samples = runtime.generate(part).squeeze(0).numpy()
                    if not np.isfinite(samples).all() or not samples.size:
                        raise ValueError('Invalid audio output')
                    if audio:
                        audio.append(np.zeros(runtime.sr // 5, dtype=np.float32))
                    audio.append(samples)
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
        try:
            if runtime is not None:
                runtime.conds = DEFAULT_VOICE
            if partial:
                partial.unlink(missing_ok=True)
        finally:
            ENGINE.release()


@app.get('/api/recordings')
def recordings():
    items = []
    with RECORDING_FILES:
        for path in RECORDINGS.glob('voice-*.wav'):
            if not RECORDING_NAME.fullmatch(path.name):
                continue
            try:
                info = path.stat()
            except FileNotFoundError:
                continue
            if stat.S_ISREG(info.st_mode):
                items.append({'name': path.name, 'size': info.st_size, 'timestamp': info.st_mtime})
    return sorted(items, key=lambda item: item['timestamp'], reverse=True)


class RecordingResponse(FileResponse):
    async def __call__(self, scope, receive, send):
        with RECORDING_FILES:
            available = Path(self.path).is_file()
            if available:
                RECORDING_READS[self.filename] += 1
        if not available:
            await JSONResponse({'detail': 'Recording not found.'}, 404)(scope, receive, send)
            return
        try:
            await super().__call__(scope, receive, send)
        finally:
            with RECORDING_FILES:
                RECORDING_READS[self.filename] -= 1
                if not RECORDING_READS[self.filename]:
                    del RECORDING_READS[self.filename]


@app.get('/api/recordings/{name}')
def recording(name: str):
    if not RECORDING_NAME.fullmatch(name):
        raise HTTPException(404, 'Recording not found.')
    return RecordingResponse(RECORDINGS / name, media_type='audio/wav', filename=name)


@app.delete('/api/recordings/{name}', status_code=204)
def delete_recording(name: str):
    if not RECORDING_NAME.fullmatch(name):
        raise HTTPException(404, 'Recording not found.')
    with RECORDING_FILES:
        if RECORDING_READS[name]:
            raise HTTPException(409, 'Wait for the recording to finish loading before deleting it.')
        try:
            (RECORDINGS / name).unlink(missing_ok=True)
        except OSError as error:
            print(f'Recording removal failed: {error}', flush=True)
            raise HTTPException(409, 'The recording could not be deleted. Close apps using it and try again.') from None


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
