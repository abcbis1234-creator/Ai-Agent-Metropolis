# Metropolis design system

Metropolis is an evidence-first agent workspace, not a clone of another product. This document consolidates the project's existing visual language in `public/styles.css`, `public/academy.css` and `public/director.css`. It is a contributor reference; it does not change any existing screen.

## Foundation

- Canvas: deep slate `#0b0d12`; elevated surfaces `#131722`; separators `#232a3a`.
- Primary text `#e6e8ee`; secondary text `#8a93a6`; interaction accent `#4f8cff`.
- Success `#22c55e`, caution `#f59e0b`, errors `#ef4444`. Pair color with a meaningful label or icon; never rely on color alone.
- System sans-serif for reading; system monospace for logs, evidence identifiers and code. Use readable contrast and sizes, not decorative tiny labels.
- Reuse shared CSS variables and existing layout primitives. Prefer native buttons, labels, links, forms and tables with visible keyboard focus.
- Small, consistent radii (6–12 px), restrained borders, clear hierarchy and whitespace. No ornamental dashboard chrome that obscures work.

## Workspaces

- Primary flow: request → plan → execution evidence → verifier outcome. Keep status and actual deliverable distinct.
- Show a real result or an explicit empty/error state; never invent metrics, visual proof, model identity, or provider availability.
- Separate a pending approval from completed work. Label offline/mock, live, blocked, failed, and not evaluated consistently; do not imply a green structural test is a competence score.
- Design for a narrow mobile viewport and desktop. Preserve navigation, readable labels, accessible keyboard interactions, and meaningful error text.
- Keep provider secrets, internal configuration, unredacted source and arbitrary filesystem paths out of public UI. Any new server route must meet the existing security contract.

## Review

Check desktop and narrow mobile layouts, keyboard navigation, empty/error/loading states, and actual API behavior when changing UI. Follow existing test and verification commands. Do not copy proprietary screens, brands, or assets; evolve Metropolis's own language.
