# Fiscal requirements: what is missing

**MCRS does not meet the fiscal rules for electronic tills.** It is built for club festivals and similar
events. Do not use it as the only till of a business that the law requires to use a registered till
with a signature unit.

This page lists what a fiscal till needs and what MCRS has and lacks. It is written for two readers:
operators who must decide whether MCRS is allowed in their situation, and developers who want to
build a fiscal module. The work is tracked in the milestone **M11 - Fiscal Support (help wanted)**.

> The tables follow the text of the RKSV and its annex in the version of 10 December 2026 from the
> Austrian legal information system (RIS), read by an AI assistant, not by a lawyer. It is not legal advice.
> Check it with the tax authority, the chamber of commerce or a tax advisor before you rely on it.

## Does it apply to you?

Rules differ by country. This page uses Austria as the example, because the first users are there.
The duty to use an electronic till comes from the Bundesabgabenordnung (BAO, section 131b, checked
in the RIS on 10 December 2026), not from the RKSV. It applies per business (Betrieb) when the yearly turnover
reaches **15,000 euro** and the cash turnover is **more than 7,500 euro** a year. "Cash turnover" also
counts payments by debit or credit card, other electronic payments, cheques and the operator's own
vouchers. The duty starts at the beginning of the fourth month after the end of the VAT return period
in which the limits were first exceeded. If the limits are not exceeded in a later year and will
probably not be exceeded again, it ends with the start of the next calendar year. The RKSV is the
technical regulation that says how such a till must work.

Section 131b itself has no exception for club festivals. It only allows a regulation that eases the
timing of recording for sales outside the business premises, which is not an exemption from the duty.
Exemptions for small club festivals may exist, but we did not check where they are written or how
they are limited. Many clubs and fire brigades may fall under one. Confirm that once, in writing,
with the tax office or a tax advisor, before anything else.

Germany (KassenSichV, TSE) and other countries have their own rules, which we did not check. A module for another country
follows the same shape: sign every receipt, keep the records unchangeable, export them for an audit.

## What a fiscal till needs (Austria, RKSV)

| #   | Requirement (RKSV paragraph)                                                                                                                                                                                                                                                                                                                  | In MCRS today                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | A signature or seal unit with a qualified certificate from a trust service provider in the EU/EEA or Switzerland. The certificate carries the operator's id (§ 9, 12, 13, 15)                                                                                                                                                                 | Missing                                                                                      |
| 2   | Chained receipts. Signed data: till id, running number, date and time, amount per tax rate, AES-256 encrypted turnover counter, certificate serial and a chaining value taken from the previous signature (§ 4, 9, annex 4 and 5)                                                                                                             | Missing                                                                                      |
| 3   | A machine-readable code on every receipt, normally a QR code, plus till id, date, time and amount per tax rate. If QR is impossible, a link as barcode or OCR text, or the data in OCR font (BASE32), is allowed (§ 10, 11, 14, annex 14)                                                                                                     | Missing                                                                                      |
| 4   | A data log (DEP) with every sale, training and cancellation booking and the code content. Unchangeable backup at least every quarter, export at any time (§ 7)                                                                                                                                                                                | Missing. Paid bills exist, but they are not chained or sealed                                |
| 5   | Special receipts: start receipt, month receipt, year receipt (printed, checked, kept), closing receipt, null receipt on request of an inspector (§ 6, 8, 17, 19)                                                                                                                                                                              | Missing. Cancellations exist with a log, but not as receipts                                 |
| 6   | Training and cancellation bookings are signed, marked "Trainingsbuchung" or "Stornobuchung" in the code and on the receipt. Training does not change the turnover counter (§ 8, 10, 11)                                                                                                                                                       | Missing                                                                                      |
| 7   | Registration in FinanzOnline within one week after start: certificate serial, unit type, till ids and the AES key. Check the start receipt right after (§ 6, 16)                                                                                                                                                                              | Out of code scope, but the module needs the ids and the AES key                              |
| 8   | Outage handling. Signature unit down: use another till, or write "Sicherheitseinrichtung ausgefallen" instead of the signature. Till down: use another till, or take manual copies and enter them later. Report outages that are not temporary (§ 17)                                                                                         | Missing                                                                                      |
| 9   | Every till has a unique id and no way around the signature unit. If several operators share a till, each needs their own certificate and data log (§ 5)                                                                                                                                                                                       | Missing: MCRS has no till id and no data log yet                                             |
| 10  | Amount per tax rate on the receipt and in the signed data: normal, reduced 1, reduced 2, zero and special (19 %, 4.9 %) (RKSV § 9, 11, annex 4)                                                                                                                                                                                               | Missing. Items have a price only, receipts have no tax rates                                 |
| 11  | Minimum content of every receipt: clear name of the seller, running number, date, quantity and usual description of the goods or services, amount paid (BAO § 132a Abs. 3). With an electronic till, more data is added (§ 132a Abs. 8, RKSV § 11). The guest gets a receipt, electronic is allowed, a printed one on request (§ 132a Abs. 1) | Not checked. Receipts go through `output`, but we did not compare their content with the law |
| 12  | Keep a copy of every receipt, also allowed as stored data, for seven years from the end of the calendar year of issue (BAO § 132a Abs. 6)                                                                                                                                                                                                     | Not checked. Paid bills are stored, but MCRS has no rule on how long                         |

## What MCRS already offers

- Paid bills are stored with their lines, the waiter and the time (`orders` module).
- Cancellations keep a reason and an audit log (`cancellations` module).
- Receipts go through the `output` capability to a printer or display.
- `orders.bill.paying` is a hook that can refuse a payment, and `orders.bill.paid` carries the paid bill.
  The guard gets only the bill id, the table id and the total, not the lines, so a fiscal module
  would have to read the lines itself or the core has to pass them on. A module can sign inside the
  first and store the result after the second.

## What probably has to change in the core

These are the extension points a fiscal module is likely to need. Each one is small and stays
optional, so the other modules and the removal test are not affected.

- A tax rate on items and choices (catalog), carried into the bill lines.
- A receipt number and a free-form block of extra receipt data (for example the QR code text and the
  signature) on a paid bill.
- A way for the receipt layout to show that extra block (slot or field in the `output` capability).

## Technical details

The formats and algorithms of the RKSV annex (JWS with ES256, SHA-256 chaining, AES-256-CTR turnover
counter, QR and OCR code) are not repeated here. Read the annex in the RIS:
<https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20009390>

## How to contribute

Take one issue from the milestone, say so in the issue, and build it as a module of its own. A fiscal
module lives next to MCRS, not in a second main branch: two long-lived branches drift apart. Without
a signing certificate and a registration you cannot test the real thing, so a first version can run
against a fake signature unit. A test certificate from a trust service provider may exist; we did
not check. Mark everything that has not
been checked by a person who knows the law as **not verified**.
