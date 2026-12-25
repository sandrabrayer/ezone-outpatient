# A credit taken off a renewal is counted once — December 25, 2026

Found while adding outpatient money to EZONE FINANCE's cash flow; checked in the code.

## Before

A renewal of ₪3,000 with a ₪500 credit is stored as `amountDue` 3,000, `amountPaid` 2,500, and the credit is closed on that
payment (`appliedPaymentId`). «הכנסות חודשיות» showed the ₪500 gap as «חויב ולא שולם» **and** the ₪500 as a credit. The net
was right, but the money looked unpaid, and once the due date passed EZONE FINANCE took it off a second time as late: ₪2,000
income instead of ₪2,500.

A hospitalization credit («מומש בטיפולי חוץ») was also taken off here, although the Dashboard had already taken it off the
house's income.

## Now (`public/monthly-revenue.js`)

- A credit taken off a renewal settles that renewal's gap: not unpaid, not late, and not a credit a second time.
- A **discount** or **sessions that did not take place**: income is what was paid (₪2,500).
- A **hospitalization credit**: the patient's own money, received earlier by the Dashboard. The renewal counts in full
  (₪3,000), and the credit, used or waiting, is never a credit of this app.
- A real shortfall beside the credit is still a debt. What a credit did not settle stays a credit.

The finance feed uses the same module, so EZONE FINANCE is corrected on its next read. No sheet, `Code.gs`, route or variable
change. SW v63.

## Tests

New `test/renewal-credit-once.test.js` (6).
