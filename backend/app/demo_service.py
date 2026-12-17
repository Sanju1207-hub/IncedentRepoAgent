import os


PRICE_CENTS = {"sku-1": 1250}


def _scenario(fault_mode: str | None = None) -> str:
    return fault_mode if fault_mode is not None else os.getenv("PATCHLINE_SCENARIO", "")


def reset_fixture() -> None:
    os.environ.pop("PATCHLINE_SCENARIO", None)


def get_price_cents(sku: str, fault_mode: str | None = None) -> int:
    price = PRICE_CENTS[sku]
    if _scenario(fault_mode) == "rollback":
        return price * 10
    return price


def calculate_tax(subtotal_cents: int, fault_mode: str | None = None) -> int:
    if _scenario(fault_mode) == "rollback":
        return 0
    return round(subtotal_cents * 0.08)


def checkout(sku: str, coupon_code: str | None, fault_mode: str | None = None) -> dict[str, int]:
    mode = _scenario(fault_mode)
    subtotal_cents = get_price_cents(sku, mode)

    if mode == "hotfix":
        normalized_coupon = coupon_code.upper()
    else:
        normalized_coupon = coupon_code.upper() if coupon_code else ""

    discount_cents = round(subtotal_cents * 0.1) if normalized_coupon == "SAVE10" else 0
    taxable_cents = subtotal_cents - discount_cents
    tax_cents = calculate_tax(taxable_cents, mode)
    return {
        "subtotal_cents": subtotal_cents,
        "discount_cents": discount_cents,
        "tax_cents": tax_cents,
        "total_cents": taxable_cents + tax_cents,
    }
