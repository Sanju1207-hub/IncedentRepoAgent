# SentinelOps

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Python, FastAPI, React, Vite, and Tailwind CSS v4.

## Users

On-call engineers, backend developers, and reliability teams investigating service incidents.

## Product Purpose

SentinelOps connects incident evidence, organizational memory, code dependencies, and verified remediation in one investigation workspace.

## Positioning

An evidence-led incident intelligence workbench with an interactive codebase graph and explicit operator-controlled action lifecycle.

## Operating Context

Engineers analyze pasted logs or synthetic guided scenarios, compare prior incidents, inspect indexed code, and test edits in an isolated in-memory playground.

## Capabilities and Constraints

- Classify logs into database, network, application, authentication, performance, unknown, and ambiguous categories.
- Separate possible root causes from verified facts and preserve citations to input log lines.
- Track recommendations through Suggested, Attempted, Successful, and Verified states.
- Keep synthetic `INC-1042` through `INC-1044` data isolated from production Hindsight writes.
- Use Hindsight when configured and clearly labeled synthetic memory when unavailable.
- Require explicit operator opt-in before sending pasted logs to Groq.
- Scan GitHub repositories only through validated GitHub URLs and constrained source file handling.
- Never execute playground code or overwrite indexed source.
- Require human approval before preparing a pull request; never merge automatically.
- Preserve Windows 10/11 and Windows PowerShell 5.1 compatibility.

## Brand Commitments

The product is named SentinelOps. Use concise engineering language, graphite surfaces, restrained semantic colors, and readable evidence labels.

## Evidence on Hand

The project includes the existing deterministic `orders-api` fixtures and three new synthetic incident records. Hindsight and Groq remain optional integrations and must report their configured or fallback state accurately.

## Product Principles

- Show the evidence behind every hypothesis.
- Distinguish observed facts from inferred causes.
- Make synthetic data visibly synthetic and isolated.
- Keep source edits in memory until a human chooses what to do next.
- Surface integration failures and provide usable, labeled demo fallbacks.
