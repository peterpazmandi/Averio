# ADR-078 Manual Premium beta

Accepted. Extends ADR-067 and ADR-071.

Maintain separate records for a household trial request, an operator decision and a private member price response. The PostgreSQL migration owns the request history, constraints and approval function. EF Core uses parameterized SQL for that operator-managed table and maps member preferences normally. Operators approve a specific pending request under the same household lock as application writes. Approval is manual, lasts 720 hours and has no payment effects.

The API and Worker combine active environment-scoped grants with existing entitlements. Grant history establishes 336 hours of continuous membership overlap independently of browser events. Aggregate reporting uses household flags for report use and question exposure. The response is private, optional and cleared on departure. No financial details or additional contact information are collected.
