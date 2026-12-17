from app.verifier import verify_scenario


def test_hotfix_runs_regression_test_before_and_after_without_changing_sources() -> None:
    result = verify_scenario("hotfix")

    assert not result.before.passed
    assert result.after.passed
    assert 'normalized_coupon = (coupon_code or "").upper()' in result.unified_diff
    assert "test_checkout_without_coupon_uses_full_price" in result.unified_diff


def test_rollback_verifies_three_failures_then_a_clean_fixture() -> None:
    result = verify_scenario("rollback")

    assert not result.before.passed
    failed_tests = [
        line
        for line in result.before.stdout.splitlines()
        if line.startswith("app/") and " FAILED " in line
    ]
    assert len(failed_tests) == 3
    assert result.after.passed
    assert 'return price * 10' in result.unified_diff
