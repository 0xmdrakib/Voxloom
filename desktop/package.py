"""Build the Windows installer and a ZIP containing that same installer."""
import argparse
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile
import hashlib
import os
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / 'build'
RUNTIME = ROOT / 'runtime'
RELEASE = BUILD / 'release'
NATIVE = BUILD / 'native'
ZIP = RELEASE / 'Voxloom-Windows-x64.zip'
SETUP = RELEASE / 'Voxloom-Setup.exe'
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


def copy_file(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)


def copy_tree(root, destination, exclude_roots=()):
    for item in sorted(root.rglob('*')):
        relative = item.relative_to(root)
        if relative.parts[0] in exclude_roots or not include(relative):
            continue
        if item.is_symlink():
            raise ValueError(f'Unexpected symlink in bundle: {relative}')
        if item.is_file():
            copy_file(item, destination / relative)


def hash_file(path):
    with path.open('rb') as input_file:
        return hashlib.file_digest(input_file, 'sha256').hexdigest()


def stage_engine(engine):
    for name in ('WebView2Loader.dll', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll'):
        copy_file(NATIVE / name, engine / name)
    for name in ('LICENSE.txt', 'NOTICE.txt'):
        copy_file(BUILD / 'webview2' / name, engine / 'licenses' / 'webview2' / name)
    for name in ('LICENSE', 'THIRD-PARTY-NOTICES.md'):
        copy_file(ROOT / name, engine / name)
    for name in ('server.py', 'models.json'):
        copy_file(ROOT / 'desktop' / name, engine / 'desktop' / name)
    copy_tree(ROOT / 'desktop' / 'dist', engine / 'desktop' / 'dist')

    runtime = engine / 'runtime'
    python_root = RUNTIME / 'python'
    for name in sorted(PYTHON_FILES):
        copy_file(python_root / name, runtime / 'python' / name)
    copy_tree(python_root / 'DLLs', runtime / 'python' / 'DLLs')
    copy_tree(python_root / 'Lib', runtime / 'python' / 'Lib', PYTHON_LIB_OMIT)
    print('Adding CPU inference libraries…', flush=True)
    package_path = Path('chatterbox-env/Lib/site-packages')
    packages = RUNTIME / package_path
    skipped = {path.name for path in packages.iterdir() if any(
        path.name.lower() == name or path.name.lower().startswith(name + '-') for name in OMIT_PACKAGES
    )}
    copy_tree(packages, runtime / package_path, skipped)
    copy_tree(RUNTIME / 'chatterbox-source' / 'src', runtime / 'chatterbox-source' / 'src')
    copy_file(RUNTIME / 'chatterbox-source' / 'LICENSE', runtime / 'chatterbox-source' / 'LICENSE')

    for name in ('ffmpeg.exe', 'LICENSE'):
        copy_file(RUNTIME / 'ffmpeg' / name, runtime / 'ffmpeg' / name)
    ffmpeg = RUNTIME / 'ffmpeg' / 'ffmpeg.exe'
    details = subprocess.check_output([str(ffmpeg), '-version'], text=True, encoding='utf-8').splitlines()
    (runtime / 'ffmpeg' / 'BUILD-CONFIG.txt').write_text('\n'.join(details[:3]) + '\n', encoding='utf-8', newline='\n')


def find_compiler(explicit):
    if explicit:
        return Path(explicit).resolve(strict=True)
    compiler = shutil.which('ISCC.exe')
    if compiler:
        return Path(compiler)
    roots = [Path(os.environ[name]) for name in ('ProgramFiles', 'ProgramFiles(x86)') if name in os.environ]
    if 'LOCALAPPDATA' in os.environ:
        roots.append(Path(os.environ['LOCALAPPDATA']) / 'Programs')
    for root in roots:
        for version in ('7', '6'):
            candidate = root / f'Inno Setup {version}' / 'ISCC.exe'
            if candidate.is_file():
                return candidate
    raise SystemExit('Install Inno Setup 7 or 6.3+, or pass --iscc with the path to ISCC.exe.')


def build_installer(engine, folder, compiler):
    version_source = (ROOT / 'desktop' / 'AppPaths.cs').read_text(encoding='utf-8')
    version = re.search(r'Version = "(\d+\.\d+\.\d+)"', version_source).group(1)
    subprocess.run([str(compiler), '/Q', f'/DAppVersion={version}', f'/DEngineDir={engine}',
                    f'/DNativeDir={NATIVE}', f'/O{folder}', str(ROOT / 'desktop' / 'Voxloom.iss')],
                   check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--iscc', help='path to the Inno Setup compiler')
    compiler = find_compiler(parser.parse_args().iscc)
    RELEASE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='setup-', dir=BUILD) as staging:
        folder = Path(staging)
        engine = folder / 'engine'
        print('Staging the local engine without models or recordings…', flush=True)
        stage_engine(engine)
        print('Building Voxloom-Setup.exe…', flush=True)
        build_installer(engine, folder, compiler)
        with ZipFile(folder / ZIP.name, 'w', ZIP_STORED) as archive:
            archive.write(folder / SETUP.name, SETUP.name)
        for path in (SETUP, ZIP):
            (folder / path.name).replace(path)
    for path in (SETUP, ZIP):
        print(f'{path.name}: {path.stat().st_size / 1e6:.1f} MB, SHA-256 {hash_file(path)}')


if __name__ == '__main__':
    main()
