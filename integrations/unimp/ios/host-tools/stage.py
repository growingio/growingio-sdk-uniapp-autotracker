#!/usr/bin/env python3
"""Build and stage the two iOS UniMP test hosts from the same guest and native SDK sources."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import plistlib
import re
import runpy
import shutil
import subprocess
from urllib.parse import urlsplit
from zipfile import ZipFile


INTEGRATION = Path(__file__).resolve().parents[1]
DEMO = INTEGRATION.parents[2] / "demo/unimp-ios-host"
GUEST = "gio-unimp-mobile.wgt"
NATIVE_PROJECT = "HelloUniMPDemo"
MIN_IOS = "15.0"
COLLECTOR = "http://127.0.0.1:18799"
SDK_PATHS = (
    "GrowingTracker", "GrowingTrackerCore", "Modules/DefaultServices", "Modules/Hybrid/Events",
    "Services/Compression", "Services/Database", "Services/Encryption",
    "Services/JSON", "Services/Network", "Services/Protobuf",
)


def run(args, **kwargs):
    return subprocess.run([str(item) for item in args], check=True, **kwargs)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def guest_manifest(path):
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        script = archive.read("app-service.js")
        routes = archive.read("app-config-service.js")
    version = manifest["version"]
    if (manifest["id"], version["name"], str(version["code"])) != ("__UNI__834057E", "0.3.0", "300"):
        raise ValueError("Expected the shared __UNI__834057E 0.3.0 (300) guest")
    if b"GIO-UNIMP-MOBILE-20261120-C01" not in script or b"GrowingIOUniMPBridge" not in script:
        raise ValueError("Guest lacks the C01 runtime marker or the native bridge")
    if not all(route in routes for route in (b"pages/home/index", b"pages/detail/index")):
        raise ValueError("Guest lacks the two fixture routes")
    if manifest.get("plus", {}).get("uniStatistics", {}).get("enable") is not False:
        raise ValueError("Guest must have uni statistics disabled")
    return {"appId": manifest["id"], "version": version, "sha256": sha256(path)}


def bundle_collector(url):
    parts = urlsplit(url)
    address = ipaddress.IPv4Address(parts.hostname or "")
    if (parts.scheme != "http" or not (address.is_private or address.is_loopback) or
            not parts.port or parts.username or parts.password or parts.path or parts.query or parts.fragment):
        raise ValueError("Use a local IPv4 Collector URL such as http://127.0.0.1:18799")
    return url


def build_library(args, output):
    args.output.mkdir(parents=True, exist_ok=True)
    build_dir = args.output / "build"
    build_dir.mkdir(exist_ok=True)
    (build_dir / "ModuleCache").mkdir(exist_ok=True)
    dcloud = args.unimp_sdk / "UniMPSDK/Core/Headers"
    utils = args.growing_utils / "Sources/TrackerCore"
    proto = args.protobuf / "objectivec"
    sdk = args.growing_sdk
    if not (utils / "include/GrowingULApplication.h").is_file() or not (proto / "GPBProtocolBuffers.h").is_file():
        raise ValueError("Expected the extracted GrowingUtils and Protobuf release source directories")
    if 'GrowingTrackerVersionName = @"4.13.0"' not in (sdk / "GrowingTrackerCore/GrowingRealTracker.m").read_text():
        raise ValueError("This bridge is pinned to GrowingAnalytics 4.13.0")
    includes = [
        dcloud, dcloud / "weexHeader", sdk, sdk / "GrowingTrackerCore/Public",
        utils / "include", proto, INTEGRATION / "Sources",
    ]
    for directory in SDK_PATHS:
        public = sdk / directory / "include"
        if public.is_dir():
            includes.append(public)
    sdk_root = run(["xcrun", "--sdk", "iphoneos", "--show-sdk-path"],
                   capture_output=True, text=True).stdout.strip()
    flags = [
        "xcrun", "--sdk", "iphoneos", "clang", "-target", f"arm64-apple-ios{MIN_IOS}",
        "-isysroot", sdk_root, f"-fmodules-cache-path={build_dir / 'ModuleCache'}",
        "-fmodules", "-fblocks", "-O2", "-Wno-deprecated-declarations",
        "-DGPB_USE_PROTOBUF_FRAMEWORK_IMPORTS=0",
    ] + [flag for path in includes for flag in ("-I", path)]
    sources = []
    for root in (*[sdk / item for item in SDK_PATHS], utils, INTEGRATION / "Sources", DEMO / "shared"):
        sources.extend(sorted(path for path in root.rglob("*") if path.suffix in (".m", ".mm", ".c", ".cpp")))
    sources.extend(sorted(path for path in proto.glob("*.m")
                          if "_Tests" not in path.stem and path.name != "GPBProtocolBuffers.m"))
    prepare_manager = runpy.run_path(str(INTEGRATION / "overlay/stage.py"))["prepare_manager"]
    manager_index = sources.index(sdk / "GrowingTrackerCore/Event/GrowingEventManager.m")
    sources[manager_index] = prepare_manager(sdk, build_dir)

    def compile_source(item):
        index, source = item
        obj = build_dir / f"{index:03d}-{source.stem}.o"
        use_arc = (source.suffix in (".m", ".mm") and not source.is_relative_to(proto)
                   and not source.is_relative_to(sdk / "Services/Protobuf/Proto"))
        command = [*flags, *(["-fobjc-arc"] if use_arc else []), "-c", source, "-o", obj]
        run(command)
        return obj

    with ThreadPoolExecutor(max_workers=min(os.cpu_count() or 2, 8)) as workers:
        objects = list(workers.map(compile_source, enumerate(sources)))
    run(["xcrun", "--sdk", "iphoneos", "libtool", "-static", "-o", output, *objects])


def stage_privacy(args, target):
    manifests = {
        "GrowingAnalytics": args.growing_sdk / "Resources/iOS/GrowingAnalytics.bundle/PrivacyInfo.xcprivacy",
        "GrowingUtils": args.growing_utils / "Sources/TrackerCore/Resources/PrivacyInfo.xcprivacy",
        "Protobuf_Privacy": args.protobuf / "PrivacyInfo.xcprivacy",
    }
    for name, path in manifests.items():
        bundle = target / f"{name}.bundle"
        bundle.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, bundle / path.name)
        (bundle / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": f"com.growingio.unimp.demo.{name}",
            "CFBundlePackageType": "BNDL",
            "CFBundleVersion": "1",
        }))
        yield bundle


def stage_cloud(args, library):
    cloud = args.output / "gio-unimp-ios-cloud"
    shutil.copytree(DEMO / "cloud", cloud)
    plugin = cloud / "nativeplugins/GrowingIOUniMPBridge"
    ios = plugin / "ios"
    resources = ios / "BundleResources"
    resources.mkdir(parents=True)
    shutil.copyfile(library, ios / library.name)
    shutil.copyfile(args.wgt, resources / GUEST)
    list(stage_privacy(args, resources))
    package_file = plugin / "package.json"
    package = json.loads(package_file.read_text())
    package["_dp_nativeplugin"]["ios"]["plists"]["GIOUniMPDemoCollector"] = args.collector
    package_file.write_text(json.dumps(package, ensure_ascii=False, indent=2) + "\n")
    return cloud


def stage_native(args, library):
    native = args.output / "native" / NATIVE_PROJECT
    source = native / NATIVE_PROJECT
    shutil.copytree(args.unimp_sdk / NATIVE_PROJECT, native, ignore=shutil.ignore_patterns(
        ".DS_Store", "xcuserdata", "*.wgt", "build",
    ))
    native.parent.joinpath("UniMPSDK").symlink_to(args.unimp_sdk / "UniMPSDK", target_is_directory=True)
    for replacement in (DEMO / "native").glob("*.m"):
        shutil.copyfile(replacement, source / replacement.name)
    shutil.copyfile(DEMO / "shared/GIOUniMPDemoHost.h", source / "GIOUniMPDemoHost.h")
    shutil.copyfile(INTEGRATION / "Sources/GrowingIOUniMPBridge.h", source / "GrowingIOUniMPBridge.h")
    shutil.copyfile(library, native / library.name)
    plist = source / "Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info.pop("UIMainStoryboardFile", None)
    info["CFBundleDisplayName"] = "GrowingIO UniMP iOS"
    info["GIOUniMPDemoFixture"] = "native"
    info["GIOUniMPDemoCollector"] = args.collector
    info["NSLocalNetworkUsageDescription"] = "连接局域网的 GrowingIO 测试 Collector。"
    info["NSAppTransportSecurity"] = {"NSAllowsLocalNetworking": True}
    plist.write_bytes(plistlib.dumps(info))
    project_file = native / f"{NATIVE_PROJECT}.xcodeproj/project.pbxproj"
    project = project_file.read_text()
    if project.count('HEADER_SEARCH_PATHS = "";') != 2 or project.count('"-ObjC",') != 2:
        raise ValueError("Unexpected settings in the official UniMP 5.24 HelloUniMPDemo project")
    project = project.replace(
        'HEADER_SEARCH_PATHS = "";',
        'HEADER_SEARCH_PATHS = ("$(inherited)", "$(SRCROOT)/../UniMPSDK/Core/Headers", '
        '"$(SRCROOT)/../UniMPSDK/Core/Headers/weexHeader");',
    )
    project = project.replace(
        '"-ObjC",',
        f'"-ObjC", "$(SRCROOT)/{library.name}", "-lsqlite3", "-lz", "-framework", "Security", '
        '"-framework", "SystemConfiguration", "-framework", "Network",',
    )
    project = re.sub(r"^.* /\* __UNI__[^ ]+\.wgt[^\n]*\n", "", project, flags=re.MULTILINE)
    project = project.replace("PRODUCT_BUNDLE_IDENTIFIER = io.dcloud.hellounimp;",
                              f"PRODUCT_BUNDLE_IDENTIFIER = {args.bundle_id};")
    project = project.replace("IPHONEOS_DEPLOYMENT_TARGET = 9.0;", f"IPHONEOS_DEPLOYMENT_TARGET = {MIN_IOS};")
    project = project.replace("CURRENT_PROJECT_VERSION = 10001;", "CURRENT_PROJECT_VERSION = 300;")
    project = project.replace("MARKETING_VERSION = 1.0.0;", "MARKETING_VERSION = 0.3.0;")
    shutil.copyfile(args.wgt, native / GUEST)
    resources = [native / GUEST, *stage_privacy(args, native)]
    for index, path in enumerate(resources):
        file_id = f"A5000000000000000000{index:04X}"
        build_id = f"A6000000000000000000{index:04X}"
        content_type = "wrapper.plug-in" if path.suffix == ".bundle" else "file"
        project = project.replace(
            "/* Begin PBXFileReference section */",
            f'/* Begin PBXFileReference section */\n\t\t{file_id} = '
            f'{{isa = PBXFileReference; lastKnownFileType = {content_type}; path = "{path.name}"; sourceTree = SOURCE_ROOT; }};',
        )
        project = project.replace(
            "/* Begin PBXBuildFile section */",
            f"/* Begin PBXBuildFile section */\n\t\t{build_id} = {{isa = PBXBuildFile; fileRef = {file_id}; }};",
        )
        project = re.sub(
            r"(isa = PBXResourcesBuildPhase;\s+buildActionMask = \d+;\s+files = \()",
            rf"\1\n\t\t\t\t{build_id},",
            project, count=1,
        )
    project_file.write_text(project)
    return native


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("unimp-sdk", "growing-sdk", "growing-utils", "protobuf", "wgt", "output"):
        parser.add_argument("--" + name, type=lambda path: Path(path).resolve(), required=True)
    parser.add_argument("--collector", default=COLLECTOR, type=bundle_collector)
    parser.add_argument("--bundle-id", default="com.example.giounimpm0host.iosnative")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", args.bundle_id):
        parser.error("--bundle-id must be a reverse-DNS bundle identifier")
    if args.output.exists():
        parser.error("--output must be a fresh directory")
    if any(args.output.is_relative_to(source) for source in (
        args.unimp_sdk, args.growing_sdk, args.growing_utils, args.protobuf, DEMO, INTEGRATION,
    )):
        parser.error("--output must be outside all input projects")

    guest = guest_manifest(args.wgt)
    library = args.output / "libGIOUniMPiOSDemo.a"
    build_library(args, library)
    cloud = stage_cloud(args, library)
    native = stage_native(args, library)
    metadata = {
        "cloudProject": str(cloud), "nativeProject": str(native), "guest": guest,
        "collector": args.collector, "library": {"file": library.name, "sha256": sha256(library)},
    }
    payload = json.dumps(metadata, indent=2) + "\n"
    (args.output / "hosts.json").write_text(payload)
    print(payload, end="")


if __name__ == "__main__":
    main()
