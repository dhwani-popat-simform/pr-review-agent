# Module: billing

<!-- kb: category=architecture; scope=module:billing; sources=src/billing/index.js:1,src/billing/invoice.js:10; commit=abc1234; verified=2026-01-15T10:00:00Z; confidence=high; status=confirmed -->
### Invoices are created inside a single DB transaction
Invoice and line items are written together by `createInvoice`; callers must not write line items separately.

<!-- kb: category=convention; scope=module:billing; sources=src/billing/money.js:3; commit=abc1234; verified=2026-01-15T10:00:00Z; confidence=low; status=inferred -->
### Money values are probably integer cents
Inferred from `money.js`; not confirmed by tests.
