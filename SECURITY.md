# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/mipmap-arcade/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static LodZero browser application and its local verification, export and persistence code.

In scope:

- A cross-site scripting or HTML injection path through track data, lab output, exported metrics, ghost data or shareable state.
- A rasterizer, replay or lab deserialization flaw that bypasses validation, corrupts another session or executes attacker-controlled code.
- A local persistence or ghost replay flaw that misrepresents isolation or sends gameplay data off the device.
- A metrics, JSON or report export escaping flaw that makes generated output execute a formula or script when opened.
- A deterministic-lab integrity flaw that causes fabricated measurements to be presented as verified measurements.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Damage caused by modified copies of the static application that do not come from this repository.
- Approximation or modeling limits already documented by the project, unless a report shows a specific validation or output integrity failure.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
