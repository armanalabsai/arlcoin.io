# Verify a figure

`invoices.csv` is a small sample for the figures check of
[one-click verification](../../docs/verification-service.md#figures-not-only-code): five invoices,
one of them without an amount.

| Claim                      | Outcome  |
| -------------------------- | -------- |
| `sum` of `amount` is 5000.00 | approved |
| `count` of `amount` is 4     | approved |
| `mean` of `amount` is 1250   | approved |
| `sum` of `amount` is 5100.00 | rejected |

SHA-256 of the file: `29e43125423842995f8373d5b5aa2b55b92bd360ecfb0df107886ae65077cf2d`.
