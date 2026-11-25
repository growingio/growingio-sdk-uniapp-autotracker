"""Stage an isolated unsigned DevEco project from immutable SDK inputs."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import zipfile

HERE = Path(__file__).resolve().parent
BRIDGE = HERE.parents[1] / 'integrations/unimp/harmony'
SDK = '0be5f3495f88bce50742079a0bc679eb70add126'
APP = '__UNI__834057E'
ARCHIVE = Path('/Applications/HBuilderX.app/Contents/HBuilderX/plugins/launcher-harmony/base/project.zip')


def stage():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--wgt', type=Path, required=True)
    parser.add_argument('--template', type=Path, default=ARCHIVE)
    parser.add_argument('--collector', default='http://127.0.0.1:18799')
    args = parser.parse_args()
    out = args.out.resolve()
    if out.exists() and any(out.iterdir()):
        parser.error('--out must be empty')
    with zipfile.ZipFile(args.wgt) as guest:
        manifest = json.loads(guest.read('manifest.json'))
        if manifest.get('id') != APP or not {'app-config-service.js', 'app-service.js'} <= set(guest.namelist()):
            parser.error('expected the common app-plus guest WGT with ID ' + APP)
    with zipfile.ZipFile(args.template) as template:
        runtime = template.read('libs/UniAppRuntime.har')
        if hashlib.sha256(runtime).hexdigest() != 'ff4f8cd6b2f7c4837b92095e483065fcff364aedf404febd1a95a7870f9f2545':
            parser.error('expected the pinned HBuilderX 5.34 UniAppRuntime.har')
        for name in ['libs/UniAppRuntime.har', 'hvigorfile.ts', 'entry/hvigorfile.ts']:
            template.extract(name, out)
        for name in template.namelist():
            if name.startswith('AppScope/resources/'):
                template.extract(name, out)
    archive = subprocess.check_output(['git', '-C', str(args.sdk), 'archive', SDK, 'GrowingAnalytics'])
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(out, filter='data')
    sdk = out / 'GrowingAnalytics'
    # Production builds do not need the SDK's upstream test runner (@ohos/hamock 1.0.2 is unpublished).
    manifest = sdk / 'oh-package.json5'
    content = manifest.read_text()
    start = content.index('  "devDependencies": {')
    end = content.index('  "name":', start)
    manifest.write_text(content[:start] + content[end:])
    shutil.copy(BRIDGE / 'overlay/UniMPAdmission.ets', sdk / 'src/main/ets/components/core')
    with (sdk / 'index.ets').open('a') as stream:
        stream.write("\nexport { UniMPAdmission } from './src/main/ets/components/core/UniMPAdmission'\n")
    shutil.copy(BRIDGE / 'overlay/oh-package-lock.json5', sdk)
    with (BRIDGE / 'overlay/admission.patch').open() as patch:
        subprocess.run(['patch', '-p1', '--batch'], cwd=sdk, stdin=patch, check=True)
    for folder in ['entry', 'AppScope', 'hvigor']:
        shutil.copytree(HERE / folder, out / folder, dirs_exist_ok=True)
    for file in ['oh-package.json5', 'build-profile.json5']:
        shutil.copy(HERE / file, out / file)
    ets = out / 'entry/src/main/ets'
    shutil.copytree(BRIDGE / 'bridge', ets / 'bridge')
    (ets / 'Collector.ets').write_text('export const collector: string = ' + json.dumps(args.collector) + '\n')
    resfile = out / 'entry/src/main/resources/resfile'
    resfile.mkdir(parents=True, exist_ok=True)
    shutil.copy(args.wgt, resfile / (APP + '.wgt'))
    print(out)


if __name__ == '__main__':
    stage()
