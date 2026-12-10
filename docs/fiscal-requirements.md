# Fiscal requirements: what is missing

**MCRS is not a certified fiscal cash register.** It is built for club festivals and similar events.
Do not use it as the only till of a business that the law requires to run a certified one.

This page lists what a fiscal till needs and what MCRS has and lacks. It is written for two readers:
operators who must decide whether MCRS is allowed in their situation, and developers who want to
build a fiscal module. The work is tracked in the milestone **M11 - Fiscal Support (help wanted)**.

> The facts below are written from general knowledge, not from legal advice, and may be out of date.
> Check them with the tax authority, the chamber of commerce or a tax advisor before you rely on them.

## Does it apply to you?

Rules differ by country. This page uses Austria as the example, because the first users are there.
Austria requires a signed electronic till (Registrierkassensicherheitsverordnung, RKSV) when the yearly
turnover is at least 15,000 euro and the cash turnover at least 7,500 euro. There are exceptions, for
example small club festivals and sales outdoors without a fixed place. Many clubs and fire brigades
fall under an exception. Confirm that once, in writing, before anything else.

Germany (KassenSichV, TSE) and other countries have their own rules. A module for another country
follows the same shape: sign every receipt, keep the records unchangeable, export them for an audit.

## What a fiscal till needs (Austria, RKSV)

| #   | Requirement                                                                                                          | In MCRS today                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1   | A signature unit: every receipt is signed with a certificate from a trust service provider (card or cloud signature) | Missing                                                        |
| 2   | Chained receipts: each carries the signature of the one before, a running number and an encrypted turnover counter   | Missing                                                        |
| 3   | A QR code on every receipt that customers can check with the official app                                            | Missing                                                        |
| 4   | A data log (DEP) that cannot be changed, an export for the audit and a quarterly backup                              | Missing. Paid bills exist, but they are not chained or sealed  |
| 5   | Special receipts: start, month, year, null, training and cancellation receipts                                       | Missing. Cancellations exist with a log, but not as receipts   |
| 6   | Registering the till and the signature unit in the tax portal (FinanzOnline)                                         | Out of scope for code, but the module needs the registered ids |
| 7   | Tax rates per item and a receipt with all content the law requires                                                   | Missing. Items have a price only, receipts have no tax rates   |

## What MCRS already offers

- Paid bills are stored with their lines, the waiter and the time (`orders` module).
- Cancellations keep a reason and an audit log (`cancellations` module).
- Receipts go through the `output` capability to a printer or display.
- `orders.bill.paying` is a hook that can refuse a payment, and `orders.bill.paid` carries the paid bill.
  A fiscal module can sign inside the first and store the result after the second.

## What probably has to change in the core

These are the extension points a fiscal module is likely to need. Each one is small and stays
optional, so the other modules and the removal test are not affected.

- A tax rate on items and choices (catalog), carried into the bill lines.
- A receipt number and a free-form block of extra receipt data (for example the QR code text and the
  signature) on a paid bill.
- A way for the receipt layout to show that extra block (slot or field in the `output` capability).

## How to contribute

Take one issue from the milestone, say so in the issue, and build it as a module of its own. A fiscal
module lives next to MCRS, not in a second main branch: two long-lived branches drift apart. Without
a signing certificate and a registration you cannot test the real thing, so a first version can run
against the tax authority's test environment or a fake signature unit. Mark everything that has not
been checked by a person who knows the law as **not verified**.
