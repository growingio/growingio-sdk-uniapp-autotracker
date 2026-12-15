"""Stage an isolated unsigned DevEco project using @growingio/analytics GrowingUniAppPlugin."""
import argparse
import json
from pathlib import Path
import shutil
import zipfile

HERE = Path(__file__).resolve().parent
APP = '__UNI__834057E'
ARCHIVE = Path('/Applications/HBuilderX.app/Contents/HBuilderX/plugins/launcher-harmony/base/project.zip')


def stage():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, help='Optional local growingio-sdk-harmonyos checkout or HAR')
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
        for name in ['libs/UniAppRuntime.har', 'hvigorfile.ts', 'entry/hvigorfile.ts']:
            template.extract(name, out)
        for name in template.namelist():
            if name.startswith('AppScope/resources/'):
                template.extract(name, out)
    for folder in ['entry', 'AppScope', 'hvigor']:
        shutil.copytree(HERE / folder, out / folder, dirs_exist_ok=True)
    for file in ['oh-package.json5', 'build-profile.json5']:
        shutil.copy(HERE / file, out / file)
    if args.sdk is not None:
        sdk_input = args.sdk.resolve()
        entry_pkg = out / 'entry/oh-package.json5'
        pkg = json.loads(entry_pkg.read_text())
        if sdk_input.is_file() and sdk_input.suffix == '.har':
            libs = out / 'libs'
            libs.mkdir(parents=True, exist_ok=True)
            shutil.copy(sdk_input, libs / sdk_input.name)
            pkg['dependencies']['@growingio/analytics'] = f'file:../libs/{sdk_input.name}'
        else:
            source = sdk_input / 'GrowingAnalytics' if (sdk_input / 'GrowingAnalytics').is_dir() else sdk_input
            shutil.copytree(source, out / 'GrowingAnalytics', ignore=shutil.ignore_patterns('oh_modules', 'build', '.git'))
            pkg['dependencies']['@growingio/analytics'] = 'file:../GrowingAnalytics'
            profile_path = out / 'build-profile.json5'
            profile = json.loads(profile_path.read_text())
            modules = profile.setdefault('modules', [])
            if not any(module.get('name') == 'GrowingAnalytics' for module in modules):
                modules.append({'name': 'GrowingAnalytics', 'srcPath': './GrowingAnalytics'})
            profile_path.write_text(json.dumps(profile, indent=2) + '\n')
        entry_pkg.write_text(json.dumps(pkg, indent=2) + '\n')
    ets = out / 'entry/src/main/ets'
    (ets / 'Collector.ets').write_text('export const collector: string = ' + json.dumps(args.collector) + '\n')
    resfile = out / 'entry/src/main/resources/resfile'
    resfile.mkdir(parents=True, exist_ok=True)
    shutil.copy(args.wgt, resfile / (APP + '.wgt'))
    print(out)


if __name__ == '__main__':
    stage()
