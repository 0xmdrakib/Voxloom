"""Create the standalone Windows EXE and a ZIP containing the same EXE."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile
import hashlib
import shutil
import struct
import subprocess

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / 'build'
RUNTIME = ROOT / 'runtime'
RELEASE = BUILD / 'release'
MARKER = b'VXPKGv1!'
NATIVE = BUILD / 'native'
EXE = RELEASE / 'Voxloom.exe'
ZIP = RELEASE / 'Voxloom-Windows-x64.zip'
TRANSIENT_SUFFIXES = {
    '.pyc', '.pyo', '.pdb', '.lib', '.whl', '.gguf', '.safetensors', '.ckpt', '.pt', '.onnx', '.pth',
    '.wav', '.mp3', '.m4a', '.flac', '.ogg', '.opus', '.webm',
}
OMIT_PACKAGES = {
    'gradio', 'gradio_client', 'pre_commit', 'virtualenv', '_virtualenv.py',
    'distlib', 'nodeenv', 'cfgv', 'identify', 'python_discovery',
}
PYTHON_FILES = {'python.exe', 'python3.dll', 'python311.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt', 'BUILD'}
PYTHON_LIB_OMIT = {'site-packages', 'ensurepip', 'idlelib', 'tkinter', 'turtledemo', 'lib2to3'}


def include(relative):
    return (not any(part in {'__pycache__', '.git', 'tests', 'test', '.pytest_cache'} for part in relative.parts)
            and relative.suffix.lower() not in TRANSIENT_SUFFIXES
            and relative.name != 'direct_url.json'
            and not relative.name.startswith('__editable__'))


def add_tree(archive, root, prefix, exclude_roots=()):
    for item in sorted(root.rglob('*')):
        relative = item.relative_to(root)
        if relative.parts[0] in exclude_roots or not include(relative):
            continue
        if item.is_symlink():
            raise ValueError(f'Unexpected symlink in bundle: {relative}')
        if item.is_file():
            archive.write(item, (Path(prefix) / relative).as_posix())


def hash_file(path):
    with path.open('rb') as input_file:
        return hashlib.file_digest(input_file, 'sha256').hexdigest()


def build_payload(payload):
    with ZipFile(payload, 'w', ZIP_DEFLATED, compresslevel=4) as archive:
        for name in ('WebView2Loader.dll', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll'):
            archive.write(NATIVE / name, name)
        for name in ('LICENSE.txt', 'NOTICE.txt'):
            archive.write(BUILD / 'webview2' / name, 'licenses/webview2/' + name)
        for name in ('LICENSE', 'THIRD-PARTY-NOTICES.md'):
            archive.write(ROOT / name, name)
        for name in ('server.py', 'models.json'):
            archive.write(ROOT / 'desktop' / name, 'desktop/' + name)
        add_tree(archive, ROOT / 'desktop' / 'dist', 'desktop/dist')
        python_root = RUNTIME / 'python'
        for name in sorted(PYTHON_FILES):
            archive.write(python_root / name, 'runtime/python/' + name)
        add_tree(archive, python_root / 'DLLs', 'runtime/python/DLLs')
        add_tree(archive, python_root / 'Lib', 'runtime/python/Lib', PYTHON_LIB_OMIT)
        print('Adding CPU inference libraries…', flush=True)
        packages = RUNTIME / 'chatterbox-env' / 'Lib' / 'site-packages'
        skipped = {path.name for path in packages.iterdir() if any(
            path.name.lower() == name or path.name.lower().startswith(name + '-') for name in OMIT_PACKAGES
        )}
        add_tree(archive, packages, 'runtime/chatterbox-env/Lib/site-packages', skipped)
        chatterbox = RUNTIME / 'chatterbox-source'
        add_tree(archive, chatterbox / 'src', 'runtime/chatterbox-source/src')
        archive.write(chatterbox / 'LICENSE', 'runtime/chatterbox-source/LICENSE')
        ffmpeg = RUNTIME / 'ffmpeg' / 'ffmpeg.exe'
        archive.write(ffmpeg, 'runtime/ffmpeg/ffmpeg.exe')
        archive.write(RUNTIME / 'ffmpeg' / 'LICENSE', 'runtime/ffmpeg/LICENSE')
        details = subprocess.check_output([str(ffmpeg), '-version'], text=True, encoding='utf-8').splitlines()
        archive.writestr('runtime/ffmpeg/BUILD-CONFIG.txt', '\n'.join(details[:3]) + '\n')


def main():
    RELEASE.mkdir(parents=True, exist_ok=True)
    payload = RELEASE / 'runtime.partial'
    exe_partial = EXE.with_suffix('.partial')
    zip_partial = ZIP.with_suffix('.partial')
    try:
        print('Creating a clean payload without models or recordings…', flush=True)
        build_payload(payload)
        with exe_partial.open('wb') as output:
            for source in (NATIVE / 'Voxloom.exe', payload):
                with source.open('rb') as contents:
                    shutil.copyfileobj(contents, output, 1024 * 1024)
            output.write(bytes.fromhex(hash_file(payload)))
            output.write(struct.pack('<Q', payload.stat().st_size))
            output.write(MARKER)
        print('Wrapping the same EXE in the ZIP…', flush=True)
        with ZipFile(zip_partial, 'w', ZIP_STORED) as archive:
            archive.write(exe_partial, 'Voxloom.exe')
        exe_partial.replace(EXE)
        zip_partial.replace(ZIP)
    finally:
        for path in (payload, exe_partial, zip_partial):
            path.unlink(missing_ok=True)
    for path in (EXE, ZIP):
        print(f'{path.name}: {path.stat().st_size / 1e6:.1f} MB, SHA-256 {hash_file(path)}')


if __name__ == '__main__':
    main()
