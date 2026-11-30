# escpos-printer

A receipt and ticket printer (spec 13.5): the reference driver for ESC/POS network printers. It is an
output target of the `output` module (id `printer`, order tickets and receipts), so the routing rules
decide what it prints.

## Setting it up

1. Connect the printer to the network and note its address. Most ESC/POS printers take print jobs on
   the raw port 9100.
2. On the settings page, section **Receipt printer** (admins): enter the address (IP or host name),
   the port, the paper width (58 or 80 mm) and the language of the printout (English or German).
   **Test print** saves and prints a short page with a ruler across the paper width.
3. On `/admin/output`, add rules if the printer should not get everything, for example
   `Order ticket: Drinks to printer` and `Receipt: all to printer`. Without any rule it prints every
   order ticket and every receipt.

## What it prints

- **Order ticket:** the table in large type, the time, then every item with its quantity in large
  type and its note below.
- **Receipt:** the table, date and time, every item with quantity and price, and the total of the
  bill. The same item from several orders is one line. Amounts use a comma in German.
- Code page WPC1252 (umlauts, ß, €); other characters print as `?`. A partial cut follows each job.

## When printing fails

A job fails when no address is set, the printer is not reachable, or it does not take the job within
5 seconds. The job is rejected with the reason (for example
`printer 192.168.1.50:9100 is not reachable (ECONNREFUSED)`); `output` logs it and lists it under
the deliveries on `/admin/output`. Orders and payments go on as usual; nothing is printed again later.

## Server

| Request                         | Answer                                                           |
| ------------------------------- | ---------------------------------------------------------------- |
| `POST /api/escpos-printer/test` | 204, 409 `escpos-printer.noAddress`, 502 `escpos-printer.failed` |

Admins only. Settings are the global settings of `escpos-printer` (`host`, `port`, `paperWidth`,
`language`), checked against the configSchema in `module.json`; they can also be preset in the
module's config block in `mcrs.config.json`.

## Limits

One module is one target, so it drives one printer. A second printer (for example kitchen and bar)
needs a second driver module.
