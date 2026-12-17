import pytest

from app.demo_service import calculate_tax, checkout, get_price_cents


def test_price_catalog_returns_cents() -> None:
    assert get_price_cents("sku-1") == 1250


def test_tax_calculation_rounds_cents() -> None:
    assert calculate_tax(1000) == 80


def test_coupon_discount_is_applied_before_tax() -> None:
    assert checkout("sku-1", "SAVE10") == {
        "subtotal_cents": 1250,
        "discount_cents": 125,
        "tax_cents": 90,
        "total_cents": 1215,
    }


def test_hotfix_fixture_reproduces_null_coupon_crash() -> None:
    with pytest.raises(AttributeError, match="upper"):
        checkout("sku-1", None, fault_mode="hotfix")


