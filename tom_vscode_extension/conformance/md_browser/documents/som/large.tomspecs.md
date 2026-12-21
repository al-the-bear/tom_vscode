<!-- docspec: solution-blueprint/1.13 -->
# <!--[SBP]--> <a id="SBP"></a> Solution Blueprint

Solution Blueprint for the **Meridian Order Management (MOM)** programme.

MOM replaces three ageing back-office systems with a single, event-driven order
platform serving the wholesale and e-commerce channels of a mid-market
distributor. This blueprint is the master specification from which the twelve
Phase 3 documents (CLA, TOM, IFM, RSP, ISC, ATS, IIS, SAS, XDS, QAP, DRM, TRP)
are derived.

## <!--[DOCTL]--> <a id="DOCTL"></a> Document Control

- Version: 1.0
- Status: Approved
- Approval date: 2026-05-18
- Authors: Solution Architecture chapter
- Approvers: Programme Sponsor (VP Operations), Enterprise Architecture Board

Revision history is tracked in the programme wiki. This blueprint supersedes
the 2025 "Order Platform Vision" one-pager.

## <!--[INSC]--> <a id="INSC"></a> Introduction And Scope

MOM covers order capture, validation, pricing, fulfilment orchestration, and
post-sale amendments across the wholesale (EDI) and e-commerce (REST) channels.

Out of scope:

- warehouse robotics control
- general-ledger posting (delegated to the existing finance ERP via a
  published interface)
- CRM lead management

### <!--[SYDSC]--> <a id="SYDSC"></a> System Description

#### <!--[UCE-USER-LST]--> <a id="UCE-USER-LST"></a> User Categories

##### <!--[UCE-USER-1]--> <a id="UCE-USER-1"></a> Order Operations Clerk

| TomSpecField | Value |
| --- | --- |
| UserType | Internal |

Description: Back-office staff who clear the order work list, amend lines, and cancel orders before dispatch across the wholesale and e-commerce channels.

###### <!--[SYTS-SYST-LST]--> <a id="UCE-USER-1/SYTS-SYST-LST"></a> System Tasks

####### <!--[SYTS-SYST-1]--> <a id="UCE-USER-1/SYTS-SYST-1"></a> TSK-01 Clear the order work list

| TomSpecField | Value |
| --- | --- |
| Description | Work the state-filtered order queue from capture through to confirmation, handling holds and amendments as they arise. |

######## <!--[SYTS-WORK-LST]--> <a id="UCE-USER-1/SYTS-SYST-1/SYTS-WORK-LST"></a> Workflow Steps

######### <!--[SYTS-WORK-1]--> <a id="UCE-USER-1/SYTS-SYST-1/SYTS-WORK-1"></a> Workflow Steps 1

Open the work list filtered to the Captured and Hold states.

######### <!--[SYTS-WORK-2]--> <a id="UCE-USER-1/SYTS-SYST-1/SYTS-WORK-2"></a> Workflow Steps 2

Select an order and review its lifecycle timeline.

######### <!--[SYTS-WORK-3]--> <a id="UCE-USER-1/SYTS-SYST-1/SYTS-WORK-3"></a> Workflow Steps 3

Release holds, amend lines, or confirm as the order allows.

### <!--[GOALS]--> <a id="GOALS"></a> Project Goals

Primary goals:

1. Cut median order-to-confirmation time from 4.2 hours to under 5 minutes.
2. Remove the nightly batch window entirely.
3. Give operations staff a single screen for the full order lifecycle.

Secondary goal: expose a stable public order API for third-party marketplace
integrators.

Three legacy systems are decommissioned:

- "OrderDesk" — green-screen order entry, 1998
- "PriceCalc" — a spreadsheet-derived pricing service
- "BatchSync" — the nightly file exchange with the warehouse

### <!--[RO]--> <a id="RO"></a> Requirements

The requirements below are the contract MOM is built and accepted against.

IDs are stable and referenced from the use cases, screens, and data model so
every downstream artifact traces back to a requirement.

#### <!--[RO-TRAC]--> <a id="RO-TRAC"></a> Traceability Matrix

