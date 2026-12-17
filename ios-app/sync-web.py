"""Stage the complete local website without copying a repository or test media."""
from pathlib import Path
import shutil

def sync(project):
    project = project.resolve()
    repo = project.parent
    source = repo / 'dist' if (repo / 'dist/index.html').is_file() else repo
    target = project / 'WebDist'
    required = ['index.html', 'app.js', 'binary.js', 'native.js', 'gear.js',
                'mark.svg', 'places.js', 'style.css', 'vendor/leaflet.js']
    missing = [name for name in required if not (source / name).is_file()]
    if missing:
        raise SystemExit('Missing workbench assets: ' + ', '.join(missing))
    if target.is_symlink():
        raise SystemExit('Refusing to replace a symlink')
    if target.exists():
        shutil.rmtree(target)
    target.mkdir()
    for item in source.iterdir():
        if item.is_symlink():
            continue
        if item.is_file() and (item.name == '.nojekyll' or item.suffix.lower() in {
                '.html', '.css', '.js', '.mjs', '.webp', '.png', '.svg', '.ico',
                '.woff2', '.json', '.txt', '.webmanifest'}):
            shutil.copy2(item, target / item.name)
        if item.is_dir() and item.name in {'vendor', 'assets', 'fonts', 'images'}:
            shutil.copytree(item, target / item.name)
    print(f"Embedded {sum(f.is_file() for f in target.rglob('*'))} files from {source} in {target}")

if __name__ == '__main__':
    sync(Path(__file__).parent)
