#!/usr/bin/env python3
"""Assemble the two Android host fixtures with one exact WGT and set of SDK artifacts."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile, ZIP_DEFLATED


DEMO = Path(__file__).resolve().parents[4] / "demo/unimp-android-host"
SDK_VERSION = "4.5.4"
SDK_FILES = {
    "tracker-core": "aar",
    "database": "aar",
    "json": "aar",
    "urlconnection": "aar",
    "annotation": "jar",
}
MAVEN_CENTRAL = "https://repo.maven.apache.org/maven2/"
WGT_FILE = "gio-unimp-android.wgt"


def sha256(path):
    sha = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(65536), b""):
            sha.update(chunk)
    return sha.hexdigest()


def guest_manifest(wgt):
    with ZipFile(wgt) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        members = set(archive.namelist())
        if not {"app-service.js", "app-config-service.js"}.issubset(members):
            raise ValueError("WGT is missing the compiled UniMP service or routing configuration")
        service = archive.read("app-service.js")
        routes = archive.read("app-config-service.js")
        if b"GIO-UNIMP-ANDROID-20261120-B01" not in service or b"GrowingIOUniMPBridge" not in service:
            raise ValueError("WGT does not contain the B01 fixture and its native bridge")
        if b"pages/home/index" not in routes or b"pages/detail/index" not in routes:
            raise ValueError("WGT does not contain both Android fixture routes")
    version = manifest.get("version", {})
    if manifest.get("id") != "__UNI__834057E" or str(version.get("code")) != "200" or version.get("name") != "0.2.0":
        raise ValueError("Expected the shared __UNI__834057E 0.2.0 (200) WGT")
    return manifest


def sdk_artifacts(repository, work):
    artifacts = {}
    for module, extension in SDK_FILES.items():
        filename = f"{module}-{SDK_VERSION}.{extension}"
        coordinate_path = Path(f"com/growingio/android/{module}/{SDK_VERSION}/{filename}")
        if repository is None:
            artifact = work / filename
            with urlopen(MAVEN_CENTRAL + str(coordinate_path), timeout=30) as response:
                with artifact.open("wb") as output:
                    shutil.copyfileobj(response, output)
        else:
            artifact = repository / coordinate_path
        with ZipFile(artifact) as archive:
            if extension == "aar" and "classes.jar" not in archive.namelist():
                raise ValueError(f"Missing classes.jar in {artifact}")
        artifacts[module] = artifact
    return artifacts


def compile_demo_aar(args, artifacts, work):
    vendor_libs = args.unimp_sdk / "SDK/libs"
    aars = [vendor_libs / "uniapp-v8-release.aar", args.bridge_aar]
    aars.extend(path for path in artifacts.values() if path.suffix == ".aar")
    classpath = [args.android_jar, args.fastjson_jar, artifacts["annotation"]]
    for index, aar in enumerate(aars):
        extracted = work / f"classes-{index}.jar"
        with ZipFile(aar) as archive:
            extracted.write_bytes(archive.read("classes.jar"))
        classpath.append(extracted)

    classes = work / "classes"
    classes.mkdir()
    sources = sorted((DEMO / "java").rglob("*.java"))
    subprocess.run([
        args.javac, "-source", "8", "-target", "8", "-Xlint:-options",
        "-classpath", os.pathsep.join(map(str, classpath)), "-d", classes, *sources,
    ], check=True)
    classes_jar = work / "demo-classes.jar"
    with ZipFile(classes_jar, "w", ZIP_DEFLATED) as archive:
        for compiled in sorted(classes.rglob("*.class")):
            archive.write(compiled, compiled.relative_to(classes))
    output = work / "gio-unimp-android-demo.aar"
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.write(classes_jar, "classes.jar")
        archive.write(DEMO / "android/AndroidManifest.xml", "AndroidManifest.xml")
        archive.write(DEMO / "android/res/xml/gio_unimp_test_network.xml", "res/xml/gio_unimp_test_network.xml")
        archive.writestr("R.txt", "int xml gio_unimp_test_network 0x0\n")
        archive.writestr("proguard.txt",
                         "-keep class com.growingio.unimp.demo.HostControlModule { *; }\n"
                         "-keep class com.growingio.unimp.demo.DemoAppHook { *; }\n")
    return output


def stage_cloud(output, wgt, aars, jars):
    project = output / "gio-unimp-android-cloud"
    shutil.copytree(DEMO / "cloud", project, dirs_exist_ok=True)
    android = project / "nativeplugins/GrowingIOUniMPBridge/android"
    (android / "libs").mkdir(parents=True, exist_ok=True)
    for aar in aars:
        shutil.copyfile(aar, android / aar.name)
    for jar in jars:
        shutil.copyfile(jar, android / "libs" / jar.name)
    (project / "static").mkdir(exist_ok=True)
    shutil.copyfile(wgt, project / "static" / WGT_FILE)
    return project


def stage_native(output, sdk, wgt, aars, jars):
    sdk_link = output / "native/SDK/libs"
    sdk_link.parent.mkdir(parents=True, exist_ok=True)
    vendor_libs = sdk / "SDK/libs"
    if not sdk_link.exists():
        sdk_link.symlink_to(vendor_libs, target_is_directory=True)
    if sdk_link.resolve() != vendor_libs.resolve():
        raise ValueError(f"{sdk_link} points to another DCloud SDK")

    project = output / "native/DEMO/UniMPDemo"
    sample = sdk / "DEMO/UniMPDemo"
    shutil.copytree(sample, project, dirs_exist_ok=True, ignore=shutil.ignore_patterns(
        ".gradle", ".idea", "build", "local.properties", "*.wgt", "*.jks", "*.keystore", "*.p12",
    ))
    app = project / "app"
    shutil.copytree(DEMO / "native", app / "src/main/java", dirs_exist_ok=True)
    shutil.copyfile(wgt, app / "src/main/assets" / WGT_FILE)

    app_libs = app / "gio-libs"
    app_libs.mkdir(exist_ok=True)
    for artifact in (*aars, *jars):
        shutil.copyfile(artifact, app_libs / artifact.name)

    build_file = app / "build.gradle"
    gradle = build_file.read_text()
    if 'versionCode 1\n        versionName "1.0"' not in gradle:
        raise ValueError("Unexpected version block in DCloud 5.24's test sample")
    gradle = gradle.replace('versionCode 1\n        versionName "1.0"', 'versionCode 200\n        versionName "0.2.0"', 1)
    gradle += "\ndependencies { implementation fileTree(dir: 'gio-libs', include: ['*.aar', '*.jar']) }\n"
    build_file.write_text(gradle)
    return project


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unimp-sdk", type=Path, required=True)
    parser.add_argument("--bridge-aar", type=Path, required=True)
    parser.add_argument("--fastjson-jar", type=Path, required=True)
    parser.add_argument("--android-jar", type=Path, required=True)
    parser.add_argument("--javac", default="javac")
    parser.add_argument("--maven-repo", type=Path, help="Local Maven cache containing the SDK artifacts. Defaults to Maven Central.")
    parser.add_argument("--wgt", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.unimp_sdk = args.unimp_sdk.resolve()
    args.output = args.output.resolve()
    if args.output.is_relative_to(args.unimp_sdk) or args.output.is_relative_to(DEMO):
        parser.error("Choose a staging directory outside the input projects")

    with tempfile.TemporaryDirectory(prefix="gio-unimp-host-") as temporary:
        work = Path(temporary)
        wgt = work / WGT_FILE
        shutil.copyfile(args.wgt, wgt)
        manifest = guest_manifest(wgt)
        artifacts = sdk_artifacts(args.maven_repo, work)
        demo_aar = compile_demo_aar(args, artifacts, work)
        bridge_aar = work / "gio-unimp-android-bridge.aar"
        shutil.copyfile(args.bridge_aar, bridge_aar)
        aars = [bridge_aar, demo_aar, *(path for path in artifacts.values() if path.suffix == ".aar")]
        jars = [artifacts["annotation"]]
        cloud = stage_cloud(args.output, wgt, aars, jars)
        native = stage_native(args.output, args.unimp_sdk, wgt, aars, jars)
        metadata = {
            "cloudProject": str(cloud),
            "nativeProject": str(native),
            "wgt": {"appId": manifest["id"], "version": manifest["version"], "sha256": sha256(wgt)},
            "packagedDependencies": {path.name: sha256(path) for path in (*aars, *jars)},
        }
        payload = json.dumps(metadata, indent=2) + "\n"
        (args.output / "hosts.json").write_text(payload)
        print(payload, end="")


if __name__ == "__main__":
    main()
