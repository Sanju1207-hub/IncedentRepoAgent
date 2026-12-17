---
version: 1
slug: "frontend"
primary_target: "frontend"
related_targets: []
---

# Surface brief: Patchline workspace

## Scope

The single-screen incident workspace in `frontend/`.

## Mode

Operate.

## Audience

Backend engineers diagnosing a repository fixture after a production crash.

## Job

Inspect the crash, commit evidence, triage recommendation, unified diff, pytest runs, and postmortem; approve or discard the proposed pull request.

## Proof

The interface streams measured pipeline timings, reads commit metadata from local Git when available, and shows captured pytest output before and after the candidate change.

## Constraints

Honor the brief's matte zinc palette, compact engineering-tool layout, status-only colors, named Radix primitives, small monochrome Lucide icons, reduced-motion support, and human approval requirement. Do not invent production metrics or claim a local fixture is live telemetry.

## Direction contract

**THESIS:** Treat an incident as a reviewable chain of evidence, not a marketing dashboard.

**OWN-WORLD:** Use the specified #0A0A0B canvas, #111113 panels, #18181B raised rows, #27272A borders, off-white text, and muted labels. Red, green, and amber appear only for crash, test, and rollback states.

**STORY:** The engineer sees the injected fixture, follows each measured analysis step, checks the diff and pytest evidence, reads the postmortem, then approves or discards the PR.

**FIRST VIEWPORT:** A 48px top bar sits over a three-column workspace: live incident timeline on the left, evidence tabs in the center, and triage details on the right. A compact approval bar stays at the bottom. On narrow screens the columns stack in that order.

**FORM:** Pinned by the brief: “Model the UI after real engineering tools like Linear, Sentry, GitHub Actions, and Raycast” and “Use flat matte neutral zinc surfaces.”

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
