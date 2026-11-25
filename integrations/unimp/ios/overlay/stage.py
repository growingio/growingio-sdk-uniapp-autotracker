"""Apply the reviewed 4.13.0 queue/encoder change only to the staged compilation unit."""
from hashlib import sha256
from pathlib import Path
from subprocess import run


def prepare_manager(sdk_root: Path, build_dir: Path) -> Path:
    source = sdk_root / "GrowingTrackerCore/Event/GrowingEventManager.m"
    if sha256(source.read_bytes()).hexdigest() != "35bee45da755849fac2afc907f3f56147ee3c8205c6ad044e02e3597733085bf":
        raise ValueError("Incompatible GrowingEventManager.m; update the UniMP encoding overlay first")
    target = build_dir / "GrowingEventManager.m"
    run(["patch", "--quiet", "-o", str(target), str(source), str(Path(__file__).with_name("encoding.patch"))], check=True)
    return target
