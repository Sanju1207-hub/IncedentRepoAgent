# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Python, FastAPI, React, Vite, and Tailwind CSS v4.

## Users

Backend engineers investigating production crashes in a GitHub repository.

## Product Purpose

Patchline traces a crash to repository history, runs pytest against a proposed repair, and prepares a pull request for human approval.

## Positioning

The workflow links crash forensics, test verification, and pull request approval in one incident workspace.

## Operating Context

Engineers use the incident workspace while investigating an `orders-api` fixture. It offers a null-coupon crash and a pricing-corruption rollback scenario.

## Capabilities and Constraints

- Stream incident analysis over server-sent events.
- Run the fixture test suite before and after a proposed change.
- Require human approval before preparing or opening a pull request.
- Never merge a pull request automatically.
- Use local analysis when no Gemini key is configured; require `backend/.env` for Gemini requests.
- Use local Git mode when GitHub credentials or a repository are not configured.
- The fixture data is synthetic and must not be presented as production telemetry.
- Preserve Windows 10/11 and Windows PowerShell 5.1 compatibility.

## Brand Commitments

The product is named Patchline. Use concise engineering labels, no emoji, and a matte zinc interface with red, green, and amber reserved for incident status.

## Evidence on Hand

The product brief specifies two deterministic incident fixtures and their expected verification outcomes. No live repository credentials, production incident data, or GitHub repository are supplied.

## Product Principles

- Show the evidence behind every recommendation.
- Verify changes with the repository's tests.
- Keep human approval between analysis and pull request creation.
- Make local mode usable without external credentials.
