"""Build the Android UniMP adapter against pinned SDKs, without bundling either SDK."""

import argparse
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED


root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--android-jar", type=Path, required=True)
parser.add_argument("--unimp-sdk", type=Path, required=True, help="Extracted DCloud Android UniMP SDK")
parser.add_argument("--maven-repo", type=Path, required=True, help="Local Maven layout with GrowingIO 4.5.4")
parser.add_argument("--fastjson-jar", type=Path, required=True)
parser.add_argument("--javac", type=Path, default=Path("/usr/bin/javac"))
parser.add_argument("--output", type=Path, required=True)
args = parser.parse_args()

with tempfile.TemporaryDirectory(prefix="gio-unimp-android-") as directory:
    work = Path(directory)
    classes = work / "classes"
    classes.mkdir()
    dcloud = args.unimp_sdk / "SDK/libs"
    growingio = args.maven_repo / "com/growingio/android"
    archives = [
        dcloud / "uniapp-v8-release.aar",
        dcloud / "DCUniMPSDK-V2-release.aar",
        growingio / "tracker-core/4.5.4/tracker-core-4.5.4.aar",
        growingio / "database/4.5.4/database-4.5.4.aar",
    ]
    dependencies = [args.android_jar, args.fastjson_jar, growingio / "annotation/4.5.4/annotation-4.5.4.jar"]
    for archive in archives:
        path = work / (archive.stem + ".jar")
        with ZipFile(archive) as source:
            path.write_bytes(source.read("classes.jar"))
        dependencies.append(path)
    source = root / "src/main"
    subprocess.run(
        [args.javac, "--release", "8", "-cp", ":".join(map(str, dependencies)), "-d", classes,
         *sorted((source / "java").rglob("*.java"))],
        check=True,
    )
    jar = work / "classes.jar"
    with ZipFile(jar, "w", ZIP_DEFLATED) as output:
        for path in sorted(classes.rglob("*.class")):
            output.write(path, path.relative_to(classes))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(args.output, "w", ZIP_DEFLATED) as output:
        output.write(jar, "classes.jar")
        output.write(source / "AndroidManifest.xml", "AndroidManifest.xml")
        output.write(source / "consumer-rules.pro", "proguard.txt")
        output.writestr("R.txt", "")
print(args.output.resolve())