::: {.derived label="Generated from each requirement's traceability; edit it there"}
| Requirement | Use cases | Screens | Data entities | Tests |
| --- | --- | --- | --- | --- |
| [FRE-REQU-ORDER-CAPTURE](#FRE-REQU-ORDER-CAPTURE) |  | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |  |  |
| [FRE-REQU-SYNC-PRICING](#FRE-REQU-SYNC-PRICING) |  |  |  |  |
| [FRE-REQU-STOCK-RESERVATION](#FRE-REQU-STOCK-RESERVATION) |  |  |  |  |
| [FRE-REQU-CONFIRM-SLA](#FRE-REQU-CONFIRM-SLA) |  | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |  |  |
| [FRE-REQU-AMEND-CANCEL](#FRE-REQU-AMEND-CANCEL) |  | [SCREN-ITEM-SCR-02](#SCREN-ITEM-SCR-02) |  |  |
| [FRE-REQU-HOLD-RELEASE](#FRE-REQU-HOLD-RELEASE) |  | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01), [SCREN-ITEM-SCR-02](#SCREN-ITEM-SCR-02) |  |  |
| [TERQ-REQU-CONFIRM-LATENCY](#TERQ-REQU-CONFIRM-LATENCY) |  |  |  |  |
| [TERQ-REQU-CAPTURE-AVAILABILITY](#TERQ-REQU-CAPTURE-AVAILABILITY) |  |  |  |  |
| [TERQ-REQU-EVENT-SOURCED](#TERQ-REQU-EVENT-SOURCED) |  |  |  |  |
| [SECRQ-REQU-RBAC](#SECRQ-REQU-RBAC) |  |  |  |  |
| [SECRQ-REQU-PII-AT-REST](#SECRQ-REQU-PII-AT-REST) |  |  |  |  |
| [SECRQ-REQU-OAUTH2-PARTNERS](#SECRQ-REQU-OAUTH2-PARTNERS) |  |  |  |  |
| [ORRQ-REQU-TRAIN-OPS-DESK](#ORRQ-REQU-TRAIN-OPS-DESK) |  |  |  |  |
| [ORRQ-REQU-PARALLEL-RUN-STAFFING](#ORRQ-REQU-PARALLEL-RUN-STAFFING) |  |  |  |  |
:::

#### <!--[FR] codeSpec="CsFunctionalRequirements"--> <a id="FR"></a> Functional Requirements (FR)

[Also in RSP FR, held there]{.linked}

##### <!--[FRE-REQU-LST]--> <a id="FRE-REQU-LST"></a> Requirements

###### <!--[FRE-REQU-ORDER-CAPTURE] codeSpec="CsOrder,CsOrder.captureFromEdi,CsOrderRepository"--> <a id="FRE-REQU-ORDER-CAPTURE"></a> FR-01 — Capture orders from EDI and REST channels

[Also in RSP FRE-REQU-ORDER-CAPTURE, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-ORDER-CAPTURE/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Order Capture |

Description: The system must accept orders from the wholesale EDI adapter and the public REST order API, translating both into a single internal order-capture command so downstream processing is channel-agnostic.

####### <!--[FREP]--> <a id="FRE-REQU-ORDER-CAPTURE/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | must |
| BusinessValue | high |
| Effort | M |
| RiskLevel | medium |

####### <!--[FRES]--> <a id="FRE-REQU-ORDER-CAPTURE/FRES"></a> Source

| TomSpecField | Value |
| --- | --- |
| RequestDate | 2026-04-02 |

Source: VP Operations

Rationale: Both channels must feed the same lifecycle to retire re-keying.

####### <!--[FREV]--> <a id="FRE-REQU-ORDER-CAPTURE/FREV"></a> Verification

| TomSpecField | Value |
| --- | --- |
| FitCriterion | An EDI and a REST order both produce an Order in state Captured within 2s. |
| CustomerSatisfaction | 5 |
| CustomerDissatisfaction | 1 |

####### <!--[RAC]--> <a id="FRE-REQU-ORDER-CAPTURE/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-ORDER-CAPTURE/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-ORDER-CAPTURE/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-01-AC-1 — EDI order accepted | a well-formed EDI 850 purchase order | the EDI adapter submits it to the capture API | an Order is created in state Captured and a domain event is emitted | Automated test | Integration | critical | Draft |
| <a id="FRE-REQU-ORDER-CAPTURE/RAC/ACE-CRIT-2"></a>ACE-CRIT-2 | FR-01-AC-2 — REST order accepted | a valid REST order payload from an authenticated partner | POST /orders is called | an Order is created in state Captured with the same shape as EDI | Automated test | Integration | critical | Draft |
:::

####### <!--[RT]--> <a id="FRE-REQU-ORDER-CAPTURE/RT"></a> Traceability

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="FRE-REQU-ORDER-CAPTURE/RT/RETRAR"></a>RETRAR | RelatedScreens | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |

###### <!--[FRE-REQU-SYNC-PRICING]--> <a id="FRE-REQU-SYNC-PRICING"></a> FR-02 — Price orders synchronously at capture time

[Also in RSP FRE-REQU-SYNC-PRICING, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-SYNC-PRICING/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Pricing |

Description: Pricing must be computed synchronously during order processing and the resulting unit price snapshotted onto each order line, eliminating the nightly batch and making historical orders reproducible.

####### <!--[FREP]--> <a id="FRE-REQU-SYNC-PRICING/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | must |
| BusinessValue | high |
| Effort | M |
| RiskLevel | medium |

####### <!--[FREV]--> <a id="FRE-REQU-SYNC-PRICING/FREV"></a> Verification

| TomSpecField | Value |
| --- | --- |
| FitCriterion | Each confirmed line carries a unitPrice snapshot equal to the price list at pricing time. |

####### <!--[RAC]--> <a id="FRE-REQU-SYNC-PRICING/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-SYNC-PRICING/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-SYNC-PRICING/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-02-AC-1 — Price snapshotted onto line | an order with two lines | the order is priced | each line stores the resolved unit price as of the pricing timestamp | Automated test | Integration | critical | Draft |
:::

###### <!--[FRE-REQU-STOCK-RESERVATION]--> <a id="FRE-REQU-STOCK-RESERVATION"></a> FR-03 — Reserve stock before confirmation

[Also in RSP FRE-REQU-STOCK-RESERVATION, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-STOCK-RESERVATION/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Fulfilment |

Description: Before an order is confirmed the system must reserve stock for every line; insufficient stock places the affected line on Hold rather than failing the whole order.

####### <!--[FREP]--> <a id="FRE-REQU-STOCK-RESERVATION/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | must |
| BusinessValue | high |
| Effort | L |
| RiskLevel | high |

####### <!--[RAC]--> <a id="FRE-REQU-STOCK-RESERVATION/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-STOCK-RESERVATION/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-STOCK-RESERVATION/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-03-AC-1 — Stock reserved when available | an order whose lines all have sufficient stock on hand | the order is submitted for confirmation | every line reserves its quantity and the order is eligible to confirm | Automated test | Integration | critical | Draft |
| <a id="FRE-REQU-STOCK-RESERVATION/RAC/ACE-CRIT-2"></a>ACE-CRIT-2 | FR-03-AC-2 — Short line placed on Hold | an order with one line whose demand exceeds available stock | reservation runs before confirmation | only the short line is placed on Hold while the remaining lines reserve normally | Automated test | Integration | critical | Draft |
:::

###### <!--[FRE-REQU-CONFIRM-SLA]--> <a id="FRE-REQU-CONFIRM-SLA"></a> FR-04 — Confirm orders within five minutes

[Also in RSP FRE-REQU-CONFIRM-SLA, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-CONFIRM-SLA/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Order Lifecycle |

Description: An order that passes validation, pricing, and reservation must reach state Confirmed within five minutes of capture, with the confirmation communicated on the operations work list and the public tracking page.

####### <!--[FREP]--> <a id="FRE-REQU-CONFIRM-SLA/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | must |
| BusinessValue | high |
| Effort | M |
| RiskLevel | medium |

####### <!--[RAC]--> <a id="FRE-REQU-CONFIRM-SLA/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-CONFIRM-SLA/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-CONFIRM-SLA/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-04-AC-1 — Order confirmed within budget | a captured order that passes validation, pricing, and reservation | the lifecycle processes it under normal load | the order reaches state Confirmed within five minutes of capture | Automated test | Integration | critical | Draft |
| <a id="FRE-REQU-CONFIRM-SLA/RAC/ACE-CRIT-2"></a>ACE-CRIT-2 | FR-04-AC-2 — Confirmation surfaced to operations and tracking | an order that has just reached state Confirmed | the confirmation event is published | the order appears as Confirmed on the operations work list and the public tracking page | Automated test | Integration | critical | Draft |
:::

####### <!--[RT]--> <a id="FRE-REQU-CONFIRM-SLA/RT"></a> Traceability

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="FRE-REQU-CONFIRM-SLA/RT/RETRAR"></a>RETRAR | RelatedScreens | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |

###### <!--[FRE-REQU-AMEND-CANCEL]--> <a id="FRE-REQU-AMEND-CANCEL"></a> FR-05 — Amend or cancel an order before dispatch

[Also in RSP FRE-REQU-AMEND-CANCEL, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-AMEND-CANCEL/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Order Amendment |

Description: Until an order is dispatched, a clerk must be able to amend line quantities and cancel lines or the whole order; each amendment re-runs pricing and reservation for the affected lines and is fully audited.

####### <!--[FREP]--> <a id="FRE-REQU-AMEND-CANCEL/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | should |
| BusinessValue | medium |
| Effort | M |
| RiskLevel | medium |

####### <!--[RAC]--> <a id="FRE-REQU-AMEND-CANCEL/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-AMEND-CANCEL/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-AMEND-CANCEL/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-05-AC-1 — Amendment re-runs pricing and reservation | a confirmed order that has not yet dispatched | a clerk changes a line quantity | pricing and reservation re-run for the affected line and the change is written to the audit trail | Automated test | Integration | critical | Draft |
| <a id="FRE-REQU-AMEND-CANCEL/RAC/ACE-CRIT-2"></a>ACE-CRIT-2 | FR-05-AC-2 — Cancellation blocked after dispatch | an order that has already dispatched | a clerk attempts to cancel it | the cancellation is rejected and the rejection is recorded in the audit trail | Automated test | Integration | critical | Draft |
:::

####### <!--[RT]--> <a id="FRE-REQU-AMEND-CANCEL/RT"></a> Traceability

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="FRE-REQU-AMEND-CANCEL/RT/RETRAR"></a>RETRAR | RelatedScreens | [SCREN-ITEM-SCR-02](#SCREN-ITEM-SCR-02) |

###### <!--[FRE-REQU-HOLD-RELEASE]--> <a id="FRE-REQU-HOLD-RELEASE"></a> FR-06 — Release a manual hold

[Also in RSP FRE-REQU-HOLD-RELEASE, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[FRED]--> <a id="FRE-REQU-HOLD-RELEASE/FRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| RequirementType | Functional |
| Category | Exception Handling |

Description: An Order Supervisor must be able to review an order on Hold and release it back into the lifecycle, recording a reason that is attached to the audit trail.

####### <!--[FREP]--> <a id="FRE-REQU-HOLD-RELEASE/FREP"></a> Priority

| TomSpecField | Value |
| --- | --- |
| Priority | must |
| BusinessValue | high |
| Effort | S |
| RiskLevel | low |

####### <!--[RAC]--> <a id="FRE-REQU-HOLD-RELEASE/RAC"></a> Acceptance Criteria

######## <!--[ACE-CRIT-LST]--> <a id="FRE-REQU-HOLD-RELEASE/RAC/ACE-CRIT-LST"></a> Criteria

::: {.records}
| Id | Title | Given | When | Then | VerificationMethod | TestType | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <a id="FRE-REQU-HOLD-RELEASE/RAC/ACE-CRIT-1"></a>ACE-CRIT-1 | FR-06-AC-1 — Supervisor releases hold | an order in state Hold | a supervisor releases it with a reason | the order resumes at the transition that placed it on Hold and the reason is audited | Automated test | Integration | critical | Draft |
:::

####### <!--[RT]--> <a id="FRE-REQU-HOLD-RELEASE/RT"></a> Traceability

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="FRE-REQU-HOLD-RELEASE/RT/RETRAR"></a>RETRAR | RelatedScreens | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01), [SCREN-ITEM-SCR-02](#SCREN-ITEM-SCR-02) |

#### <!--[TR1]--> <a id="TR1"></a> Technical Requirements

[Also in RSP TR1, held there]{.linked}

##### <!--[TERQ-REQU-LST]--> <a id="TERQ-REQU-LST"></a> Requirements

###### <!--[TERQ-REQU-CONFIRM-LATENCY]--> <a id="TERQ-REQU-CONFIRM-LATENCY"></a> TR-01 — Confirmation latency budget

[Also in RSP TERQ-REQU-CONFIRM-LATENCY, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[TRED]--> <a id="TERQ-REQU-CONFIRM-LATENCY/TRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | Performance |
| Subcategory | Latency |
| Rationale | Sub-30s p95 keeps the five-minute business promise safe under 3x peak. |

Description: The 95th-percentile order-confirmation latency must stay within budget under peak load.

Source: Operations SLA

####### <!--[TREM]--> <a id="TERQ-REQU-CONFIRM-LATENCY/TREM"></a> Measurement

| TomSpecField | Value |
| --- | --- |
| Metric | p95 capture-to-confirmation latency |
| CurrentValue | 4.2h (legacy) |
| TargetValue | < 30s |
| MeasurementMethod | Distributed tracing over the confirmation span |
| MeasurementEnvironment | Load test at 3x peak-hour volume |
| MeasurementFrequency | Per release + continuous in production |

###### <!--[TERQ-REQU-CAPTURE-AVAILABILITY]--> <a id="TERQ-REQU-CAPTURE-AVAILABILITY"></a> TR-02 — Capture API availability

[Also in RSP TERQ-REQU-CAPTURE-AVAILABILITY, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[TRED]--> <a id="TERQ-REQU-CAPTURE-AVAILABILITY/TRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | Reliability |
| Subcategory | Availability |
| Rationale | Marketplace partners depend on the capture API being continuously reachable. |

Description: The order-capture API must meet a 99.9% monthly availability target.

Source: Partner integration agreement

####### <!--[TREM]--> <a id="TERQ-REQU-CAPTURE-AVAILABILITY/TREM"></a> Measurement

| TomSpecField | Value |
| --- | --- |
| Metric | Monthly capture-API availability |

TargetValue: >= 99.9%

| TomSpecField | Value |
| --- | --- |
| MeasurementMethod | Synthetic probes + gateway success-rate metrics |
| MeasurementFrequency | Monthly |

###### <!--[TERQ-REQU-EVENT-SOURCED]--> <a id="TERQ-REQU-EVENT-SOURCED"></a> TR-03 — Event-sourced order service

[Also in RSP TERQ-REQU-EVENT-SOURCED, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| Status | approved |

####### <!--[TRED]--> <a id="TERQ-REQU-EVENT-SOURCED/TRED"></a> Details

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | Architecture |
| Subcategory | Persistence |
| Rationale | Reproducible history and rebuildable projections are core to auditability. |

Description: The order service must be event-sourced: the append-only event log is the system of record and all read models are projections rebuildable from the log.

Source: Enterprise Architecture Board

#### <!--[SR1]--> <a id="SR1"></a> Security Requirements

[Also in RSP SR1, held there]{.linked}

##### <!--[SECRQ-REQU-LST]--> <a id="SECRQ-REQU-LST"></a> Requirements

###### <!--[SECRQ-REQU-RBAC]--> <a id="SECRQ-REQU-RBAC"></a> SR-01 — Role-based access control

[Also in RSP SECRQ-REQU-RBAC, held there]{.linked}

Description: Access is governed by the roles Order Clerk, Order Supervisor, Pricing Admin, and Integration (machine) accounts scoped to specific channels; every state transition is attributed to an authenticated principal.

####### <!--[SEREENCL]--> <a id="SECRQ-REQU-RBAC/SEREENCL"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | Access Control |
| Subcategory | Authorization |
| Rationale | Least privilege across human and machine actors. |
| ThreatMitigated | Unauthorized order manipulation |
| DataClassification | Internal |

Source: Security chapter

####### <!--[SEREENCO]--> <a id="SECRQ-REQU-RBAC/SEREENCO"></a> Compliance

| TomSpecField | Value |
| --- | --- |
| OwaspCategory | A01:2021 Broken Access Control |
| NistControl | AC-6 |
| ComplianceReference | Corporate IAM policy v3 |

###### <!--[SECRQ-REQU-PII-AT-REST]--> <a id="SECRQ-REQU-PII-AT-REST"></a> SR-02 — Encrypt customer PII at rest

[Also in RSP SECRQ-REQU-PII-AT-REST, held there]{.linked}

Description: All customer personally identifiable information must be encrypted at rest.

####### <!--[SEREENCL]--> <a id="SECRQ-REQU-PII-AT-REST/SEREENCL"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | Data Protection |
| Subcategory | Encryption |
| Rationale | GDPR obligations on customer records with a 7-year retention. |
| ThreatMitigated | PII disclosure from storage compromise |
| DataClassification | Confidential |

Source: Data Protection Officer

####### <!--[SEREENCO]--> <a id="SECRQ-REQU-PII-AT-REST/SEREENCO"></a> Compliance

| TomSpecField | Value |
| --- | --- |
| NistControl | SC-28 |
| ComplianceReference | GDPR Art. 32 |

###### <!--[SECRQ-REQU-OAUTH2-PARTNERS]--> <a id="SECRQ-REQU-OAUTH2-PARTNERS"></a> SR-03 — OAuth2 client credentials on the public API

[Also in RSP SECRQ-REQU-OAUTH2-PARTNERS, held there]{.linked}

Description: The public order API must authenticate partners with OAuth2 client-credentials tokens and enforce per-partner rate limits at the gateway.

####### <!--[SEREENCL]--> <a id="SECRQ-REQU-OAUTH2-PARTNERS/SEREENCL"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Priority | critical |
| Category | API Security |
| Subcategory | Authentication |
| Rationale | Machine-to-machine partner access without shared secrets in code. |
| ThreatMitigated | Credential replay and partner impersonation |
| DataClassification | Internal |

Source: Security chapter

####### <!--[SEREENCO]--> <a id="SECRQ-REQU-OAUTH2-PARTNERS/SEREENCO"></a> Compliance

| TomSpecField | Value |
| --- | --- |
| OwaspCategory | API2:2023 Broken Authentication |
| NistControl | IA-5 |

#### <!--[OR]--> <a id="OR"></a> Organizational Requirements

[Also in RSP OR, held there]{.linked}

##### <!--[ORRQ-REQU-LST]--> <a id="ORRQ-REQU-LST"></a> Requirements

###### <!--[ORRQ-REQU-TRAIN-OPS-DESK]--> <a id="ORRQ-REQU-TRAIN-OPS-DESK"></a> OR-01 — Train the operations desk on MOM

[Also in RSP ORRQ-REQU-TRAIN-OPS-DESK, held there]{.linked}

Description: Before cutover the order-operations desk must be trained to run the full order lifecycle on MOM alone, including hold release and amendments.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="ORRQ-REQU-TRAIN-OPS-DESK/OREI"></a>OREI | ImpactedGroups | Order Operations desk |
|  | ImpactedUserCount | 25 |
|  | ChangeType | Process + tooling |
|  | ChangeComplexity | medium |
|  | Resistance | low |

###### <!--[ORRQ-REQU-PARALLEL-RUN-STAFFING]--> <a id="ORRQ-REQU-PARALLEL-RUN-STAFFING"></a> OR-02 — Staff the parallel run

[Also in RSP ORRQ-REQU-PARALLEL-RUN-STAFFING, held there]{.linked}

Description: The two-week parallel run against OrderDesk requires staffing to reconcile both systems daily until the < 0.1% variance gate passes.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="ORRQ-REQU-PARALLEL-RUN-STAFFING/OREI"></a>OREI | ImpactedGroups | Order Operations, Finance |
|  | ImpactedUserCount | 30 |
|  | ChangeType | Temporary dual-running |
|  | ChangeComplexity | medium |
|  | Resistance | medium |

#### <!--[REQCOV]--> <a id="REQCOV"></a> Requirement Coverage

[Also in RSP REQCOV, held there]{.linked}

::: {.derived label="Generated from each requirement's test cases; edit them there"}
| Requirement | Covered | By |
| --- | --- | --- |
| [FRE-REQU-ORDER-CAPTURE](#FRE-REQU-ORDER-CAPTURE) | no |  |
| [FRE-REQU-SYNC-PRICING](#FRE-REQU-SYNC-PRICING) | no |  |
| [FRE-REQU-STOCK-RESERVATION](#FRE-REQU-STOCK-RESERVATION) | no |  |
| [FRE-REQU-CONFIRM-SLA](#FRE-REQU-CONFIRM-SLA) | no |  |
| [FRE-REQU-AMEND-CANCEL](#FRE-REQU-AMEND-CANCEL) | no |  |
| [FRE-REQU-HOLD-RELEASE](#FRE-REQU-HOLD-RELEASE) | no |  |
| [TERQ-REQU-CONFIRM-LATENCY](#TERQ-REQU-CONFIRM-LATENCY) | no |  |
| [TERQ-REQU-CAPTURE-AVAILABILITY](#TERQ-REQU-CAPTURE-AVAILABILITY) | no |  |
| [TERQ-REQU-EVENT-SOURCED](#TERQ-REQU-EVENT-SOURCED) | no |  |
| [SECRQ-REQU-RBAC](#SECRQ-REQU-RBAC) | no |  |
| [SECRQ-REQU-PII-AT-REST](#SECRQ-REQU-PII-AT-REST) | no |  |
| [SECRQ-REQU-OAUTH2-PARTNERS](#SECRQ-REQU-OAUTH2-PARTNERS) | no |  |
| [ORRQ-REQU-TRAIN-OPS-DESK](#ORRQ-REQU-TRAIN-OPS-DESK) | no |  |
| [ORRQ-REQU-PARALLEL-RUN-STAFFING](#ORRQ-REQU-PARALLEL-RUN-STAFFING) | no |  |
:::

## <!--[GLAB]--> <a id="GLAB"></a> Glossary And Abbreviations

- **MOM** — Meridian Order Management.
- **Line** — a single product/quantity within an order.
- **Hold** — a state in which an order awaits manual review.
- **Fulfilment window** — the committed dispatch date range communicated to
  the customer.
- **EDI** — the wholesale electronic data interchange channel.

## <!--[STKG]--> <a id="STKG"></a> Stakeholders And Governance

- Sponsor: VP Operations
- Product owner: Head of Order Operations
- Key stakeholder groups: wholesale account managers, e-commerce
  merchandising, warehouse operations, finance, and the external marketplace
  partners

Governance runs through a fortnightly steering board; architectural decisions
are recorded as ADRs owned by the Enterprise Architecture Board.

## <!--[CULA]--> <a id="CULA"></a> Current Landscape

Today, order entry is manual and channel-specific. Wholesale orders arrive by
EDI and are re-keyed into OrderDesk; e-commerce orders drop into a queue that a
clerk clears twice a day.

Pricing is recomputed nightly, so intraday price changes are invisible until
the next morning. There is no single source of truth for order status — staff
reconcile three systems by phone.

### <!--[CUOPME-OPER-LST]--> <a id="CUOPME-OPER-LST"></a> Operational Metrics

#### <!--[CUOPME-OPER-1]--> <a id="CUOPME-OPER-1"></a> Current Operational Metric 1

[Also in CLA CUOPME-OPER-1, held there]{.linked}

Median order-to-confirmation time: 4.2 hours (wholesale), 9 hours (e-commerce).

#### <!--[CUOPME-OPER-2]--> <a id="CUOPME-OPER-2"></a> Current Operational Metric 2

[Also in CLA CUOPME-OPER-2, held there]{.linked}

Nightly batch window: 2h10m, during which no orders can be confirmed.

#### <!--[CUOPME-OPER-3]--> <a id="CUOPME-OPER-3"></a> Current Operational Metric 3

[Also in CLA CUOPME-OPER-3, held there]{.linked}

Manual price-override rate: 11% of wholesale lines, indicating pricing drift.

#### <!--[CUOPME-OPER-4]--> <a id="CUOPME-OPER-4"></a> Current Operational Metric 4

[Also in CLA CUOPME-OPER-4, held there]{.linked}

Order-status enquiry calls: ~340/week to the operations desk.

## <!--[ACDP]--> <a id="ACDP"></a> Assumptions Constraints Dependencies

- **Assumption** — the finance ERP order-posting interface remains stable for
  the programme's duration.
- **Constraint** — the platform runs in the corporate AWS eu-central-1 landing
  zone and uses only the approved managed-database catalogue.
- **Dependency** — the warehouse team delivers the new dispatch-event webhook
  by the end of increment 2.

## <!--[TOMC]--> <a id="TOMC"></a> Target Operating Model Concept

Orders flow through a single event-driven pipeline:

Captured -> Validated -> Priced -> Reserved -> Confirmed -> Fulfilled -> Closed

An orthogonal Hold sub-state covers manual review. Every transition emits a
domain event; operations staff work from one queue view filtered by state.
Pricing becomes a synchronous call, eliminating the batch window.

### <!--[PSAAI]--> <a id="PSAAI"></a> Process Steps And Actor Interactions

#### <!--[ACOV]--> <a id="ACOV"></a> Actor Overview

[Also in ISC ACOV, held there]{.linked}

##### <!--[ACOVNA]--> <a id="ACOVNA"></a> Overview

[Derived from [ACEN-ACTO-LST](#ACEN-ACTO-LST): totalActorCount, humanActorCount, systemActorCount, externalActorCount]{.linked}

| TomSpecField | Value |
| --- | --- |
| TotalActorCount | 4 |
| HumanActorCount | 3 |
| SystemActorCount | 1 |
| ExternalActorCount | 0 |

##### <!--[ACEN-ACTO-LST]--> <a id="ACEN-ACTO-LST"></a> Actors

###### <!--[ACEN-ACTO-1]--> <a id="ACEN-ACTO-1"></a> ACT-01 Order Clerk

[Also in ISC ACEN-ACTO-1, held there]{.linked}

####### <!--[ACID]--> <a id="ACEN-ACTO-1/ACID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| ActorType | Human |
| ActorKind | human |
| Category | Primary |
| OrganizationalUnit | Order Operations |
| EstimatedCount | 25 |
| GeographicDistribution | Single distribution centre |

Description: Clears the order work list, amends lines, and cancels orders before dispatch.

###### <!--[ACEN-ACTO-2]--> <a id="ACEN-ACTO-2"></a> ACT-02 Order Supervisor

[Also in ISC ACEN-ACTO-2, held there]{.linked}

####### <!--[ACID]--> <a id="ACEN-ACTO-2/ACID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| ActorType | Human |
| ActorKind | human |
| Category | Primary |
| OrganizationalUnit | Order Operations |
| EstimatedCount | 4 |
| GeographicDistribution | Single distribution centre |

Description: Reviews orders on Hold and releases them back into the lifecycle.

###### <!--[ACEN-ACTO-3]--> <a id="ACEN-ACTO-3"></a> ACT-03 Pricing Admin

[Also in ISC ACEN-ACTO-3, held there]{.linked}

####### <!--[ACID]--> <a id="ACEN-ACTO-3/ACID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| ActorType | Human |
| ActorKind | human |
| Category | Supporting |
| OrganizationalUnit | Commercial |
| EstimatedCount | 3 |
| GeographicDistribution | Single distribution centre |

Description: Maintains the price lists that the synchronous pricing step consumes.

###### <!--[ACEN-ACTO-4]--> <a id="ACEN-ACTO-4"></a> ACT-04 EDI Integration Account

[Also in ISC ACEN-ACTO-4, held there]{.linked}

####### <!--[ACID]--> <a id="ACEN-ACTO-4/ACID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| ActorType | System |
| ActorKind | internalSystem |
| Category | Primary |
| OrganizationalUnit | Integration |
| EstimatedCount | 1 |
| GeographicDistribution | Single distribution centre |

Description: Machine account through which the wholesale EDI adapter submits orders.

#### <!--[INCA]--> <a id="INCA"></a> Interaction Catalog

[Also in ISC INCA, held there]{.linked}

##### <!--[INEN-INTE-LST]--> <a id="INEN-INTE-LST"></a> Interactions

###### <!--[INEN-INTE-UC-01]--> <a id="INEN-INTE-UC-01"></a> Interaction 1

[Also in ISC INEN-INTE-UC-01, held there]{.linked}

####### <!--[INID]--> <a id="INEN-INTE-UC-01/INID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| UseCaseName | Capture Wholesale Order (EDI) |
| BriefDescription | A wholesale EDI purchase order is captured, validated, priced, reserved, and confirmed. |
| FullDescription | The EDI adapter submits a translated purchase order to the capture command API. The system validates the customer and lines, prices each line synchronously, reserves stock, and confirms the order — emitting a domain event at every transition so the work list and public tracking page stay current. |
| PrimaryActor | ACT-04 EDI Integration Account |
| SupportingActors | ACT-01 Order Clerk |
| GoalLevel | User goal |
| DesignScope | System |

####### <!--[PRANTR-PREC-LST]--> <a id="INEN-INTE-UC-01/PRANTR-PREC-LST"></a> Preconditions

######## <!--[PRANTR-PREC-1]--> <a id="INEN-INTE-UC-01/PRANTR-PREC-1"></a> Preconditions And Triggers 1

| TomSpecField | Value |
| --- | --- |
| Trigger | An EDI 850 purchase order arrives at the wholesale adapter. |
| TriggerType | External |
| TriggerSource | EDI gateway |
| TriggerData | EDI 850 document |

Precondition: The submitting Integration account is authenticated and scoped to the wholesale channel.

####### <!--[POANGU-POST-LST]--> <a id="INEN-INTE-UC-01/POANGU-POST-LST"></a> Postconditions

######## <!--[POANGU-POST-1]--> <a id="INEN-INTE-UC-01/POANGU-POST-1"></a> Postconditions And Guarantees 1

| TomSpecField | Value |
| --- | --- |
| MinimalGuarantees | Either an Order exists in a well-defined state or the submission is rejected with a reason; no partial order is persisted. |
| DataPostcondition | Order and OrderLine rows persisted; reservation recorded against Product stock. |

SuccessGuarantees: The Order is in state Confirmed with priced, reserved lines and a full event history.

####### <!--[MASUSC]--> <a id="INEN-INTE-UC-01/MASUSC"></a> Main Scenario

[Derived from [MNSST-STEP-LST](#INEN-INTE-UC-01/MASUSC/MNSST-STEP-LST): stepCount]{.linked}

######## <!--[MNSST-STEP-LST]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-LST"></a> Steps

######### <!--[MNSST-STEP-1]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-1"></a> Main Scenario Step 1

| TomSpecField | Value |
| --- | --- |
| StepNumber | 1 |
| ActorAction | EDI adapter submits the translated order to the capture API. |
| SystemResponse | System creates the Order in state Captured and emits OrderCaptured. |
| DataInvolved | Order, OrderLine |
| UiElementUsed | — |

######### <!--[MNSST-STEP-2]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-2"></a> Main Scenario Step 2

| TomSpecField | Value |
| --- | --- |
| StepNumber | 2 |
| ActorAction | System validates customer credit and line stock references. |
| SystemResponse | Order moves to Validated; invalid references are flagged per line. |
| DataInvolved | Customer, Product |

BusinessRuleApplied: Credit limit not exceeded

######### <!--[MNSST-STEP-3]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-3"></a> Main Scenario Step 3

| TomSpecField | Value |
| --- | --- |
| StepNumber | 3 |
| ActorAction | System prices each line against the active price list. |
| SystemResponse | Unit price is snapshotted onto each line; Order moves to Priced. |
| DataInvolved | PriceList, OrderLine |

BusinessRuleApplied: FR-02 price snapshot

######### <!--[MNSST-STEP-4]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-4"></a> Main Scenario Step 4

| TomSpecField | Value |
| --- | --- |
| StepNumber | 4 |
| ActorAction | System reserves stock for every line. |
| SystemResponse | Reservations recorded; Order moves to Reserved. |
| DataInvolved | Product |

BusinessRuleApplied: FR-03 reserve before confirm

######### <!--[MNSST-STEP-5]--> <a id="INEN-INTE-UC-01/MASUSC/MNSST-STEP-5"></a> Main Scenario Step 5

| TomSpecField | Value |
| --- | --- |
| StepNumber | 5 |
| ActorAction | System confirms the order. |
| SystemResponse | Order moves to Confirmed within five minutes and appears on the work list. |
| DataInvolved | Order |

BusinessRuleApplied: FR-04 five-minute confirmation

####### <!--[USCAEX]--> <a id="INEN-INTE-UC-01/USCAEX"></a> Extensions

[Derived from [EXTEN-EXTE-LST](#INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-LST): extensionCount]{.linked}

######## <!--[EXTEN-EXTE-LST]--> <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-LST"></a> Extensions

######### <!--[EXTEN-EXTE-1]--> <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-1"></a> 2a Credit limit exceeded

| TomSpecField | Value |
| --- | --- |
| ReturnKind | resumeAtStep |
| BranchPoint | [MNSST-STEP-2](#MNSST-STEP-2) |
| Condition | Customer credit limit would be exceeded |
| ExtensionType | Exception |
| Outcome | Order is placed on Hold for supervisor review (see UC-02). |
| Severity | High |

Description: Validation detects the order exceeds the customer credit limit.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-1/EXTEN-RESU"></a>EXTEN-RESU | ResumeStep | [MNSST-STEP-3](#MNSST-STEP-3) |
| <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-1/EXTST-STEP-1"></a>EXTST-STEP-LST / EXTST-STEP-1 | StepNumber | 2a.1 |
|  | Action | System places the Order on Hold and emits OrderHeld. |
|  | Response | Order appears in the Hold filter of the work list with reason "Credit exceeded". |

######### <!--[EXTEN-EXTE-2]--> <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-2"></a> 4a Insufficient stock

| TomSpecField | Value |
| --- | --- |
| ReturnKind | resumeAtStep |
| BranchPoint | [MNSST-STEP-4](#MNSST-STEP-4) |
| Condition | Insufficient stock for one or more lines |
| ExtensionType | Exception |
| Outcome | The affected line is placed on Hold; other lines proceed. |
| Severity | Medium |

Description: Reservation cannot be fully satisfied for a line.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-2/EXTEN-RESU"></a>EXTEN-RESU | ResumeStep | [MNSST-STEP-5](#MNSST-STEP-5) |
| <a id="INEN-INTE-UC-01/USCAEX/EXTEN-EXTE-2/EXTST-STEP-1"></a>EXTST-STEP-LST / EXTST-STEP-1 | StepNumber | 4a.1 |
|  | Action | System holds the unsatisfiable line and reserves the rest. |
|  | Response | The order is partially reserved; the held line is flagged for follow-up. |

###### <!--[INEN-INTE-UC-02]--> <a id="INEN-INTE-UC-02"></a> Interaction 2

[Also in ISC INEN-INTE-UC-02, held there]{.linked}

####### <!--[INID]--> <a id="INEN-INTE-UC-02/INID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| UseCaseName | Release Order Hold |
| BriefDescription | A supervisor reviews an order on Hold and releases it back into the lifecycle. |
| FullDescription | A supervisor opens an order on Hold from the work list, reviews the hold reason, and either releases it — resuming the lifecycle at the transition that placed it on Hold — or cancels it, recording a reason in both cases. |
| PrimaryActor | ACT-02 Order Supervisor |
| GoalLevel | User goal |
| DesignScope | System |

####### <!--[PRANTR-PREC-LST]--> <a id="INEN-INTE-UC-02/PRANTR-PREC-LST"></a> Preconditions

######## <!--[PRANTR-PREC-1]--> <a id="INEN-INTE-UC-02/PRANTR-PREC-1"></a> Preconditions And Triggers 1

| TomSpecField | Value |
| --- | --- |
| Trigger | Supervisor selects a held order from the work list. |
| TriggerType | User |
| TriggerSource | Order Work List screen |

Precondition: An order exists in state Hold and the actor holds the Order Supervisor role.

####### <!--[POANGU-POST-LST]--> <a id="INEN-INTE-UC-02/POANGU-POST-LST"></a> Postconditions

######## <!--[POANGU-POST-1]--> <a id="INEN-INTE-UC-02/POANGU-POST-1"></a> Postconditions And Guarantees 1

| TomSpecField | Value |
| --- | --- |
| AuditTrail | Release attributed to the supervisor principal with timestamp and reason. |

SuccessGuarantees: The order resumes at the transition that placed it on Hold, with the release reason audited.

####### <!--[MASUSC]--> <a id="INEN-INTE-UC-02/MASUSC"></a> Main Scenario

[Derived from [MNSST-STEP-LST](#INEN-INTE-UC-02/MASUSC/MNSST-STEP-LST): stepCount]{.linked}

######## <!--[MNSST-STEP-LST]--> <a id="INEN-INTE-UC-02/MASUSC/MNSST-STEP-LST"></a> Steps

######### <!--[MNSST-STEP-1]--> <a id="INEN-INTE-UC-02/MASUSC/MNSST-STEP-1"></a> Main Scenario Step 1

| TomSpecField | Value |
| --- | --- |
| StepNumber | 1 |
| ActorAction | Supervisor opens the held order and reviews the reason. |
| SystemResponse | System shows the lifecycle timeline and the hold reason. |
| DataInvolved | Order |
| UiElementUsed | Order Detail timeline |

######### <!--[MNSST-STEP-2]--> <a id="INEN-INTE-UC-02/MASUSC/MNSST-STEP-2"></a> Main Scenario Step 2

| TomSpecField | Value |
| --- | --- |
| StepNumber | 2 |
| ActorAction | Supervisor releases the order with a reason. |
| SystemResponse | System resumes the lifecycle and emits OrderHoldReleased. |
| DataInvolved | Order |

BusinessRuleApplied: FR-06 hold release

###### <!--[INEN-INTE-UC-03]--> <a id="INEN-INTE-UC-03"></a> Interaction 3

[Also in ISC INEN-INTE-UC-03, held there]{.linked}

####### <!--[INID]--> <a id="INEN-INTE-UC-03/INID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| UseCaseName | Amend Order Line Before Dispatch |
| BriefDescription | A clerk changes a line quantity before dispatch, re-running pricing and reservation. |
| FullDescription | A clerk edits the quantity of a line on a not-yet-dispatched order. The system re-prices and re-reserves only the affected line and records the amendment on the audit trail. |
| PrimaryActor | ACT-01 Order Clerk |
| GoalLevel | User goal |
| DesignScope | System |

####### <!--[PRANTR-PREC-LST]--> <a id="INEN-INTE-UC-03/PRANTR-PREC-LST"></a> Preconditions

######## <!--[PRANTR-PREC-1]--> <a id="INEN-INTE-UC-03/PRANTR-PREC-1"></a> Preconditions And Triggers 1

| TomSpecField | Value |
| --- | --- |
| Trigger | Clerk edits a line quantity on the Order Detail screen. |
| TriggerType | User |
| TriggerSource | Order Detail screen |

Precondition: The order is not yet dispatched and the actor holds the Order Clerk role.

####### <!--[POANGU-POST-LST]--> <a id="INEN-INTE-UC-03/POANGU-POST-LST"></a> Postconditions

######## <!--[POANGU-POST-1]--> <a id="INEN-INTE-UC-03/POANGU-POST-1"></a> Postconditions And Guarantees 1

| TomSpecField | Value |
| --- | --- |
| DataPostcondition | OrderLine updated; prior values retained in the event history. |

SuccessGuarantees: The amended line carries a fresh price snapshot and reservation; the amendment is audited.

####### <!--[MASUSC]--> <a id="INEN-INTE-UC-03/MASUSC"></a> Main Scenario

[Derived from [MNSST-STEP-LST](#INEN-INTE-UC-03/MASUSC/MNSST-STEP-LST): stepCount]{.linked}

######## <!--[MNSST-STEP-LST]--> <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-LST"></a> Steps

######### <!--[MNSST-STEP-1]--> <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1"></a> Main Scenario Step 1

| TomSpecField | Value |
| --- | --- |
| StepNumber | 1 |
| ActorAction | Clerk changes the quantity of a line and saves. |
| SystemResponse | System validates the new quantity and re-prices the line. |
| ServerOperation | amendOrderLine |
| DataInvolved | OrderLine, PriceList |

BusinessRuleApplied: FR-05 amend before dispatch

########## <!--[SVCST-STEP-LST]--> <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1/SVCST-STEP-LST"></a> Server Call Steps

::: {.records}
| Id | Title | Role | SystemAction | Condition |
| --- | --- | --- | --- | --- |
| <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1/SVCST-STEP-1"></a>SVCST-STEP-1 | Stage the core fields | assembleRequest | Puts the line id, the new quantity and the order version onto the amendment command. |  |
| <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1/SVCST-STEP-2"></a>SVCST-STEP-2 | Attach the justification | assembleRequest | Adds the clerk's justification note to the command. | Only when the clerk entered a justification |
| <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1/SVCST-STEP-3"></a>SVCST-STEP-3 | Apply the price snapshot | handleResponse | Applies the returned price snapshot and reservation state to the open line. |  |
| <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-1/SVCST-STEP-4"></a>SVCST-STEP-4 | Surface the rejection | handleError | Leaves the line at its stored quantity and shows screen.order.amend.error beside the field. |  |
:::

######### <!--[MNSST-STEP-2]--> <a id="INEN-INTE-UC-03/MASUSC/MNSST-STEP-2"></a> Main Scenario Step 2

| TomSpecField | Value |
| --- | --- |
| StepNumber | 2 |
| ActorAction | System re-reserves stock for the amended line. |
| SystemResponse | Reservation is adjusted; the order returns to Confirmed if fully satisfied. |
| DataInvolved | Product |

BusinessRuleApplied: FR-03 reserve before confirm

#### <!--[KESC]--> <a id="KESC"></a> Key Scenarios

[Also in ISC KESC, held there]{.linked}

##### <!--[SCNRY-SCEN-LST]--> <a id="SCNRY-SCEN-LST"></a> Scenarios

###### <!--[SCNRY-SCEN-1]--> <a id="SCNRY-SCEN-1"></a> SCN-01 Happy-path wholesale order, capture to fulfilment

[Also in ISC SCNRY-SCEN-1, held there]{.linked}

####### <!--[SCID]--> <a id="SCNRY-SCEN-1/SCID"></a> Identification

| TomSpecField | Value |
| --- | --- |
| ScenarioType | End-to-end |
| Description | A clean wholesale order flows from EDI capture through to fulfilment with no holds. |
| BusinessGoal | Confirm and fulfil a wholesale order without manual intervention. |
| PrimaryActor | ACT-04 EDI Integration Account |
| SupportingActors | ACT-01 Order Clerk |
| Priority | high |
| Complexity | Medium |

####### <!--[SCNST-STEP-LST]--> <a id="SCNRY-SCEN-1/SCNST-STEP-LST"></a> Steps

######## <!--[SCNST-STEP-1]--> <a id="SCNRY-SCEN-1/SCNST-STEP-1"></a> Scenario Step 1

| TomSpecField | Value |
| --- | --- |
| StepNumber | 1 |
| Actor | ACT-04 EDI Integration Account |
| Action | Submits a two-line wholesale order. |
| SystemResponse | Order captured, validated, priced, reserved, and confirmed within five minutes. |

######## <!--[SCNST-STEP-2]--> <a id="SCNRY-SCEN-1/SCNST-STEP-2"></a> Scenario Step 2

| TomSpecField | Value |
| --- | --- |
| StepNumber | 2 |
| Actor | ACT-01 Order Clerk |
| Action | Observes the confirmed order on the work list. |
| SystemResponse | Order shows state Confirmed with both lines priced and reserved. |
| ServerOperation | fetchOrderWorkList |

######### <!--[SVCST-STEP-LST]--> <a id="SCNRY-SCEN-1/SCNST-STEP-2/SVCST-STEP-LST"></a> Server Call Steps

::: {.records}
| Id | Title | Role | SystemAction |
| --- | --- | --- | --- |
| <a id="SCNRY-SCEN-1/SCNST-STEP-2/SVCST-STEP-1"></a>SVCST-STEP-1 | Render the work list page | handleResponse | Renders the returned page of work-list rows into the order table. |
:::

######## <!--[SCNST-STEP-3]--> <a id="SCNRY-SCEN-1/SCNST-STEP-3"></a> Scenario Step 3

| TomSpecField | Value |
| --- | --- |
| StepNumber | 3 |
| Actor | System |
| Action | Receives the warehouse dispatch webhook. |
| SystemResponse | Order moves to Fulfilled and the public tracking page updates. |

#### <!--[USCATR]--> <a id="USCATR"></a> Use Case Traceability

[Also in ISC USCATR, held there]{.linked}

::: {.derived label="Generated from each use case's traceability; edit it there"}
| Use case | Process | Requirements | Tests |
| --- | --- | --- | --- |
| [INEN-INTE-UC-01](#INEN-INTE-UC-01) |  |  |  |
| [INEN-INTE-UC-02](#INEN-INTE-UC-02) |  |  |  |
| [INEN-INTE-UC-03](#INEN-INTE-UC-03) |  |  |  |
:::

## <!--[INDM]--> <a id="INDM"></a> Information And Data Model

Core aggregates: Order (with Lines), Customer, Product, PriceList, and
FulfilmentPlan.

Orders reference Customers and Products by stable IDs; prices are snapshotted
onto each Line at pricing time so historical orders remain reproducible. The
event log is the system of record; read models are projections.

### <!--[DATMD]--> <a id="DATMD"></a> Data Model

The relational core of MOM.

Order is the aggregate root; each Order owns its OrderLines and references a
Customer and, per line, a Product. Prices are snapshotted onto lines so
historical orders remain reproducible.

#### <!--[DAENT-ENTI-LST]--> <a id="DAENT-ENTI-LST"></a> Entities

##### <!--[DAENT-ENTI-1]--> <a id="DAENT-ENTI-1"></a> Data Entity 1

[Also in IFM DAENT-ENTI-1, held there]{.linked}

###### <!--[DAENT-IDEN]--> <a id="DAENT-ENTI-1/DAENT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| EntityName | Order |
| TableName | mom_order |
| EntityAlias | ORD |
| EntityStereoType | Entity |

Description: A customer order captured from EDI or REST and driven through the lifecycle. Realizes FR-01, FR-04, FR-05, FR-06.

###### <!--[DAENT-CLAS]--> <a id="DAENT-ENTI-1/DAENT-CLAS"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Category | Transactional |
| BoundedContext | Ordering |
| AggregateRoot | Order |
| OwningDomain | Order Management |
| DataOwner | Head of Order Operations |
| SourceSystem | MOM |

###### <!--[DAATT-ATTR-LST]--> <a id="DAENT-ENTI-1/DAATT-ATTR-LST"></a> Attributes

####### <!--[DAATT-ATTR-1]--> <a id="DAENT-ENTI-1/DAATT-ATTR-1"></a> orderId

[Also in IFM DAATT-ATTR-1, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-1/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | order_id |

Description: Stable order identifier.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-1/DAATT-ATTR-1/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-1/DAATT-ATTR-1/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-2]--> <a id="DAENT-ENTI-1/DAATT-ATTR-2"></a> customerId

[Also in IFM DAATT-ATTR-2, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-2/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | customer_id |

Description: Reference to the ordering customer.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-1/DAATT-ATTR-2/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-1/DAATT-ATTR-2/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-3]--> <a id="DAENT-ENTI-1/DAATT-ATTR-3"></a> channel

[Also in IFM DAATT-ATTR-3, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-3/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | channel |

Description: Capture channel: EDI or REST.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-1/DAATT-ATTR-3/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | enumeration |
| PhysicalType | varchar(8) |

######## <!--[DAATT-DTEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-3/DAATT-DTEN"></a> Enumeration Type Options

| TomSpecField | Value |
| --- | --- |
| DomainEnum | OrderChannel |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-1/DAATT-ATTR-3/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-4]--> <a id="DAENT-ENTI-1/DAATT-ATTR-4"></a> status

[Also in IFM DAATT-ATTR-4, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-4/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | status |

Description: Lifecycle state (Captured..Closed, with Hold).

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-1/DAATT-ATTR-4/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | enumeration |
| PhysicalType | varchar(16) |

######## <!--[DAATT-DTEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-4/DAATT-DTEN"></a> Enumeration Type Options

| TomSpecField | Value |
| --- | --- |
| DomainEnum | OrderStatus |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-1/DAATT-ATTR-4/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-5]--> <a id="DAENT-ENTI-1/DAATT-ATTR-5"></a> createdAt

[Also in IFM DAATT-ATTR-5, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-1/DAATT-ATTR-5/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | created_at |

Description: Capture timestamp (UTC).

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-1/DAATT-ATTR-5/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | dateTime |
| PhysicalType | timestamptz |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-1/DAATT-ATTR-5/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

###### <!--[KEATT-KEYA-LST]--> <a id="DAENT-ENTI-1/KEATT-KEYA-LST"></a> Key Attributes

::: {.records}
| Id | Title | KeyType | KeyColumns | Description |
| --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-1/KEATT-KEYA-1"></a>KEATT-KEYA-1 | pk_order | Primary | order_id | Primary key of the order. |
:::

##### <!--[DAENT-ENTI-2]--> <a id="DAENT-ENTI-2"></a> Data Entity 2

[Also in IFM DAENT-ENTI-2, held there]{.linked}

###### <!--[DAENT-IDEN]--> <a id="DAENT-ENTI-2/DAENT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| EntityName | OrderLine |
| TableName | mom_order_line |
| EntityAlias | OLN |
| EntityStereoType | Entity |

Description: A single product/quantity within an order, with a snapshotted price. Realizes FR-02, FR-03, FR-05.

###### <!--[DAENT-CLAS]--> <a id="DAENT-ENTI-2/DAENT-CLAS"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Category | Transactional |
| BoundedContext | Ordering |
| AggregateRoot | Order |
| OwningDomain | Order Management |
| DataOwner | Head of Order Operations |
| SourceSystem | MOM |

###### <!--[DAATT-ATTR-LST]--> <a id="DAENT-ENTI-2/DAATT-ATTR-LST"></a> Attributes

####### <!--[DAATT-ATTR-1]--> <a id="DAENT-ENTI-2/DAATT-ATTR-1"></a> lineId

[Also in IFM DAATT-ATTR-1, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-2/DAATT-ATTR-1/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | line_id |

Description: Stable line identifier.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-2/DAATT-ATTR-1/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-2/DAATT-ATTR-1/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-2]--> <a id="DAENT-ENTI-2/DAATT-ATTR-2"></a> orderId

[Also in IFM DAATT-ATTR-2, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-2/DAATT-ATTR-2/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | order_id |

Description: Owning order reference.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-2/DAATT-ATTR-2/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-2/DAATT-ATTR-2/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-3]--> <a id="DAENT-ENTI-2/DAATT-ATTR-3"></a> productId

[Also in IFM DAATT-ATTR-3, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-2/DAATT-ATTR-3/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | product_id |

Description: Referenced product.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-2/DAATT-ATTR-3/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-2/DAATT-ATTR-3/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-4]--> <a id="DAENT-ENTI-2/DAATT-ATTR-4"></a> quantity

[Also in IFM DAATT-ATTR-4, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-2/DAATT-ATTR-4/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | quantity |

Description: Ordered quantity.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-2/DAATT-ATTR-4/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | integer |
| PhysicalType | int |

######## <!--[DATAA-CONS-LST]--> <a id="DAENT-ENTI-2/DAATT-ATTR-4/DATAA-CONS-LST"></a> Constraints

::: {.records}
| Id | Title | Mandatory | Nullable | ValidationRules | ConstraintExpression |
| --- | --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-2/DAATT-ATTR-4/DATAA-CONS-1"></a>DATAA-CONS-1 | quantity-positive | Required | No | required, min:1 | `quantity > 0` |
:::

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-2/DAATT-ATTR-4/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-5]--> <a id="DAENT-ENTI-2/DAATT-ATTR-5"></a> unitPrice

[Also in IFM DAATT-ATTR-5, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-2/DAATT-ATTR-5/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | unit_price |

Description: Snapshotted unit price at pricing time.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-2/DAATT-ATTR-5/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | decimal |
| PhysicalType | numeric(12,2) |

######## <!--[DATAA-CONS-LST]--> <a id="DAENT-ENTI-2/DAATT-ATTR-5/DATAA-CONS-LST"></a> Constraints

::: {.records}
| Id | Title | Mandatory | Nullable | ValidationRules | ConstraintExpression |
| --- | --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-2/DAATT-ATTR-5/DATAA-CONS-1"></a>DATAA-CONS-1 | unit-price-non-negative | Required | No | required, min:0 | `unit_price >= 0` |
:::

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-2/DAATT-ATTR-5/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

###### <!--[KEATT-KEYA-LST]--> <a id="DAENT-ENTI-2/KEATT-KEYA-LST"></a> Key Attributes

####### <!--[KEATT-KEYA-1]--> <a id="DAENT-ENTI-2/KEATT-KEYA-1"></a> pk_order_line

[Also in IFM KEATT-KEYA-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| KeyType | Primary |
| KeyColumns | line_id |
| Description | Primary key of the order line. |

####### <!--[KEATT-KEYA-2]--> <a id="DAENT-ENTI-2/KEATT-KEYA-2"></a> fk_line_order

[Also in IFM KEATT-KEYA-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| KeyType | Foreign |
| KeyColumns | order_id |
| Description | References the owning order. |

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="DAENT-ENTI-2/KEATT-KEYA-2/KEATT-REFE-REF"></a>KEATT-REFE-REF | Ref | [DAENT-ENTI-1](#DAENT-ENTI-1) |

##### <!--[DAENT-ENTI-3]--> <a id="DAENT-ENTI-3"></a> Data Entity 3

[Also in IFM DAENT-ENTI-3, held there]{.linked}

###### <!--[DAENT-IDEN]--> <a id="DAENT-ENTI-3/DAENT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| EntityName | Customer |
| TableName | mom_customer |
| EntityAlias | CUS |
| EntityStereoType | Entity |

Description: A wholesale or e-commerce customer that places orders. Realizes FR-01.

###### <!--[DAENT-CLAS]--> <a id="DAENT-ENTI-3/DAENT-CLAS"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Category | Master |
| BoundedContext | Customer |
| AggregateRoot | Customer |
| OwningDomain | Customer Management |
| DataOwner | Commercial |
| SourceSystem | MOM |

###### <!--[DAATT-ATTR-LST]--> <a id="DAENT-ENTI-3/DAATT-ATTR-LST"></a> Attributes

####### <!--[DAATT-ATTR-1]--> <a id="DAENT-ENTI-3/DAATT-ATTR-1"></a> customerId

[Also in IFM DAATT-ATTR-1, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-3/DAATT-ATTR-1/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | customer_id |

Description: Stable customer identifier.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-3/DAATT-ATTR-1/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-3/DAATT-ATTR-1/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-2]--> <a id="DAENT-ENTI-3/DAATT-ATTR-2"></a> name

[Also in IFM DAATT-ATTR-2, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-3/DAATT-ATTR-2/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | name |

Description: Customer legal name (PII).

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-3/DAATT-ATTR-2/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | string |
| PhysicalType | varchar(200) |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-3/DAATT-ATTR-2/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-2](#DCLSE-ITEM-2) |
| IsPii | true |

####### <!--[DAATT-ATTR-3]--> <a id="DAENT-ENTI-3/DAATT-ATTR-3"></a> creditLimit

[Also in IFM DAATT-ATTR-3, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-3/DAATT-ATTR-3/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | credit_limit |

Description: Approved credit limit used by validation.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-3/DAATT-ATTR-3/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | decimal |
| PhysicalType | numeric(14,2) |

######## <!--[DATAA-CONS-LST]--> <a id="DAENT-ENTI-3/DAATT-ATTR-3/DATAA-CONS-LST"></a> Constraints

::: {.records}
| Id | Title | Mandatory | Nullable | ValidationRules | ConstraintExpression |
| --- | --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-3/DAATT-ATTR-3/DATAA-CONS-1"></a>DATAA-CONS-1 | credit-limit-non-negative | Required | No | required, min:0 | `credit_limit >= 0` |
:::

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-3/DAATT-ATTR-3/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-2](#DCLSE-ITEM-2) |
| IsPii | false |

###### <!--[KEATT-KEYA-LST]--> <a id="DAENT-ENTI-3/KEATT-KEYA-LST"></a> Key Attributes

::: {.records}
| Id | Title | KeyType | KeyColumns | Description |
| --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-3/KEATT-KEYA-1"></a>KEATT-KEYA-1 | pk_customer | Primary | customer_id | Primary key of the customer. |
:::

##### <!--[DAENT-ENTI-4]--> <a id="DAENT-ENTI-4"></a> Data Entity 4

[Also in IFM DAENT-ENTI-4, held there]{.linked}

###### <!--[DAENT-IDEN]--> <a id="DAENT-ENTI-4/DAENT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| EntityName | Product |
| TableName | mom_product |
| DataSourceName | catalog |
| Tenancy | system |
| EntityAlias | PRD |
| EntityStereoType | Entity |

Description: A sellable product referenced by order lines and priced by the price list. Realizes FR-02, FR-03.

###### <!--[DAENT-CLAS]--> <a id="DAENT-ENTI-4/DAENT-CLAS"></a> Classification

| TomSpecField | Value |
| --- | --- |
| Category | Master |
| BoundedContext | Catalogue |
| AggregateRoot | Product |
| OwningDomain | Merchandising |
| DataOwner | Merchandising |
| SourceSystem | MOM |

###### <!--[DAATT-ATTR-LST]--> <a id="DAENT-ENTI-4/DAATT-ATTR-LST"></a> Attributes

####### <!--[DAATT-ATTR-1]--> <a id="DAENT-ENTI-4/DAATT-ATTR-1"></a> productId

[Also in IFM DAATT-ATTR-1, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-4/DAATT-ATTR-1/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | product_id |

Description: Stable product identifier.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-4/DAATT-ATTR-1/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | uuid |
| PhysicalType | uuid |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-4/DAATT-ATTR-1/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-2]--> <a id="DAENT-ENTI-4/DAATT-ATTR-2"></a> sku

[Also in IFM DAATT-ATTR-2, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-4/DAATT-ATTR-2/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | sku |

Description: Stock-keeping unit.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-4/DAATT-ATTR-2/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | string |
| PhysicalType | varchar(40) |

######## <!--[DATAA-CONS-LST]--> <a id="DAENT-ENTI-4/DAATT-ATTR-2/DATAA-CONS-LST"></a> Constraints

::: {.records}
| Id | Title | Mandatory | Nullable | Unique | ValidationRules | PatternRegex |
| --- | --- | --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-4/DAATT-ATTR-2/DATAA-CONS-1"></a>DATAA-CONS-1 | sku-format | Required | No | Unique | required, pattern:^[A-Z0-9]{4}-[A-Z0-9]{4}$ | `^[A-Z0-9]{4}-[A-Z0-9]{4}$` |
:::

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-4/DAATT-ATTR-2/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

####### <!--[DAATT-ATTR-3]--> <a id="DAENT-ENTI-4/DAATT-ATTR-3"></a> name

[Also in IFM DAATT-ATTR-3, held there]{.linked}

######## <!--[DAATT-IDEN]--> <a id="DAENT-ENTI-4/DAATT-ATTR-3/DAATT-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| ColumnName | name |

Description: Product display name.

######## <!--[DAATT-DATA]--> <a id="DAENT-ENTI-4/DAATT-ATTR-3/DAATT-DATA"></a> Data Type Spec

| TomSpecField | Value |
| --- | --- |
| DataType | string |
| PhysicalType | varchar(200) |

######## <!--[DAATT-SECU]--> <a id="DAENT-ENTI-4/DAATT-ATTR-3/DAATT-SECU"></a> Security Classification

| TomSpecField | Value |
| --- | --- |
| SensitivityLevel | [DCLSE-ITEM-1](#DCLSE-ITEM-1) |
| IsPii | false |

###### <!--[KEATT-KEYA-LST]--> <a id="DAENT-ENTI-4/KEATT-KEYA-LST"></a> Key Attributes

::: {.records}
| Id | Title | KeyType | KeyColumns | Description |
| --- | --- | --- | --- | --- |
| <a id="DAENT-ENTI-4/KEATT-KEYA-1"></a>KEATT-KEYA-1 | pk_product | Primary | product_id | Primary key of the product. |
:::

#### <!--[ENREL]--> <a id="ENREL"></a> Entity Relationships

[Also in IFM ENREL, held there]{.linked}

The foreign-key relationships binding the ordering core together.

##### <!--[ENRLE-ITEM-LST]--> <a id="ENRLE-ITEM-LST"></a> Items

###### <!--[ENRLE-ITEM-1]--> <a id="ENRLE-ITEM-1"></a> Order-owns-Lines

[Also in IFM ENRLE-ITEM-1, held there]{.linked}

####### <!--[ENRLE-IDEN]--> <a id="ENRLE-ITEM-1/ENRLE-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| RelationshipType | Composition |
| BusinessJustification | Maintains referential integrity across the ordering core. |
| ImplementationType | Foreign Key |

Description: An order owns one or more order lines.

####### <!--[ENRLE-CARD]--> <a id="ENRLE-ITEM-1/ENRLE-CARD"></a> Cardinality

| TomSpecField | Value |
| --- | --- |
| SourceCardinality | 1 |
| TargetCardinality | 1..* |

####### <!--[ENRLE-NAVI]--> <a id="ENRLE-ITEM-1/ENRLE-NAVI"></a> Navigation

| TomSpecField | Value |
| --- | --- |
| Navigability | Bidirectional |
| ForeignKeyLocation | mom_order_line.order_id |

####### <!--[ENRLE-SOUR-REF]--> <a id="ENRLE-ITEM-1/ENRLE-SOUR-REF"></a> Source Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-1](#DAENT-ENTI-1) |

####### <!--[ENRLE-TARG-REF]--> <a id="ENRLE-ITEM-1/ENRLE-TARG-REF"></a> Target Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-2](#DAENT-ENTI-2) |

###### <!--[ENRLE-ITEM-2]--> <a id="ENRLE-ITEM-2"></a> Order-placed-by-Customer

[Also in IFM ENRLE-ITEM-2, held there]{.linked}

####### <!--[ENRLE-IDEN]--> <a id="ENRLE-ITEM-2/ENRLE-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| RelationshipType | Association |
| BusinessJustification | Maintains referential integrity across the ordering core. |
| ImplementationType | Foreign Key |

Description: Each order is placed by exactly one customer.

####### <!--[ENRLE-CARD]--> <a id="ENRLE-ITEM-2/ENRLE-CARD"></a> Cardinality

| TomSpecField | Value |
| --- | --- |
| SourceCardinality | * |
| TargetCardinality | 1 |

####### <!--[ENRLE-NAVI]--> <a id="ENRLE-ITEM-2/ENRLE-NAVI"></a> Navigation

| TomSpecField | Value |
| --- | --- |
| Navigability | Bidirectional |
| ForeignKeyLocation | mom_order.customer_id |

####### <!--[ENRLE-SOUR-REF]--> <a id="ENRLE-ITEM-2/ENRLE-SOUR-REF"></a> Source Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-1](#DAENT-ENTI-1) |

####### <!--[ENRLE-TARG-REF]--> <a id="ENRLE-ITEM-2/ENRLE-TARG-REF"></a> Target Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-3](#DAENT-ENTI-3) |

###### <!--[ENRLE-ITEM-3]--> <a id="ENRLE-ITEM-3"></a> Line-references-Product

[Also in IFM ENRLE-ITEM-3, held there]{.linked}

####### <!--[ENRLE-IDEN]--> <a id="ENRLE-ITEM-3/ENRLE-IDEN"></a> Identity

| TomSpecField | Value |
| --- | --- |
| RelationshipType | Association |
| BusinessJustification | Maintains referential integrity across the ordering core. |
| ImplementationType | Foreign Key |

Description: Each order line references exactly one product.

####### <!--[ENRLE-CARD]--> <a id="ENRLE-ITEM-3/ENRLE-CARD"></a> Cardinality

| TomSpecField | Value |
| --- | --- |
| SourceCardinality | * |
| TargetCardinality | 1 |

####### <!--[ENRLE-NAVI]--> <a id="ENRLE-ITEM-3/ENRLE-NAVI"></a> Navigation

| TomSpecField | Value |
| --- | --- |
| Navigability | Bidirectional |
| ForeignKeyLocation | mom_order_line.product_id |

####### <!--[ENRLE-SOUR-REF]--> <a id="ENRLE-ITEM-3/ENRLE-SOUR-REF"></a> Source Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-2](#DAENT-ENTI-2) |

####### <!--[ENRLE-TARG-REF]--> <a id="ENRLE-ITEM-3/ENRLE-TARG-REF"></a> Target Entity Ref

| TomSpecField | Value |
| --- | --- |
| Ref | [DAENT-ENTI-4](#DAENT-ENTI-4) |

#### <!--[DATCL]--> <a id="DATCL"></a> Data Classification

[Also in IFM DATCL, held there]{.linked}

##### <!--[DCLSE-ITEM-LST]--> <a id="DCLSE-ITEM-LST"></a> Items

###### <!--[DCLSE-ITEM-1]--> <a id="DCLSE-ITEM-1"></a> Internal

[Also in IFM DCLSE-ITEM-1, held there]{.linked}

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="DCLSE-ITEM-1/DCLSE-IDEN"></a>DCLSE-IDEN | ClassificationLevel | Internal |
|  | Description | Internal data of the ordering core. |

###### <!--[DCLSE-ITEM-2]--> <a id="DCLSE-ITEM-2"></a> Confidential

[Also in IFM DCLSE-ITEM-2, held there]{.linked}

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="DCLSE-ITEM-2/DCLSE-IDEN"></a>DCLSE-IDEN | ClassificationLevel | Confidential |
|  | Description | Confidential data of the ordering core. |

### <!--[DOMEN]--> <a id="DOMEN"></a> Domain Enum Registry

[Also in IFM DOMEN, held there]{.linked}

#### <!--[DMENE-ENUM-LST]--> <a id="DMENE-ENUM-LST"></a> Enums

##### <!--[DMENE-ENUM-1]--> <a id="DMENE-ENUM-1"></a> OrderChannel

[Also in IFM DMENE-ENUM-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| EnumName | OrderChannel |
| Description | The capture channel an order arrived through. Types the Order.channel attribute. |
| BackingType | String |

###### <!--[DMEVA-VALU-LST]--> <a id="DMENE-ENUM-1/DMEVA-VALU-LST"></a> Values

::: {.records}
| Id | Title | ValueId | BackingValue | Description |
| --- | --- | --- | --- | --- |
| <a id="DMENE-ENUM-1/DMEVA-VALU-1"></a>DMEVA-VALU-1 | edi | edi | EDI | The wholesale electronic data interchange channel. |
| <a id="DMENE-ENUM-1/DMEVA-VALU-2"></a>DMEVA-VALU-2 | rest | rest | REST | The public REST order API. |
:::

##### <!--[DMENE-ENUM-2]--> <a id="DMENE-ENUM-2"></a> OrderStatus

[Also in IFM DMENE-ENUM-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| EnumName | OrderStatus |
| Description | The order lifecycle state (Captured -> Validated -> Priced -> Reserved -> Confirmed -> Fulfilled -> Closed, with Hold and Cancelled). Types the Order.status attribute. |
| BackingType | String |
| DefaultValue | captured |

###### <!--[DMEVA-VALU-LST]--> <a id="DMENE-ENUM-2/DMEVA-VALU-LST"></a> Values

::: {.records}
| Id | Title | ValueId | BackingValue | Description |
| --- | --- | --- | --- | --- |
| <a id="DMENE-ENUM-2/DMEVA-VALU-1"></a>DMEVA-VALU-1 | captured | captured | Captured | Accepted from EDI or REST; lifecycle entry state. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-2"></a>DMEVA-VALU-2 | validated | validated | Validated | Customer and product references verified. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-3"></a>DMEVA-VALU-3 | priced | priced | Priced | Unit prices snapshotted onto every line. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-4"></a>DMEVA-VALU-4 | reserved | reserved | Reserved | Stock reserved for every line. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-5"></a>DMEVA-VALU-5 | confirmed | confirmed | Confirmed | Confirmed to the customer with a fulfilment window. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-6"></a>DMEVA-VALU-6 | fulfilled | fulfilled | Fulfilled | Dispatched; the public tracking page reflects it. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-7"></a>DMEVA-VALU-7 | closed | closed | Closed | Invoiced and complete; terminal state. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-8"></a>DMEVA-VALU-8 | hold | hold | Hold | Awaiting manual review; resumes at the transition that placed it on hold. |
| <a id="DMENE-ENUM-2/DMEVA-VALU-9"></a>DMEVA-VALU-9 | cancelled | cancelled | Cancelled | Cancelled before dispatch, with an audited reason; terminal state. |
:::

### <!--[ERCRG]--> <a id="ERCRG"></a> Error Code Registry

[Also in IFM ERCRG, held there]{.linked}

The shared application error codes the Result envelope's error arm carries.

#### <!--[ERCEN-CODE-LST]--> <a id="ERCEN-CODE-LST"></a> Error Codes

##### <!--[ERCEN-CODE-1]--> <a id="ERCEN-CODE-1"></a> Validation failed

[Also in IFM ERCEN-CODE-1, held there]{.linked}

A request member failed its declared validation rules; field-level details name the offending members.

| TomSpecField | Value |
| --- | --- |
| Code | VALIDATION_FAILED |
| Category | Validation |
| Severity | Error |
| Retryable | false |
| CopyKey | screen.order.amend.error |

##### <!--[ERCEN-CODE-2]--> <a id="ERCEN-CODE-2"></a> Order already dispatched

[Also in IFM ERCEN-CODE-2, held there]{.linked}

The order left the amendable window before the command arrived (FR-05: amendments only before dispatch).

| TomSpecField | Value |
| --- | --- |
| Code | ORDER_ALREADY_DISPATCHED |
| Category | BusinessRule |
| Severity | Error |
| Retryable | false |
| CopyKey | screen.order.amend.error |

##### <!--[ERCEN-CODE-3]--> <a id="ERCEN-CODE-3"></a> Order version conflict

[Also in IFM ERCEN-CODE-3, held there]{.linked}

The order changed between the clerk's read and the amendment; the client reloads and may retry.

| TomSpecField | Value |
| --- | --- |
| Code | ORDER_VERSION_CONFLICT |
| Category | Conflict |
| Severity | Warning |
| Retryable | true |
| CopyKey | error.order.versionConflict |

### <!--[RSLTE]--> <a id="RSLTE"></a> Result Envelope

[Also in IFM RSLTE, held there]{.linked}

Every operation returns this one envelope: a success arm carrying the operation's response members, or an error arm carrying a code from the error code registry.

| TomSpecField | Value |
| --- | --- |
| DiscriminatorField | success |
| SuccessArm | value |
| ErrorArm | error |
| Retryable | true |
| Severity | Info \| Warning \| Error \| Fatal |

#### <!--[RSFDE-FLDD-LST]--> <a id="RSFDE-FLDD-LST"></a> Field Details

::: {.records}
| Id | Title | FieldPath | ErrorCodeRef | Message |
| --- | --- | --- | --- | --- |
| <a id="RSFDE-FLDD-1"></a>RSFDE-FLDD-1 | Invalid quantity detail | newQuantity | VALIDATION_FAILED | The quantity must be a positive whole number |
:::

### <!--[MSGKR] units="meridian_codespec_shared"--> <a id="MSGKR"></a> Message Key Registry

[Also in IFM MSGKR, held there]{.linked}

#### <!--[MSGKE-MKEY-LST]--> <a id="MSGKE-MKEY-LST"></a> Message Keys

::: {.records}
| Id | Title | Key | DefaultCopy | Placeholders | Description |
| --- | --- | --- | --- | --- | --- |
| <a id="MSGKE-MKEY-1"></a>MSGKE-MKEY-1 | Work list title | screen.orders.title | Orders |  | Page title of the order work list (SCR-01). |
| <a id="MSGKE-MKEY-2"></a>MSGKE-MKEY-2 | State filter label | screen.orders.filter.state | State |  | Label of the state selector on the work list filter bar. |
| <a id="MSGKE-MKEY-3"></a>MSGKE-MKEY-3 | State filter hint | screen.orders.filter.state.hint | Show only orders in the selected lifecycle state |  | Helper text of the state selector. |
| <a id="MSGKE-MKEY-4"></a>MSGKE-MKEY-4 | Open order action | screen.orders.action.open | Open |  | Row action that navigates from the work list to order detail. |
| <a id="MSGKE-MKEY-5"></a>MSGKE-MKEY-5 | Empty queue message | screen.orders.empty | No orders match the selected state filter |  | Shown on the work list when the filtered queue is empty, and as the status column's empty-data copy. |
| <a id="MSGKE-MKEY-6"></a>MSGKE-MKEY-6 | Clear filter action | screen.orders.empty.action.clear | Clear filter |  | Recovery action offered on the empty work list. |
| <a id="MSGKE-MKEY-7"></a>MSGKE-MKEY-7 | Order detail title | screen.order.title | Order {orderId} | orderId | Page title of order detail (SCR-02). |
| <a id="MSGKE-MKEY-8"></a>MSGKE-MKEY-8 | Amend line action | screen.order.action.amend | Amend line |  | Submit action on an order line. |
| <a id="MSGKE-MKEY-9"></a>MSGKE-MKEY-9 | Release hold action | screen.order.action.release | Release hold |  | Header action that releases a credit or stock hold. |
| <a id="MSGKE-MKEY-10"></a>MSGKE-MKEY-10 | Amendment rejected message | screen.order.amend.error | The amendment could not be applied |  | Shown on order detail when a line amendment fails validation or reservation. |
| <a id="MSGKE-MKEY-11"></a>MSGKE-MKEY-11 | Retry amendment action | screen.order.amend.action.retry | Retry |  | Recovery action offered after a rejected amendment. |
| <a id="MSGKE-MKEY-12"></a>MSGKE-MKEY-12 | Version conflict message | error.order.versionConflict | The order changed while you were editing; reload and retry |  | Copy of the ORDER_VERSION_CONFLICT error code. |
| <a id="MSGKE-MKEY-13"></a>MSGKE-MKEY-13 | Amend line operation description | op.order.amendLine | Re-prices and re-reserves an amended order line |  | Description of the amendOrderLine server operation. |
| <a id="MSGKE-MKEY-14"></a>MSGKE-MKEY-14 | Work list operation description | op.order.fetchWorkList | Fetches a state-filtered page of the order work list |  | Description of the fetchOrderWorkList server operation. |
:::

### <!--[SVOPR]--> <a id="SVOPR"></a> Server Operation Registry

[Also in IFM SVOPR, held there]{.linked}

The application's own operation surface. Both operations return the shared
Result envelope; the client-side handling of each call is stated on the
interaction step that cites the operation.

#### <!--[SVOPE-OPER-LST]--> <a id="SVOPE-OPER-LST"></a> Operations

##### <!--[SVOPE-OPER-1]--> <a id="SVOPE-OPER-1"></a> Amend Order Line

[Also in IFM SVOPE-OPER-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| OperationName | amendOrderLine |
| DescriptionKey | op.order.amendLine |
| PrimaryDataEntity | OrderLine |
| ErrorCodes | VALIDATION_FAILED, ORDER_ALREADY_DISPATCHED, ORDER_VERSION_CONFLICT |

Purpose: Applies a quantity change to one order line before dispatch, re-pricing and re-reserving only the affected line under optimistic concurrency.

###### <!--[AZREQ]--> <a id="SVOPE-OPER-1/AZREQ"></a> Authorization

| TomSpecField | Value |
| --- | --- |
| RequirementKind | role |

Rationale: Amending a line is a clerk action on the order queue; the supervisor role inherits it via Order Clerk.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SVOPE-OPER-1/AZREQ/AZREQ-ROLE"></a>AZREQ-ROLE | Roles | Order Clerk |

###### <!--[SVOPM-REQM-LST]--> <a id="SVOPE-OPER-1/SVOPM-REQM-LST"></a> Request Members

::: {.records}
| Id | Title | MemberType | Required | Description |
| --- | --- | --- | --- | --- |
| <a id="SVOPE-OPER-1/SVOPM-REQM-1"></a>SVOPM-REQM-1 | orderId | Text | true | The order the amended line belongs to. |
| <a id="SVOPE-OPER-1/SVOPM-REQM-2"></a>SVOPM-REQM-2 | lineId | Text | true | The line whose quantity changes. |
| <a id="SVOPE-OPER-1/SVOPM-REQM-3"></a>SVOPM-REQM-3 | newQuantity | Integer | true | The new ordered quantity; must satisfy the quantity-positive constraint on OrderLine.quantity. |
| <a id="SVOPE-OPER-1/SVOPM-REQM-4"></a>SVOPM-REQM-4 | orderVersion | Integer | true | The order version the clerk read; a stale version is rejected with ORDER_VERSION_CONFLICT. |
| <a id="SVOPE-OPER-1/SVOPM-REQM-5"></a>SVOPM-REQM-5 | justification | Text | false | The clerk's justification note, when one was entered. |
:::

###### <!--[SVOPM-RESM-LST]--> <a id="SVOPE-OPER-1/SVOPM-RESM-LST"></a> Response Members

::: {.records}
| Id | Title | MemberType | Required | Description |
| --- | --- | --- | --- | --- |
| <a id="SVOPE-OPER-1/SVOPM-RESM-1"></a>SVOPM-RESM-1 | unitPrice | Decimal | true | The fresh price snapshot applied to the amended line. |
| <a id="SVOPE-OPER-1/SVOPM-RESM-2"></a>SVOPM-RESM-2 | reserved | Boolean | true | Whether stock was re-reserved for the amended line. |
| <a id="SVOPE-OPER-1/SVOPM-RESM-3"></a>SVOPM-RESM-3 | orderStatus | Text | true | The order state after the amendment (Confirmed when fully satisfied); a value of the OrderStatus domain enum. |
| <a id="SVOPE-OPER-1/SVOPM-RESM-4"></a>SVOPM-RESM-4 | orderVersion | Integer | true | The order version after the amendment, for the next optimistic write. |
:::

##### <!--[SVOPE-OPER-2]--> <a id="SVOPE-OPER-2"></a> Fetch Order Work List

[Also in IFM SVOPE-OPER-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| OperationName | fetchOrderWorkList |
| DescriptionKey | op.order.fetchWorkList |
| PrimaryDataEntity | Order |
| ErrorCodes | VALIDATION_FAILED |

Purpose: Returns one state-filtered page of the order work list in queue order.

###### <!--[AZREQ]--> <a id="SVOPE-OPER-2/AZREQ"></a> Authorization

| TomSpecField | Value |
| --- | --- |
| RequirementKind | role |

Rationale: The work list exposes every open order, so the query is limited to the two roles that work the queue.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SVOPE-OPER-2/AZREQ/AZREQ-ROLE"></a>AZREQ-ROLE | Roles | Order Clerk, Order Supervisor |

###### <!--[SVOPM-REQM-LST]--> <a id="SVOPE-OPER-2/SVOPM-REQM-LST"></a> Request Members

::: {.records}
| Id | Title | MemberType | Required | DomainEnum | Description |
| --- | --- | --- | --- | --- | --- |
| <a id="SVOPE-OPER-2/SVOPM-REQM-1"></a>SVOPM-REQM-1 | stateFilter | DomainEnum | false | OrderStatus | Show only orders in this lifecycle state; absent means every open state. |
| <a id="SVOPE-OPER-2/SVOPM-REQM-2"></a>SVOPM-REQM-2 | page | Integer | false |  | Zero-based page index; defaults to the first page. |
:::

###### <!--[SVOPM-RESM-LST]--> <a id="SVOPE-OPER-2/SVOPM-RESM-LST"></a> Response Members

::: {.records}
| Id | Title | MemberType | MultiValued | Required | DataEntity | Description |
| --- | --- | --- | --- | --- | --- | --- |
| <a id="SVOPE-OPER-2/SVOPM-RESM-1"></a>SVOPM-RESM-1 | orders | DataEntity | true | true | Order | The page of matching orders in queue order. |
| <a id="SVOPE-OPER-2/SVOPM-RESM-2"></a>SVOPM-RESM-2 | totalCount | Integer |  | true |  | Total matching orders across all pages. |
:::

## <!--[REQS]--> <a id="REQS"></a> Requirements

Functional:

- capture orders from EDI and REST
- validate against credit and stock
- price synchronously and reserve stock
- confirm within 5 minutes
- support partial amendments and cancellations before dispatch

Non-functional:

- 99.9% capture-API availability
- p95 confirmation latency < 30s
- full audit trail
- GDPR-compliant handling of customer data with a 7-year retention policy on
  order records

## <!--[SOAT]--> <a id="SOAT"></a> Solution Architecture And Technology

Event-sourced order service (Dart/Flutter back office, Kotlin domain services)
on Kubernetes, backed by PostgreSQL for read models and a managed Kafka cluster
for the event backbone.

The public order API is an API-gateway-fronted REST surface; EDI ingestion runs
as an adapter that translates to the same command API. Infrastructure is
provisioned as code.

### <!--[TECH]--> <a id="TECH"></a> Technical Framework

#### <!--[BTREQ]--> <a id="BTREQ"></a> Basic Requirements

[Also in ATS BTREQ, held there]{.linked}

##### <!--[PLLNG]--> <a id="PLLNG"></a> Platform And Language

###### <!--[DEPTAR-DEPL-LST]--> <a id="DEPTAR-DEPL-LST"></a> Deployment Targets

####### <!--[DEPTAR-DEPL-1]--> <a id="DEPTAR-DEPL-1"></a> Back-office web client

[Also in ATS DEPTAR-DEPL-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| TargetCategory | Web |

TargetEnvironment: Production

####### <!--[DEPTAR-DEPL-2]--> <a id="DEPTAR-DEPL-2"></a> Order service

[Also in ATS DEPTAR-DEPL-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| TargetCategory | Container |

TargetEnvironment: Production

##### <!--[AS]--> <a id="AS"></a> Architecture Style

###### <!--[ARCM-COMP-LST]--> <a id="ARCM-COMP-LST"></a> Components

::: {.records}
| Id | Title | ComponentType | Domain |
| --- | --- | --- | --- |
| <a id="ARCM-COMP-1"></a>ARCM-COMP-1 | Order contract package | Package | Order capture and fulfilment |
:::

###### <!--[GENUN-UNIT-LST]--> <a id="GENUN-UNIT-LST"></a> Generation Units

####### <!--[GENUN-UNIT-1]--> <a id="GENUN-UNIT-1"></a> meridian_codespec_shared

[Also in ATS GENUN-UNIT-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| UnitId | meridian_codespec_shared |
| Kind | shared |
| Component | [ARCM-COMP-1](#ARCM-COMP-1) |

######## <!--[GEMAP-MAPP-LST]--> <a id="GENUN-UNIT-1/GEMAP-MAPP-LST"></a> Mappings

::: {.records}
| Id | Title | Area | Mapping |
| --- | --- | --- | --- |
| <a id="GENUN-UNIT-1/GEMAP-MAPP-1"></a>GEMAP-MAPP-1 | CE-API | CE-API | dart-tom |
| <a id="GENUN-UNIT-1/GEMAP-MAPP-2"></a>GEMAP-MAPP-2 | CE-AZ | CE-AZ | dart-tom |
| <a id="GENUN-UNIT-1/GEMAP-MAPP-3"></a>GEMAP-MAPP-3 | CE-EN | CE-EN | dart-tom |
| <a id="GENUN-UNIT-1/GEMAP-MAPP-4"></a>GEMAP-MAPP-4 | CE-ER | CE-ER | dart-tom |
| <a id="GENUN-UNIT-1/GEMAP-MAPP-5"></a>GEMAP-MAPP-5 | CE-TX | CE-TX | dart-tom |
:::

####### <!--[GENUN-UNIT-2]--> <a id="GENUN-UNIT-2"></a> meridian_codespec_client

[Also in ATS GENUN-UNIT-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| UnitId | meridian_codespec_client |
| Kind | client |
| DeploymentTarget | [DEPTAR-DEPL-1](#DEPTAR-DEPL-1) |

######## <!--[GEMAP-MAPP-LST]--> <a id="GENUN-UNIT-2/GEMAP-MAPP-LST"></a> Mappings

::: {.records}
| Id | Title | Area | Mapping | Note |
| --- | --- | --- | --- | --- |
| <a id="GENUN-UNIT-2/GEMAP-MAPP-1"></a>GEMAP-MAPP-1 | CE-LO | CE-LO | dart-tom |  |
| <a id="GENUN-UNIT-2/GEMAP-MAPP-2"></a>GEMAP-MAPP-2 | CE-NV | CE-NV | dart-tom |  |
| <a id="GENUN-UNIT-2/GEMAP-MAPP-3"></a>GEMAP-MAPP-3 | CE-SC | CE-SC | dart-tom |  |
| <a id="GENUN-UNIT-2/GEMAP-MAPP-4"></a>GEMAP-MAPP-4 | CE-TX | CE-TX | dart-tom | The client's own interface texts; the message-key registry names the shared unit alone. |
:::

####### <!--[GENUN-UNIT-3]--> <a id="GENUN-UNIT-3"></a> meridian_codespec_server

[Also in ATS GENUN-UNIT-3, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| UnitId | meridian_codespec_server |
| Kind | server |
| DeploymentTarget | [DEPTAR-DEPL-2](#DEPTAR-DEPL-2) |

######## <!--[GEMAP-MAPP-LST]--> <a id="GENUN-UNIT-3/GEMAP-MAPP-LST"></a> Mappings

::: {.records}
| Id | Title | Area | Mapping |
| --- | --- | --- | --- |
| <a id="GENUN-UNIT-3/GEMAP-MAPP-1"></a>GEMAP-MAPP-1 | CE-CF | CE-CF | dart-tom |
| <a id="GENUN-UNIT-3/GEMAP-MAPP-2"></a>GEMAP-MAPP-2 | CE-DB | CE-DB | dart-tom |
| <a id="GENUN-UNIT-3/GEMAP-MAPP-3"></a>GEMAP-MAPP-3 | CE-SU | CE-SU | dart-tom |
:::

######## <!--[GEEMI-EMIT-LST]--> <a id="GENUN-UNIT-3/GEEMI-EMIT-LST"></a> Emitters

::: {.records}
| Id | Title | Emitter | Note |
| --- | --- | --- | --- |
| <a id="GENUN-UNIT-3/GEEMI-EMIT-1"></a>GEEMI-EMIT-1 | openapi | openapi | The order service operations, for the web client and the partner integrations. |
| <a id="GENUN-UNIT-3/GEEMI-EMIT-2"></a>GEEMI-EMIT-2 | jsonschema | jsonschema | The wire types the operations carry. |
:::

#### <!--[SDR]--> <a id="SDR"></a> Software Design

[Also in ATS SDR, held there]{.linked}

##### <!--[LAMS]--> <a id="LAMS"></a> Layering And Module Structure

###### <!--[BCE-BOUN-LST]--> <a id="BCE-BOUN-LST"></a> Bounded Contexts

####### <!--[BCE-BOUN-1]--> <a id="BCE-BOUN-1"></a> Ordering

[Also in ATS BCE-BOUN-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| ContextName | Ordering |
| DomainArea | Order capture and fulfilment |
| OwningTeam | Order Management |

######## <!--[BCES]--> <a id="BCE-BOUN-1/BCES"></a> Scope

Purpose: Owns the order aggregate and its lifecycle from capture to dispatch.

####### <!--[BCE-BOUN-2]--> <a id="BCE-BOUN-2"></a> Customer

[Also in ATS BCE-BOUN-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| ContextName | Customer |
| DomainArea | Customer master data |
| OwningTeam | Order Management |

######## <!--[BCES]--> <a id="BCE-BOUN-2/BCES"></a> Scope

Purpose: Owns customer identity and the credit standing orders are checked against.

####### <!--[BCE-BOUN-3]--> <a id="BCE-BOUN-3"></a> Catalogue

[Also in ATS BCE-BOUN-3, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| ContextName | Catalogue |
| DomainArea | Product catalogue and pricing |
| OwningTeam | Order Management |

######## <!--[BCES]--> <a id="BCE-BOUN-3/BCES"></a> Scope

Purpose: Owns the product master and the price list orders are priced from.

## <!--[SAAM]--> <a id="SAAM"></a> Security And Access Model

Access is role-based:

- Order Clerk
- Order Supervisor (may release holds)
- Pricing Admin
- Integration (machine) accounts scoped to specific channels

All customer PII is encrypted at rest; the public API uses OAuth2 client
credentials with per-partner rate limits. Every state transition is attributed
to an authenticated principal in the audit log.

### <!--[ACCM]--> <a id="ACCM"></a> Access Control

#### <!--[RESPRO]--> <a id="RESPRO"></a> Resource Protection

[Also in SAS RESPRO, held there]{.linked}

##### <!--[DALESE]--> <a id="DALESE"></a> Data Level Security

###### <!--[TDIP]--> <a id="TDIP"></a> Tenant Data Isolation Policy

| TomSpecField | Value |
| --- | --- |
| TenantIsolationModel | SharedDatabase_SharedSchema |

#### <!--[USAU]--> <a id="USAU"></a> Authorization

[Also in SAS USAU, held there]{.linked}

##### <!--[AZRO-ROLE-LST]--> <a id="AZRO-ROLE-LST"></a> Role Definitions

###### <!--[AZRO-ROLE-1]--> <a id="AZRO-ROLE-1"></a> Order Clerk

[Also in SAS AZRO-ROLE-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| RoleName | Order Clerk |
| RoleCategory | Business |

Description: Works the order queue: captures, amends, and confirms orders.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="AZRO-ROLE-1/ARES"></a>ARES | RoleScope | Global |
|  | InheritsFrom | none |
|  | PermissionSet | order.read, order.amend |

###### <!--[AZRO-ROLE-2]--> <a id="AZRO-ROLE-2"></a> Order Supervisor

[Also in SAS AZRO-ROLE-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| RoleName | Order Supervisor |
| RoleCategory | Business |

Description: Everything a clerk may do, plus releasing credit and stock holds.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="AZRO-ROLE-2/ARES"></a>ARES | RoleScope | Global |
|  | InheritsFrom | Order Clerk |
|  | PermissionSet | order.read, order.amend, order.hold.release |

##### <!--[ENT-ENTI-LST]--> <a id="ENT-ENTI-LST"></a> Entitlements

###### <!--[ENT-ENTI-1]--> <a id="ENT-ENTI-1"></a> order.read

[Also in SAS ENT-ENTI-1, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| EntitlementName | order.read |
| AccessType | Read |

Description: See orders in the work list and open their detail.

###### <!--[ENT-ENTI-2]--> <a id="ENT-ENTI-2"></a> order.amend

[Also in SAS ENT-ENTI-2, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| EntitlementName | order.amend |
| AccessType | Write |

Description: Change quantities and lines on an order that is not yet dispatched.

###### <!--[ENT-ENTI-3]--> <a id="ENT-ENTI-3"></a> order.hold.release

[Also in SAS ENT-ENTI-3, held there]{.linked}

| TomSpecField | Value |
| --- | --- |
| EntitlementName | order.hold.release |
| AccessType | Approve |

Description: Release a credit or stock hold placed on an order.

## <!--[XID]--> <a id="XID"></a> Experience And Interface Design

The operations back office is a single-page application organised around the
order queue. The primary screen is a state-filtered work list; selecting an
order opens a lifecycle timeline with inline actions (release hold, amend line,
cancel).

Design priorities:

- keyboard-first navigation for high-volume clerks
- an unambiguous status colour language shared with the public tracking page

### <!--[XCS]--> <a id="XCS"></a> Experience Code Specs

#### <!--[SCRDZ]--> <a id="SCRDZ"></a> Screens

[Also in XDS SCRDZ, held there]{.linked}

##### <!--[SCRINV]--> <a id="SCRINV"></a> Screen Inventory

###### <!--[SCREN-ITEM-LST]--> <a id="SCREN-ITEM-LST"></a> Items

####### <!--[SCREN-ITEM-SCR-01]--> <a id="SCREN-ITEM-SCR-01"></a> Order Work List

[Also in XDS SCREN-ITEM-SCR-01, held there; Summarised in [SCRTEN-ROUT-1](#SCRTEN-ROUT-1)]{.linked}

Purpose: The single, state-filtered queue from which clerks work every order.

######## <!--[SCECL]--> <a id="SCREN-ITEM-SCR-01/SCECL"></a> Classification

| TomSpecField | Value |
| --- | --- |
| ScreenCategory | List |
| RoutePattern | order-work-list |

######## <!--[AZREQ]--> <a id="SCREN-ITEM-SCR-01/AZREQ"></a> Access

| TomSpecField | Value |
| --- | --- |
| RequirementKind | role |

Rationale: The work list exposes every open order, so it is limited to the two roles that work the queue.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-01/AZREQ/AZREQ-ROLE"></a>AZREQ-ROLE | Roles | Order Clerk, Order Supervisor |

######## <!--[SCETR]--> <a id="SCREN-ITEM-SCR-01/SCETR"></a> Traceability

| TomSpecField | Value |
| --- | --- |
| RelatedUseCases | [INEN-INTE-UC-01](#INEN-INTE-UC-01), [INEN-INTE-UC-02](#INEN-INTE-UC-02) |
| RelatedRequirements | [FRE-REQU-ORDER-CAPTURE](#FRE-REQU-ORDER-CAPTURE), [FRE-REQU-CONFIRM-SLA](#FRE-REQU-CONFIRM-SLA), [FRE-REQU-HOLD-RELEASE](#FRE-REQU-HOLD-RELEASE) |
| DataEntities | Order |
| PrimaryAction | Open selected order |

######## <!--[SCENPR]--> <a id="SCREN-ITEM-SCR-01/SCENPR"></a> Presentation

| TomSpecField | Value |
| --- | --- |
| PageTitleResource | screen.orders.title |

Layout: Master-detail

######## <!--[SCSE]--> <a id="SCREN-ITEM-SCR-01/SCSE"></a> Sections

######### <!--[SCRSC-ITEM-LST]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-LST"></a> Items

########## <!--[SCRSC-ITEM-1]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-1"></a> State filter bar

| TomSpecField | Value |
| --- | --- |
| SectionId | SCR-01-SEC-1 |
| SectionType | Toolbar |

Purpose: Filter the queue by lifecycle state.

########### <!--[SSEL]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-1/SSEL"></a> Layout

| TomSpecField | Value |
| --- | --- |
| LayoutDirection | Horizontal |
| DisplayOrder | 1 |

########### <!--[SCREL-ELEM-LST]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-1/SCREL-ELEM-LST"></a> Elements

############ <!--[SCREL-ELEM-1]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-1/SCREL-ELEM-1"></a> State selector

| TomSpecField | Value |
| --- | --- |
| ElementId | SCR-01-EL-1 |
| ElementType | selectField |

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-1/SCREL-ELEM-1/SEER"></a>SEER | LabelResource | screen.orders.filter.state |
|  | HintResource | screen.orders.filter.state.hint |

########## <!--[SCRSC-ITEM-2]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2"></a> Order table

| TomSpecField | Value |
| --- | --- |
| SectionId | SCR-01-SEC-2 |
| SectionType | DataTable |

Purpose: The work list itself, keyboard-navigable for high-volume clerks.

########### <!--[SSEL]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SSEL"></a> Layout

| TomSpecField | Value |
| --- | --- |
| LayoutDirection | Vertical |
| DisplayOrder | 2 |

########### <!--[SCREL-ELEM-LST]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SCREL-ELEM-LST"></a> Elements

############ <!--[SCREL-ELEM-1]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SCREL-ELEM-1"></a> Order ID column

| TomSpecField | Value |
| --- | --- |
| ElementId | SCR-01-EL-2 |
| ElementType | textField |

############# <!--[SEFS]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SCREL-ELEM-1/SEFS"></a> Field Spec

| TomSpecField | Value |
| --- | --- |
| FieldName | orderId |
| DataType | string |

############ <!--[SCREL-ELEM-2]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SCREL-ELEM-2"></a> Status column

| TomSpecField | Value |
| --- | --- |
| ElementId | SCR-01-EL-3 |
| ElementType | statusIndicator |

############# <!--[SEDD]--> <a id="SCREN-ITEM-SCR-01/SCSE/SCRSC-ITEM-2/SCREL-ELEM-2/SEDD"></a> Data Display

| TomSpecField | Value |
| --- | --- |
| DataSource | Order.status |
| DisplayFormat | Coloured state chip, one colour per lifecycle state |
| EmptyStateMessageResource | screen.orders.empty |

######## <!--[SCAC]--> <a id="SCREN-ITEM-SCR-01/SCAC"></a> Actions

######### <!--[SCRAC-ITEM-LST]--> <a id="SCREN-ITEM-SCR-01/SCAC/SCRAC-ITEM-LST"></a> Items

########## <!--[SCRAC-ITEM-1]--> <a id="SCREN-ITEM-SCR-01/SCAC/SCRAC-ITEM-1"></a> Open order

| TomSpecField | Value |
| --- | --- |
| ActionId | SCR-01-ACT-1 |
| ActionType | Navigate |
| OwningController | Order |
| ContextType | OrderViewModel |

Description: Opens the selected order's detail screen.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-01/SCAC/SCRAC-ITEM-1/SAEV"></a>SAEV | LabelResource | screen.orders.action.open |
|  | Placement | Row |
|  | ButtonStyle | Primary |

######## <!--[SCST]--> <a id="SCREN-ITEM-SCR-01/SCST"></a> States

######### <!--[SCRST-ITEM-LST]--> <a id="SCREN-ITEM-SCR-01/SCST/SCRST-ITEM-LST"></a> Items

########## <!--[SCRST-ITEM-1]--> <a id="SCREN-ITEM-SCR-01/SCST/SCRST-ITEM-1"></a> Empty queue

| TomSpecField | Value |
| --- | --- |
| StateId | empty-queue |
| PrimaryActionLabel | screen.orders.empty.action.clear |
| MessageResource | screen.orders.empty |
| PrimaryActionTarget | SCR-01-EL-1 |

Description: No orders match the selected state filter.

####### <!--[SCREN-ITEM-SCR-02]--> <a id="SCREN-ITEM-SCR-02"></a> Order Detail

[Also in XDS SCREN-ITEM-SCR-02, held there; Summarised in [SCRTEN-ROUT-2](#SCRTEN-ROUT-2)]{.linked}

Purpose: The lifecycle timeline and inline actions for a single order.

######## <!--[SCECL]--> <a id="SCREN-ITEM-SCR-02/SCECL"></a> Classification

| TomSpecField | Value |
| --- | --- |
| ScreenCategory | Detail |
| ParentScreenId | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |
| RoutePattern | order-detail |

######## <!--[AZREQ]--> <a id="SCREN-ITEM-SCR-02/AZREQ"></a> Access

| TomSpecField | Value |
| --- | --- |
| RequirementKind | role |

Rationale: Order detail carries the amendment actions, so it is held to the same two roles as the work list it is reached from.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-02/AZREQ/AZREQ-ROLE"></a>AZREQ-ROLE | Roles | Order Clerk, Order Supervisor |

######## <!--[SCETR]--> <a id="SCREN-ITEM-SCR-02/SCETR"></a> Traceability

| TomSpecField | Value |
| --- | --- |
| RelatedUseCases | [INEN-INTE-UC-02](#INEN-INTE-UC-02), [INEN-INTE-UC-03](#INEN-INTE-UC-03) |
| RelatedRequirements | [FRE-REQU-AMEND-CANCEL](#FRE-REQU-AMEND-CANCEL), [FRE-REQU-HOLD-RELEASE](#FRE-REQU-HOLD-RELEASE) |
| DataEntities | Order, OrderLine |
| PrimaryAction | Amend line |

######## <!--[SCENPR]--> <a id="SCREN-ITEM-SCR-02/SCENPR"></a> Presentation

| TomSpecField | Value |
| --- | --- |
| PageTitleResource | screen.order.title |

Layout: Single column

######## <!--[SCSE]--> <a id="SCREN-ITEM-SCR-02/SCSE"></a> Sections

######### <!--[SCRSC-ITEM-LST]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-LST"></a> Items

########## <!--[SCRSC-ITEM-1]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-1"></a> Lifecycle timeline

| TomSpecField | Value |
| --- | --- |
| SectionId | SCR-02-SEC-1 |
| SectionType | Timeline |

Purpose: Show every state transition with its authenticated actor.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-1/SSEL"></a>SSEL | LayoutDirection | Vertical |
|  | DisplayOrder | 1 |

########## <!--[SCRSC-ITEM-2]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2"></a> Order lines

| TomSpecField | Value |
| --- | --- |
| SectionId | SCR-02-SEC-2 |
| SectionType | EditableTable |

Purpose: Editable list of lines with price and reservation status.

########### <!--[SSEL]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2/SSEL"></a> Layout

| TomSpecField | Value |
| --- | --- |
| LayoutDirection | Vertical |
| DisplayOrder | 2 |

########### <!--[SCREL-ELEM-LST]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2/SCREL-ELEM-LST"></a> Elements

############ <!--[SCREL-ELEM-1]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2/SCREL-ELEM-1"></a> Quantity field

| TomSpecField | Value |
| --- | --- |
| ElementId | SCR-02-EL-1 |
| ElementType | numberField |

############# <!--[SEEB]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2/SCREL-ELEM-1/SEEB"></a> Behavior

| TomSpecField | Value |
| --- | --- |
| ReadonlyCondition | order.status == "Dispatched" |

############# <!--[SEFS]--> <a id="SCREN-ITEM-SCR-02/SCSE/SCRSC-ITEM-2/SCREL-ELEM-1/SEFS"></a> Field Spec

| TomSpecField | Value |
| --- | --- |
| FieldName | quantity |
| DataType | integer |

######## <!--[SCAC]--> <a id="SCREN-ITEM-SCR-02/SCAC"></a> Actions

######### <!--[SCRAC-ITEM-LST]--> <a id="SCREN-ITEM-SCR-02/SCAC/SCRAC-ITEM-LST"></a> Items

########## <!--[SCRAC-ITEM-1]--> <a id="SCREN-ITEM-SCR-02/SCAC/SCRAC-ITEM-1"></a> Amend line

| TomSpecField | Value |
| --- | --- |
| ActionId | SCR-02-ACT-1 |
| ActionType | Submit |
| OwningController | Order |
| ContextType | OrderViewModel |

Description: Submits the amended line quantity for revalidation.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-02/SCAC/SCRAC-ITEM-1/SAEV"></a>SAEV | LabelResource | screen.order.action.amend |
|  | Placement | Row |
|  | ButtonStyle | Primary |

########## <!--[SCRAC-ITEM-2]--> <a id="SCREN-ITEM-SCR-02/SCAC/SCRAC-ITEM-2"></a> Release hold

| TomSpecField | Value |
| --- | --- |
| ActionId | SCR-02-ACT-2 |
| ActionType | Submit |
| OwningController | Order |
| ContextType | OrderViewModel |

Description: Releases the credit hold on the order.

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="SCREN-ITEM-SCR-02/SCAC/SCRAC-ITEM-2/SAEV"></a>SAEV | LabelResource | screen.order.action.release |
|  | Placement | Header |
|  | ButtonStyle | Secondary |

######## <!--[SCST]--> <a id="SCREN-ITEM-SCR-02/SCST"></a> States

######### <!--[SCRST-ITEM-LST]--> <a id="SCREN-ITEM-SCR-02/SCST/SCRST-ITEM-LST"></a> Items

########## <!--[SCRST-ITEM-1]--> <a id="SCREN-ITEM-SCR-02/SCST/SCRST-ITEM-1"></a> Amendment rejected

| TomSpecField | Value |
| --- | --- |
| StateId | amendment-rejected |
| PrimaryActionLabel | screen.order.amend.action.retry |
| MessageResource | screen.order.amend.error |
| PrimaryActionTarget | SCR-02-ACT-1 |

Description: The new quantity failed validation or reservation.

#### <!--[SCFLST]--> <a id="SCFLST"></a> Screen Flow

[Also in XDS SCFLST, held there]{.linked}

##### <!--[SCRTMP]--> <a id="SCRTMP"></a> Screen Route Map

###### <!--[SCRTEN-ROUT-LST]--> <a id="SCRTEN-ROUT-LST"></a> Routes

::: {.records}
| Id | Title | RouteId | RoutePath | ScreenId | RouteParameters |
| --- | --- | --- | --- | --- | --- |
| <a id="SCRTEN-ROUT-1"></a>SCRTEN-ROUT-1 | Order work list route | order-work-list | /orders | [SCREN-ITEM-SCR-01](#SCREN-ITEM-SCR-01) |  |
| <a id="SCRTEN-ROUT-2"></a>SCRTEN-ROUT-2 | Order detail route | order-detail | /orders/:orderId | [SCREN-ITEM-SCR-02](#SCREN-ITEM-SCR-02) | orderId |
:::

### <!--[XDFU]--> <a id="XDFU"></a> Design Follow Up

#### <!--[ACCESS]--> <a id="ACCESS"></a> Accessibility

[Also in XDS ACCESS, held there]{.linked}

| Section | TomSpecField | Value |
| --- | --- | --- |
| <a id="ACCESS-ACCE"></a>ACCESS-ACCE | AccessibilityStatement | true |

## <!--[QACM]--> <a id="QACM"></a> Quality And Acceptance Model

Acceptance is gated on:

1. a fully automated regression suite over the order lifecycle;
2. a two-week parallel run against OrderDesk with < 0.1% reconciliation
   variance;
3. a load test sustaining 3x peak-hour order volume within the p95 latency
   budget.

Business sign-off requires the operations desk to clear a full day's orders on
MOM alone.

### <!--[I25CV]--> <a id="I25CV"></a> Iso25010 Coverage

#### <!--[I25CE-CHAR-LST]--> <a id="I25CE-CHAR-LST"></a> Characteristics

##### <!--[I25CE-CHAR-1]--> <a id="I25CE-CHAR-1"></a> Iso25010 Coverage 1

| TomSpecField | Value |
| --- | --- |
| Characteristic | performanceEfficiency |

AddressedBy: NFR load test at 3x peak-hour order volume

TargetMetric: p95 order-capture latency within budget at 3x peak

##### <!--[I25CE-CHAR-2]--> <a id="I25CE-CHAR-2"></a> Iso25010 Coverage 2

| TomSpecField | Value |
| --- | --- |
| Characteristic | reliability |

AddressedBy: Two-week parallel run against OrderDesk

TargetMetric: < 0.1% reconciliation variance over the parallel run

## <!--[DTRO]--> <a id="DTRO"></a> Delivery Transition And Rollout

Five increments:

1. order capture + event backbone
2. synchronous pricing + warehouse webhook
3. fulfilment orchestration + back office
4. public API + marketplace onboarding
5. legacy decommission

Transition is channel-by-channel (e-commerce first, then wholesale) with a
parallel-run safety net and a documented rollback to OrderDesk until the
parallel-run gate passes.

