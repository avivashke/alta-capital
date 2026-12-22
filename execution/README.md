# execution/
Order engine (`order_engine.js`): intent -> submitted -> acknowledged -> partial -> filled / rejected,
idempotent client order ids, broker reconciliation and kill-switch close orders.
`logOrder()` writes order lifecycle rows to `order_log` in `data/alta.db`.
