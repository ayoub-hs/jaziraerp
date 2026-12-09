# Documentation index

> **Start with [`STATUS.md`](STATUS.md).** It is the only current-status file.
> The dated audits, gate sign-offs and campaign reports below are historical
> records. Do not update them to describe the present; add new facts to
> `STATUS.md` and keep history intact.

## 1. Current

| Document | Use |
|---|---|
| [`STATUS.md`](STATUS.md) | Branch, HEAD, unpushed commits, test counts, gates, open items |
| [`compliance/tn-2026-legal-register.md`](compliance/tn-2026-legal-register.md) | Canonical legal/tax register — **unsigned** |
| [`compliance/accountant-questionnaire.md`](compliance/accountant-questionnaire.md) | Questionnaire per installation/business |
| [`compliance/accountant-questionnaire-1page.html`](compliance/accountant-questionnaire-1page.html) | Printable A4 version |
| [`compliance/legal-signoff-packet-2026-11-26.md`](compliance/legal-signoff-packet-2026-11-26.md) | Ready-to-sign packet; scope note updated 2026-11-30 |
| [`operations/production-runbook.md`](operations/production-runbook.md) | Deploy, backup, restore, update, go-live |
| [`operations/fiscal-lock-matrix.md`](operations/fiscal-lock-matrix.md) | Which writes are period-guarded |
| [`operations/fiscal-origin-pilot.md`](operations/fiscal-origin-pilot.md) | Fiscal-origin migration/rollout |
| [`operations/module-gate-matrix.md`](operations/module-gate-matrix.md) | Module/API surface gates |
| [`operations/csv-article-import.md`](operations/csv-article-import.md) | CSV article, customer and supplier import columns, dry-run and rollback |
| [`operations/hardware-matrix.md`](operations/hardware-matrix.md) | Hardware checklist — no row physically verified |
| [`operations/handoff-decisions.md`](operations/handoff-decisions.md) | Agreed product/engineering decisions |
| [`testing/performance-budgets.md`](testing/performance-budgets.md) | Enforced performance budgets and latest 5k run |
| [`testing/gate2-status-2026-11-28.md`](testing/gate2-status-2026-11-28.md) | Gate 2 detail; current summary in `STATUS.md` |
| [`plans/multi-business-notes.md`](plans/multi-business-notes.md) | Confirmed one-install-per-business model |
| [`plans/phase-b-tax-compliance.md`](plans/phase-b-tax-compliance.md) | Phase B tax/documents plan |
| [`plans/decisions.md`](plans/decisions.md) | Approved decision log |
| [`plans/pos-platform-handover-2026-12-08.md`](plans/pos-platform-handover-2026-12-08.md) | POS platform handover: MANAGER, profiles, vertical packs, UX charter, phases, regression gates |
| [`plans/capability-matrix-2026-12-09.md`](plans/capability-matrix-2026-12-09.md) | Phase 0 capability matrix: EXISTS/PARTIAL/MISSING, owner, phase, risk |
| [`plans/duplicate-audit-2026-12-09.md`](plans/duplicate-audit-2026-12-09.md) | Phase 0 duplicate/legacy systems audit and single-owner decisions |
| [`plans/ADR-002-manager-capabilities.md`](plans/ADR-002-manager-capabilities.md) | MANAGER role, capability matrix, session/approval rules |
| [`plans/ADR-003-stock-locations-serials-lots.md`](plans/ADR-003-stock-locations-serials-lots.md) | Locations/VAN/POP_UP/MARKET, serials, lots/FEFO, reservations/ATP |
| [`plans/ADR-004-order-document-model.md`](plans/ADR-004-order-document-model.md) | Extending `client_orders` for quotes/deposits/orders/layaway/BOPIS |
| [`plans/ADR-005-discount-approval.md`](plans/ADR-005-discount-approval.md) | Percent→TND discounts, bases/rounding, employee purchase, promotions |
| [`plans/ADR-006-cash-rounding.md`](plans/ADR-006-cash-rounding.md) | Cash rounding policy; proposed default `NONE`, not implemented |
| [`design/ux-inventory-2026-12-09.md`](design/ux-inventory-2026-12-09.md) | Screen/state inventory, approval/exception/pack wireframes, UX acceptance and test plan |
| [`testing/baseline-2026-12-09.md`](testing/baseline-2026-12-09.md) | Phase 0 test/build baseline and known-failure triage |

