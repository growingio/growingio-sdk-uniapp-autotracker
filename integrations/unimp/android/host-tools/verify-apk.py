#!/usr/bin/env python3
"""Check the shipped APK for its UniMP jars, providers, loopback policy, signature, and exact WGT."""

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile


GUEST_MODULE = "com.growingio.unimp.GrowingIOUniMPBridge"
HOST_MODULE = "com.growingio.unimp.demo.HostControlModule"
APP_HOOK = "com.growingio.unimp.demo.DemoAppHook"
FOREGROUND_OBSERVER = "com.growingio.unimp.UniMPForeground"
CLASS_NAMES = {
    GUEST_MODULE,
    "com.growingio.unimp.BridgeProvider",
    "com.growingio.unimp.GrowingIoAnalytics",
    "com.growingio.android.sdk.CoreConfiguration",
    "com.growingio.android.sdk.Tracker",
    "com.growingio.android.database.DatabaseLibraryModule",
    "com.growingio.android.database.EventDataContentProvider",
    "com.growingio.android.database.UniMPEventAdmission",
    "com.growingio.android.json.JsonLibraryModule",
    "com.growingio.android.urlconnection.UrlConnectionGioModule",
}
HOST_CLASSES = {
    "native": {"com.example.unimpdemo.App", "io.dcloud.feature.sdk.DCUniMPSDK"},
    "cloud": {HOST_MODULE, "io.dcloud.feature.weex.extend.DCUniMPModule"},
}
PACKAGE_BY_HOST = {"native": "com.example.unimpdemo", "cloud": "com.example.giounimpm0host"}
WGT_BY_HOST = {
    "native": "assets/gio-unimp-android.wgt",
    "cloud": "assets/apps/__UNI__B16E180/www/static/gio-unimp-android.wgt",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def capture(*command):
    return subprocess.check_output(command, text=True)


def certificate(build_tools, apk):
    output = capture(build_tools / "apksigner", "verify", "--print-certs", apk)
    fingerprints = re.findall(r"certificate SHA-256 digest: ([a-f0-9]+)", output)
    require(fingerprints, f"No verified signing certificate in {apk}")
    return fingerprints


def verified_classes(archive, build_tools, host, require_foreground):
    class_names = CLASS_NAMES | HOST_CLASSES[host]
    if require_foreground:
        class_names.add(FOREGROUND_OBSERVER)
        if host == "cloud":
            class_names.add(APP_HOOK)
    descriptors = {f"L{name.replace('.', '/')};": name for name in class_names}
    locations = {}
    with tempfile.TemporaryDirectory(prefix="gio-unimp-apk-") as work:
        dex_path = Path(work) / "classes.dex"
        for member in archive.namelist():
            if not re.fullmatch(r"classes\d*\.dex", member):
                continue
            dex_path.write_bytes(archive.read(member))
            with subprocess.Popen(
                [build_tools / "dexdump", "-n", dex_path], stdout=subprocess.PIPE,
                encoding="utf-8", errors="replace",
            ) as process:
                for line in process.stdout:
                    if not line.startswith("  Class descriptor"):
                        continue
                    descriptor = line.split("'")[1]
                    if descriptor in descriptors:
                        name = descriptors[descriptor]
                        require(name not in locations, f"Duplicate definition for {name}")
                        locations[name] = member
                require(process.wait() == 0, f"Could not read {member}")
    missing = class_names - locations.keys()
    require(not missing, f"Missing APK classes: {', '.join(sorted(missing))}")
    return locations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", choices=PACKAGE_BY_HOST, required=True)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--wgt", type=Path, required=True)
    parser.add_argument("--build-tools", type=Path, required=True)
    parser.add_argument("--same-signature-as", type=Path)
    parser.add_argument("--require-foreground-lifecycle", action="store_true")
    args = parser.parse_args()

    package = PACKAGE_BY_HOST[args.host]
    certs = certificate(args.build_tools, args.apk)
    if args.same_signature_as:
        require(certs == certificate(args.build_tools, args.same_signature_as), "APK certificate changed")

    aapt2 = args.build_tools / "aapt2"
    badging = capture(aapt2, "dump", "badging", args.apk)
    require(f"package: name='{package}' versionCode='200' versionName='0.2.0'" in badging,
            "APK package or version differs from the test host")
    debuggable = "application-debuggable" in badging
    if args.host == "cloud":
        require(not debuggable, "Cloud APK is debuggable")

    manifest = capture(aapt2, "dump", "xmltree", args.apk, "--file", "AndroidManifest.xml")
    blocks = re.split(r"(?m)^\s+E: ", manifest)
    providers = {
        f"{package}.growingio.unimp": "com.growingio.unimp.BridgeProvider",
        f"{package}.EventDataContentProvider": "com.growingio.android.database.EventDataContentProvider",
    }
    for authority, provider in providers.items():
        require(any(
            block.startswith("provider ") and authority in block and provider in block
            and re.search(r"android:exported[^\n]*=(?:false|0x0)\b", block)
            for block in blocks
        ), f"Missing private {provider} ({authority})")

    with ZipFile(args.apk) as archive:
        wgt = archive.read(WGT_BY_HOST[args.host])
        require(wgt == args.wgt.read_bytes(), "APK embeds a different WGT")
        locations = verified_classes(archive, args.build_tools, args.host, args.require_foreground_lifecycle)
        registry = {}
        hooks = []
        if args.host == "cloud":
            plugin_configs = json.loads(archive.read("assets/dcloud_uniplugins.json"))["nativePlugins"]
            registry = {plugin["name"]: plugin["class"] for config in plugin_configs for plugin in config["plugins"]}
            hooks = [config["hooksClass"] for config in plugin_configs if config.get("hooksClass")]
            require(registry.get("GrowingIOUniMPBridge") == GUEST_MODULE, "Missing guest module alias")
            require(registry.get("GrowingIOUniMPBridge-Host") == HOST_MODULE, "Missing host module alias")
            if args.require_foreground_lifecycle:
                require(APP_HOOK in hooks, "Missing the UniMP App process hook")

    network_ref = re.search(r"android:networkSecurityConfig[^\n]*=@(0x[0-9a-f]+)", manifest)
    require(network_ref is not None, "The app does not use a network security resource")
    resources = capture(aapt2, "dump", "resources", args.apk)
    # DCloud may rename the packaged XML. Resolve it through the manifest's resource reference.
    resource = re.search(rf"resource {network_ref[1]} xml/gio_unimp_test_network\b[^\n]*\n"
                         r"[^\n]*\(file\) (res/[^\s]+)", resources)
    require(resource is not None, "Missing the app's demo loopback network policy")
    network = capture(aapt2, "dump", "xmltree", args.apk, "--file", resource[1])
    require(re.search(r"E: base-config[^\n]*\n[^\n]*cleartextTrafficPermitted=false", network)
            and re.search(r"E: domain-config[^\n]*\n[^\n]*cleartextTrafficPermitted=true", network)
            and re.findall(r"""T: ['"]([^'"]+)['"]""", network) == ["127.0.0.1"],
            "The cleartext exception differs from the test loopback policy")

    print(json.dumps({
        "package": package,
        "version": "0.2.0",
        "versionCode": 200,
        "debuggable": debuggable,
        "apkSha256": hashlib.sha256(args.apk.read_bytes()).hexdigest(),
        "certificateSha256": certs,
        "wgtSha256": hashlib.sha256(wgt).hexdigest(),
        "privateProviders": providers,
        "cleartextDomain": "127.0.0.1",
        "nativeClasses": locations,
        "uniAppNativePlugins": registry,
        "uniAppHooks": hooks,
    }, indent=2))


if __name__ == "__main__":
    main()
