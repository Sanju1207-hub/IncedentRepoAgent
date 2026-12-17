import difflib
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from app.agent import SAFE_REGRESSION_TEST
from app.models import Scenario, VerificationResult, VerificationRun

APP_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = APP_DIR.parents[1]
DEMO_SERVICE = APP_DIR / "demo_service.py"
DEMO_TESTS = APP_DIR / "test_demo_service.py"
FAULTY_COUPON_LINE = "        normalized_coupon = coupon_code.upper()\n"
SAFE_COUPON_LINE = '        normalized_coupon = (coupon_code or "").upper()\n'


class VerificationError(RuntimeError):
    pass


def _copy_fixture(destination: Path) -> tuple[Path, Path]:
    app_dir = destination / "app"
    app_dir.mkdir(parents=True)
    service_copy = app_dir / "demo_service.py"
    tests_copy = app_dir / "test_demo_service.py"
    shutil.copyfile(DEMO_SERVICE, service_copy)
    shutil.copyfile(DEMO_TESTS, tests_copy)
    shutil.copyfile(APP_DIR / "__init__.py", app_dir / "__init__.py")
    return service_copy, tests_copy


def _run_pytest(workdir: Path, scenario: Scenario | None) -> VerificationRun:
    environment = os.environ.copy()
    if scenario is None:
        environment.pop("PATCHLINE_SCENARIO", None)
    else:
        environment["PATCHLINE_SCENARIO"] = scenario

    started = time.perf_counter()
    try:
        result = subprocess.run(
            [sys.executable, "-m", "pytest", "-v"],
            cwd=workdir,
            env=environment,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout or ""
        stderr = error.stderr or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode(errors="replace")
        if isinstance(stderr, bytes):
            stderr = stderr.decode(errors="replace")
        elapsed_ms = round((time.perf_counter() - started) * 1000, 3)
        return VerificationRun(
            passed=False,
            return_code=124,
            stdout=stdout,
            stderr=f"{stderr}\npytest exceeded the 30 second timeout.",
            duration_ms=elapsed_ms,
        )

    elapsed_ms = round((time.perf_counter() - started) * 1000, 3)
    return VerificationRun(
        passed=result.returncode == 0,
        return_code=result.returncode,
        stdout=result.stdout,
        stderr=result.stderr,
        duration_ms=elapsed_ms,
    )


def _replace_fixture_crash_test(test_file: Path) -> None:
    source = test_file.read_text(encoding="utf-8")
    fixture_test = (
        "def test_hotfix_fixture_reproduces_null_coupon_crash() -> None:\n"
        "    with pytest.raises(AttributeError, match=\"upper\"):\n"
        "        checkout(\"sku-1\", None, fault_mode=\"hotfix\")\n"
    )
    if source.count(fixture_test) != 1:
        raise VerificationError("The null-coupon test changed; the regression test could not be prepared.")
    test_file.write_text(source.replace(fixture_test, SAFE_REGRESSION_TEST, 1), encoding="utf-8")


def _fixed_source(source: str) -> str:
    if source.count(FAULTY_COUPON_LINE) != 1:
        raise VerificationError("The null-coupon fixture changed; the safe patch could not be applied.")
    return source.replace(FAULTY_COUPON_LINE, SAFE_COUPON_LINE, 1)


def _rollback_source(source: str) -> str:
    replacements = {
        '    if _scenario(fault_mode) == "rollback":\n        return price * 10\n': "",
        '    if _scenario(fault_mode) == "rollback":\n        return 0\n': "",
    }
    candidate = source
    for faulty_block, clean_block in replacements.items():
        if faulty_block not in candidate:
            raise VerificationError("The pricing fixture changed; the rollback candidate could not be prepared.")
        candidate = candidate.replace(faulty_block, clean_block, 1)
    return candidate


def _make_diff(originals: dict[str, str], candidates: dict[str, str]) -> str:
    sections: list[str] = []
    for relative_path, candidate in candidates.items():
        original = originals[relative_path]
        if original == candidate:
            continue
        sections.extend(
            difflib.unified_diff(
                original.splitlines(keepends=True),
                candidate.splitlines(keepends=True),
                fromfile=f"a/{relative_path}",
                tofile=f"b/{relative_path}",
            )
        )
    return "".join(sections)


def verify_scenario(scenario: Scenario) -> VerificationResult:
    try:
        original_service = DEMO_SERVICE.read_text(encoding="utf-8")
        original_tests = DEMO_TESTS.read_text(encoding="utf-8")
    except OSError as error:
        raise VerificationError(f"Could not read the orders-api fixture: {error}") from error
    originals = {
        "backend/app/demo_service.py": original_service,
        "backend/app/test_demo_service.py": original_tests,
    }

    with tempfile.TemporaryDirectory(prefix="patchline-") as directory:
        baseline_root = Path(directory) / "before"
        baseline_service, baseline_tests = _copy_fixture(baseline_root)
        if scenario == "hotfix":
            _replace_fixture_crash_test(baseline_tests)
            before = _run_pytest(baseline_root, "hotfix")
            candidate_root = Path(directory) / "after"
            candidate_service, candidate_tests = _copy_fixture(candidate_root)
            candidate_service.write_text(_fixed_source(original_service), encoding="utf-8")
            _replace_fixture_crash_test(candidate_tests)
            after = _run_pytest(candidate_root, "hotfix")
            candidate_files = {
                "backend/app/demo_service.py": candidate_service.read_text(encoding="utf-8"),
                "backend/app/test_demo_service.py": candidate_tests.read_text(encoding="utf-8"),
            }
        else:
            before = _run_pytest(baseline_root, "rollback")
            candidate_root = Path(directory) / "after"
            candidate_service, _ = _copy_fixture(candidate_root)
            candidate_service.write_text(_rollback_source(original_service), encoding="utf-8")
            after = _run_pytest(candidate_root, None)
            candidate_files = {
                "backend/app/demo_service.py": candidate_service.read_text(encoding="utf-8"),
            }

    if before.passed:
        raise VerificationError("The injected fixture passed before the change; the regression was not reproduced.")
    if not after.passed:
        raise VerificationError("The candidate did not pass pytest. No change is ready for approval.")

    return VerificationResult(
        before=before,
        after=after,
        unified_diff=_make_diff(originals, candidate_files),
        base_files={path: originals[path] for path in candidate_files},
        candidate_files=candidate_files,
    )