## 2. Historical — do not treat as current

| Document | What it records |
|---|---|
| [`testing/gate1-signoff-2026-11-28.md`](testing/gate1-signoff-2026-11-28.md) | Gate 1 approval and waivers at `dfa8fc9` |
| [`testing/FINAL_REPORT.md`](testing/FINAL_REPORT.md) | 2026-11-26 verification campaign |
| [`testing/PROGRESS.md`](testing/PROGRESS.md) | Campaign phase log |
| [`testing/COVERAGE_MAP.md`](testing/COVERAGE_MAP.md) | 2026-11-26 router/screen coverage |
| [`testing/CHANGELOG.md`](testing/CHANGELOG.md) | Campaign file changelog |
| [`testing/DEFECTS.md`](testing/DEFECTS.md) | D-01…D-10 campaign defects |
| [`testing/MUTATION_LOG.md`](testing/MUTATION_LOG.md) | Mutation campaign |
| [`testing/TRACEABILITY.md`](testing/TRACEABILITY.md) | AGENTS.md claim-to-test map |
| [`compliance/fiscal-verification-2026-11-27.md`](compliance/fiscal-verification-2026-11-27.md) | 2026-11-27 technical fiscal verification |
| [`compliance/tn-fiscal-source-check-2026-11-26.md`](compliance/tn-fiscal-source-check-2026-11-26.md) | Secondary-source check |
| [`operations/c0-acceptance-2026-11-20.md`](operations/c0-acceptance-2026-11-20.md) | C0 acceptance |
| [`operations/c3-acceptance-2026-11-20.md`](operations/c3-acceptance-2026-11-20.md) | C3 acceptance |
| [`plans/remediation-2026-11-23.md`](plans/remediation-2026-11-23.md) | 2026-11-23 remediation plan |
| [`plans/inventory-v2-status.md`](plans/inventory-v2-status.md) | Inventory v2 gate history |
| [`plans/pos-v1-sku-port.md`](plans/pos-v1-sku-port.md) | POS v1→v2 port plan |
| [`plans/production-sizes.md`](plans/production-sizes.md) | Production sizing notes |
| [`plans/client-ordering.md`](plans/client-ordering.md) | Client-ordering topology |
| [`audit-2026-10/`](audit-2026-10/) | October 2026 audit |
| [`audit-2026-10-v2/`](audit-2026-10-v2/) | October 2026 v2 audit |
| [`audit-ui-2026-10/`](audit-ui-2026-10/) | October 2026 UI audit |
| [`audit-2026-11-15/`](audit-2026-11-15/) | November 2026 hardening audit |
| [`audit-2026-11-21-modular/`](audit-2026-11-21-modular/) | Modularity audit |
| [`audit-2026-11-23/`](audit-2026-11-23/) | P0/P1 security/fiscal audit |
| [`audit-2026-11-26-pos/`](audit-2026-11-26-pos/) | POS v1→v2 parity audit |
| [`deploy-phase3.md`](deploy-phase3.md) | Early deployment notes |
| [`erp-spec.md`](erp-spec.md) | Original product scope |
| [`full_test_plan.md`](full_test_plan.md) | Early test plan |
| [`implementation_plan.md`](implementation_plan.md) | Early implementation plan |

## 3. Rules for adding documentation

1. Update `STATUS.md` for anything that describes the present.
2. Keep dated reports as snapshots; never rewrite their numbers to match today.
3. Put a new dated report under the matching directory and add it to the
   historical table above.
4. Do not create another “current status” file.
