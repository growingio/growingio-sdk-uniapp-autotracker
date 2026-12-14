"""Compile the uni-app host UI with gio-unimp-bridge UTS plugin and stage the HarmonyOS project."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
NATIVE = HERE.with_name('unimp-harmony-host')
UTS_BRIDGE = HERE.parents[1] / 'integrations/unimp/uts/uni_modules/gio-unimp-bridge'
HOST_ID = '__UNI__9A5108E'


def compile_host(compiler, temporary):
    project = temporary / 'project'
    shutil.copytree(HERE / 'uniapp', project)
    shutil.copytree(UTS_BRIDGE, project / 'uni_modules/gio-unimp-bridge')
    modules = compiler / 'node_modules'
    vite = modules / '@dcloudio/vite-plugin-uni'
    compiler_version = json.loads((vite / 'package.json').read_text())['version']
    (project / 'node_modules').symlink_to(modules, target_is_directory=True)
    (project / 'package.json').write_text(json.dumps({
        'private': True, 'type': 'module', 'dependencies': {'@dcloudio/uni-app-harmony': compiler_version},
    }))
    (project / 'vite.config.mjs').write_text("import uni from '@dcloudio/vite-plugin-uni'; export default {plugins:[(uni.default??uni)()]}\n")
    output = temporary / 'output'
    env = dict(os.environ, NODE_ENV='production', UNI_PLATFORM='app-harmony', UNI_CLI_CONTEXT=str(project),
               VITE_ROOT_DIR=str(project), UNI_INPUT_DIR=str(project), UNI_OUTPUT_DIR=str(output))
    subprocess.run(['node', str(vite / 'bin/uni.js'), 'build', '-p', 'app-harmony', '--minify', 'esbuild'],
                   cwd=project, env=env, check=True, timeout=120)
    for service in output.rglob('app-service.js'):
        manifest = service.with_name('manifest.json')
        if manifest.is_file() and json.loads(manifest.read_text()).get('id') == HOST_ID:
            if not service.with_name('app-config-service.js').is_file():
                raise ValueError('uni-app host build is missing app-config-service.js')
            return service.parent
    raise ValueError('uni-app compiler did not emit the host resources')


def stage():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, help='Optional local growingio-sdk-harmonyos checkout or HAR')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--wgt', type=Path, required=True)
    parser.add_argument('--compiler', type=Path, required=True)
    parser.add_argument('--collector', default='http://127.0.0.1:18799')
    parser.add_argument('--template', type=Path)
    args = parser.parse_args()
    out = args.out.resolve()
    with tempfile.TemporaryDirectory(prefix='gio-unimp-host-') as temporary:
        www = compile_host(args.compiler.resolve(), Path(temporary))
        cmd = [sys.executable, str(NATIVE / 'stage.py'), '--out', str(out),
               '--wgt', str(args.wgt), '--collector', args.collector]
        if args.sdk is not None:
            cmd.extend(['--sdk', str(args.sdk)])
        if args.template is not None:
            cmd.extend(['--template', str(args.template)])
        subprocess.run(cmd, check=True)
        entry = out / 'entry/src/main'
        shutil.copytree(www, entry / 'resources/resfile/apps' / HOST_ID / 'www', ignore=shutil.ignore_patterns('*.ets'))
        shutil.copy(HERE / 'EntryAbility.ets', entry / 'ets/entryability/EntryAbility.ets')
        app_scope = out / 'AppScope/app.json5'
        config = json.loads(app_scope.read_text())
        config['app']['bundleName'] = 'com.growingio.unimp.harmonyuniapp'
        app_scope.write_text(json.dumps(config, indent=2) + '\n')


if __name__ == '__main__':
    stage()
