import json
import os

import httpx
from google import genai
from google.genai.errors import APIError
from google.genai import types
from pydantic import ValidationError

from app.models import ForensicsResult, Scenario, TriageDecision

SAFE_REGRESSION_TEST = """\
def test_checkout_without_coupon_uses_full_price():
    result = checkout("sku-1", None)
    assert result["total_cents"] == 1350
"""


class AgentError(RuntimeError):
    pass


class AgentResponseError(AgentError):
    pass


def _local_decision(scenario: Scenario, forensics: ForensicsResult) -> TriageDecision:
    if scenario == "rollback":
        return TriageDecision(
            root_cause=(
                "The pricing fixture multiplies catalog prices by ten and skips tax "
                "calculation, changing checkout totals across the service."
            ),
            culprit_commit=forensics.culprit_commit,
            risk_level="HIGH",
            blast_radius_score=92,
            strategy="ROLLBACK",
            explanation=(
                "Three pricing and checkout assertions fail. The fault crosses price "
                "and tax functions, so reverting the responsible change is safer than "
                "patching individual totals."
            ),
            fixed_code="",
            regression_test="Not added. Verify the reverted pricing and tax tests.",
        )

    return TriageDecision(
        root_cause=(
            "Checkout calls upper() on an optional coupon code. A request without a "
            "coupon raises AttributeError before the order can be priced."
        ),
        culprit_commit=forensics.culprit_commit,
        risk_level="LOW",
        blast_radius_score=18,
        strategy="HOTFIX",
        explanation=(
            "The failure is isolated to coupon normalization. Treating a missing code "
            "as an empty string preserves the existing discount behavior."
        ),
        fixed_code='normalized_coupon = (coupon_code or "").upper()',
        regression_test=SAFE_REGRESSION_TEST,
    )


def analyze_incident(
    scenario: Scenario,
    forensics: ForensicsResult,
    use_gemini: bool,
) -> TriageDecision:
    if not use_gemini:
        return _local_decision(scenario, forensics)

    groq_key = os.getenv("GROQ_API_KEY")
    if groq_key:
        prompt = (
            "Analyze this deterministic orders-api fixture. Return one JSON object with "
            "root_cause, culprit_commit, risk_level, blast_radius_score, strategy, "
            "explanation, fixed_code, regression_test. Do not invent a commit hash. "
            "For pricing-corruption choose ROLLBACK and score >= 80. For a null-coupon "
            "AttributeError choose HOTFIX and null-safe normalization. "
            f"Scenario: {scenario}. Forensics: {forensics.model_dump_json()}."
        )
        try:
            response = httpx.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {groq_key}"},
                json={
                    "model": "llama-3.3-70b-versatile",
                    "messages": [
                        {"role": "system", "content": "Return strict JSON only."},
                        {"role": "user", "content": prompt},
                    ],
                    "response_format": {"type": "json_object"},
                    "temperature": 0.1,
                },
                timeout=35,
            )
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as error:
            raise AgentError(f"Groq analysis failed: {error}") from error
        if not content:
            raise AgentResponseError("Groq returned an empty analysis response.")
        try:
            decision = TriageDecision.model_validate_json(content)
        except (ValidationError, json.JSONDecodeError) as error:
            raise AgentResponseError("Groq returned JSON that did not match the triage schema.") from error
        if decision.culprit_commit != forensics.culprit_commit:
            decision = decision.model_copy(update={"culprit_commit": forensics.culprit_commit})
        if scenario == "rollback" and (decision.strategy != "ROLLBACK" or decision.blast_radius_score < 80):
            raise AgentResponseError("Groq did not return the required high-blast-radius rollback.")
        if scenario == "hotfix" and (decision.strategy != "HOTFIX" or not decision.fixed_code.strip()):
            raise AgentResponseError("Groq did not return the required null-safe hotfix.")
        return decision

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise AgentError("GEMINI_API_KEY is missing. Add it to backend/.env and restart the API.")

    client = genai.Client(api_key=api_key)
    prompt = (
        "Analyze this deterministic orders-api fixture. Return JSON matching the supplied "
        "schema exactly. Do not invent a commit hash. For a pricing-corruption scenario, "
        "choose ROLLBACK and a blast_radius_score of at least 80. For a null-coupon "
        "AttributeError, choose HOTFIX and propose a null-safe normalization. "
        f"Scenario: {scenario}. Forensics: {forensics.model_dump_json()}."
    )
    try:
        response = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=TriageDecision,
            ),
        )
    except APIError as error:
        raise AgentError(f"Gemini analysis failed: {error}") from error

    if not response.text:
        raise AgentResponseError("Gemini returned an empty analysis response.")
    try:
        decision = TriageDecision.model_validate_json(response.text)
    except (ValidationError, json.JSONDecodeError) as error:
        raise AgentResponseError("Gemini returned JSON that did not match the triage schema.") from error

    if decision.culprit_commit != forensics.culprit_commit:
        decision = decision.model_copy(update={"culprit_commit": forensics.culprit_commit})
    if scenario == "rollback" and decision.strategy != "ROLLBACK":
        raise AgentResponseError("Gemini did not recommend the required rollback for pricing corruption.")
    if scenario == "rollback" and decision.blast_radius_score < 80:
        raise AgentResponseError("Gemini returned a rollback blast-radius score below 80.")
    if scenario == "hotfix" and decision.strategy != "HOTFIX":
        raise AgentResponseError("Gemini did not recommend the required null-safe hotfix.")
    if scenario == "hotfix" and not decision.fixed_code.strip():
        raise AgentResponseError("Gemini did not return a hotfix candidate.")
    return decision
