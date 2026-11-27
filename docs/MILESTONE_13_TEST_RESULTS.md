TAP version 13
# Subtest: valid organization profile normalized
ok 1 - valid organization profile normalized
  ---
  duration_ms: 1.022008
  type: 'test'
  ...
# Subtest: required name, type and phone are enforced
ok 2 - required name, type and phone are enforced
  ---
  duration_ms: 0.160171
  type: 'test'
  ...
# Subtest: duplicate commercial registration and phone rejected
ok 3 - duplicate commercial registration and phone rejected
  ---
  duration_ms: 0.835298
  type: 'test'
  ...
# Subtest: optional email format validated
ok 4 - optional email format validated
  ---
  duration_ms: 0.136406
  type: 'test'
  ...
# Subtest: customer active/inactive summary counts
ok 5 - customer active/inactive summary counts
  ---
  duration_ms: 0.690089
  type: 'test'
  ...
# Subtest: offer validates and normalizes fields
ok 6 - offer validates and normalizes fields
  ---
  duration_ms: 1.572577
  type: 'test'
  ...
# Subtest: reject invalid offer fields
ok 7 - reject invalid offer fields
  ---
  duration_ms: 0.208884
  type: 'test'
  ...
# Subtest: duplicate offer name and SKU is rejected
ok 8 - duplicate offer name and SKU is rejected
  ---
  duration_ms: 0.154723
  type: 'test'
  ...
# Subtest: percent offer applies after minimum quantity
ok 9 - percent offer applies after minimum quantity
  ---
  duration_ms: 0.403858
  type: 'test'
  ...
# Subtest: offer does not apply below threshold
ok 10 - offer does not apply below threshold
  ---
  duration_ms: 0.135244
  type: 'test'
  ...
# Subtest: fixed discount is applied per unit
ok 11 - fixed discount is applied per unit
  ---
  duration_ms: 0.132108
  type: 'test'
  ...
# Subtest: buy quantity get quantity calculates free units
ok 12 - buy quantity get quantity calculates free units
  ---
  duration_ms: 0.178749
  type: 'test'
  ...
# Subtest: customer and tier restrictions respected
ok 13 - customer and tier restrictions respected
  ---
  duration_ms: 0.126801
  type: 'test'
  ...
# Subtest: start and end dates respected
ok 14 - start and end dates respected
  ---
  duration_ms: 0.493323
  type: 'test'
  ...
# Subtest: no stacking and best savings selected
ok 15 - no stacking and best savings selected
  ---
  duration_ms: 0.450719
  type: 'test'
  ...
# Subtest: invalid quantity and price fail safely
ok 16 - invalid quantity and price fail safely
  ---
  duration_ms: 0.151358
  type: 'test'
  ...
# Subtest: end date remains eligible throughout that calendar day
ok 17 - end date remains eligible throughout that calendar day
  ---
  duration_ms: 0.167292
  type: 'test'
  ...
# Subtest: fixed discount requires unit price greater than discount
ok 18 - fixed discount requires unit price greater than discount
  ---
  duration_ms: 0.097727
  type: 'test'
  ...
# Subtest: buyer cannot mutate inventory or financial records
ok 19 - buyer cannot mutate inventory or financial records
  ---
  duration_ms: 0.605601
  type: 'test'
  ...
# Subtest: warehouse can receive, issue and transfer stock but not manage finance
ok 20 - warehouse can receive, issue and transfer stock but not manage finance
  ---
  duration_ms: 0.112299
  type: 'test'
  ...
# Subtest: accountant can invoice and collect but cannot issue stock
ok 21 - accountant can invoice and collect but cannot issue stock
  ---
  duration_ms: 0.181242
  type: 'test'
  ...
# Subtest: only admin can manage users and audit log
ok 22 - only admin can manage users and audit log
  ---
  duration_ms: 0.151769
  type: 'test'
  ...
# Subtest: unknown role/action denied by default
ok 23 - unknown role/action denied by default
  ---
  duration_ms: 0.250537
  type: 'test'
  ...
# Subtest: valid pricing rule normalizes values
ok 24 - valid pricing rule normalizes values
  ---
  duration_ms: 1.837646
  type: 'test'
  ...
# Subtest: invalid pricing values are rejected
ok 25 - invalid pricing values are rejected
  ---
  duration_ms: 1.631586
  type: 'test'
  ...
# Subtest: duplicate same SKU/tier/min quantity rule rejected
ok 26 - duplicate same SKU/tier/min quantity rule rejected
  ---
  duration_ms: 0.26543
  type: 'test'
  ...
# Subtest: base price used when no matching tier rule
ok 27 - base price used when no matching tier rule
  ---
  duration_ms: 0.413813
  type: 'test'
  ...
# Subtest: bulk price and discount applied at threshold
ok 28 - bulk price and discount applied at threshold
  ---
  duration_ms: 0.255956
  type: 'test'
  ...
# Subtest: quantity threshold selects most specific eligible rule
ok 29 - quantity threshold selects most specific eligible rule
  ---
  duration_ms: 0.284759
  type: 'test'
  ...
# Subtest: customer-specific rule applies only for matching customer
ok 30 - customer-specific rule applies only for matching customer
  ---
  duration_ms: 0.275796
  type: 'test'
  ...
# Subtest: customer-specific rule takes precedence over general rule at same threshold
ok 31 - customer-specific rule takes precedence over general rule at same threshold
  ---
  duration_ms: 0.250006
  type: 'test'
  ...
# Subtest: invalid quantity and product price fail safely
ok 32 - invalid quantity and product price fail safely
  ---
  duration_ms: 0.526833
  type: 'test'
  ...
# Subtest: valid product normalized and numeric fields converted
ok 33 - valid product normalized and numeric fields converted
  ---
  duration_ms: 0.74416
  type: 'test'
  ...
# Subtest: required fields and invalid category rejected
ok 34 - required fields and invalid category rejected
  ---
  duration_ms: 0.154893
  type: 'test'
  ...
# Subtest: duplicate SKU and barcode rejected
ok 35 - duplicate SKU and barcode rejected
  ---
  duration_ms: 0.1528
  type: 'test'
  ...
# Subtest: search matches product name, SKU and category
ok 36 - search matches product name, SKU and category
  ---
  duration_ms: 0.262905
  type: 'test'
  ...
# Subtest: negative price and stock rejected
ok 37 - negative price and stock rejected
  ---
  duration_ms: 0.115253
  type: 'test'
  ...
1..37
# tests 37
# suites 0
# pass 37
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 306.880304
