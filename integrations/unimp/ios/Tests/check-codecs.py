#!/usr/bin/env python3
"""Exercise the pinned native SDK, its JSON/Protobuf codecs and SQLite using macOS."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

IOS = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(IOS / "host-tools"))
from stage import SDK_PATHS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--growing-sdk", type=Path, default=IOS.parents[3] / "growingio-sdk-ios-autotracker")
    parser.add_argument("--growing-utils", type=Path, required=True)
    parser.add_argument("--protobuf", type=Path, required=True)
    args = parser.parse_args()
    sdk = args.growing_sdk
    utils = args.growing_utils / "Sources/TrackerCore"
    protobuf = args.protobuf / "objectivec"
    sdk_dirs = [sdk / path for path in SDK_PATHS]
    if not (utils / "include/GrowingULTimeUtil.h").exists() or not (protobuf / "GPBProtocolBuffers.h").exists():
        parser.error("Pass GrowingUtils 1.2.4 and Protobuf 29.5 source directories")
    if 'GrowingTrackerVersionName = @"4.13.0"' not in (sdk / "GrowingTrackerCore/GrowingRealTracker.m").read_text():
        parser.error("Expected GrowingAnalytics 4.13.0")
    with TemporaryDirectory(prefix="gio-unimp-codecs-") as tmp:
        build = Path(tmp)
        flags = ["xcrun", "--sdk", "macosx", "clang", "-fmodules", "-fblocks",
                 f"-fmodules-cache-path={build / 'modules'}", "-DGPB_USE_PROTOBUF_FRAMEWORK_IMPORTS=0"]
        for path in [sdk, sdk / "GrowingTrackerCore/Public", utils / "include", protobuf, IOS / "Sources",
                     *(d / "include" for d in sdk_dirs)]:
            flags.extend(["-I", str(path)])
        sources = [p for d in [*sdk_dirs, utils] for p in sorted(d.rglob("*"))
                   if p.suffix in (".m", ".mm", ".cpp", ".c")]
        manager = sdk / "GrowingTrackerCore/Event/GrowingEventManager.m"
        sources[sources.index(manager)] = runpy.run_path(str(IOS / "overlay/stage.py"))["prepare_manager"](sdk, build)
        sources.extend(p for p in sorted(protobuf.glob("*.m"))
                       if "_Tests" not in p.stem and p.name != "GPBProtocolBuffers.m")
        sources.extend([IOS / "Sources/GIOUniMPAnalytics.m", IOS / "Sources/GIOUniMPWire.m", IOS / "Sources/GIOUniMPEncoding.m",
                        IOS / "Tests/SDKQueue.m"])

        def compile_one(pair):
            index, source = pair
            obj = build / f"{index}-{source.stem}.o"
            arc = source.suffix in (".m", ".mm") and not (
                source.is_relative_to(protobuf) or source.is_relative_to(sdk / "Services/Protobuf/Proto"))
            subprocess.run([*flags, *(["-fobjc-arc"] if arc else []), "-Wno-deprecated-declarations",
                            "-c", source, "-o", obj], check=True)
            return obj

        with ThreadPoolExecutor(max_workers=8) as workers:
            objects = list(workers.map(compile_one, enumerate(sources)))
        executable = build / "check"
        subprocess.run([*flags, *objects, "-framework", "Foundation", "-framework", "AppKit",
                        "-framework", "Security", "-framework", "SystemConfiguration", "-framework",
                        "CoreServices", "-lsqlite3", "-lz", "-lc++", "-o", executable], check=True)
        subprocess.run([executable, build / "json.sqlite"], check=True)
        subprocess.run([executable, build / "pb.sqlite", "protobuf"], check=True)


if __name__ == "__main__":
    main()
