# escpos-printer

Receipt and ticket printers (spec 13.5b): the reference driver for ESC/POS network printers, for as
many printers as you like (for example one in the kitchen and one at the bar). Every printer is an
output target of the `output` module, named by its name (order tickets and receipts), so the
routing rules decide what each one prints.

## Setting it up

1. Connect the printer to the network and note its address. Most ESC/POS printers take print jobs on
   the raw port 9100.
2. On the settings page, section **Receipt printers** (admins): give the printer a name (for example
   `bar`; letters, digits and `-`), then enter the address (IP or host name), the port, the paper
   width (58 or 80 mm) and the language of the printout (English or German). **Add a printer** adds
   another one, **Remove** takes one away; **Save** keeps the list. **Test print** saves and prints a
   short page with a ruler across the paper width on that printer.
3. On `/admin/output`, add rules if a printer should not get everything, for example
   `Order ticket: Drinks to bar`, `Order ticket: Food to kitchen` and `Receipt: all to bar`. Without
   any rule every printer prints every order ticket and every receipt.

Renaming a printer changes its target name: change its rules on `/admin/output` too.

## What it prints

- **Order ticket:** the table in large type, the time, then every item with its quantity in large
  type and its note below.
- **Receipt:** the table, date and time, every item with quantity and price, and the total of the
  bill. The same item from several orders is one line. Amounts use a comma in German.
- Code page WPC1252 (umlauts, ß, €); other characters print as `?`. A partial cut follows each job.

It also prints the closing report of the till (58 or 80 mm).

## When printing fails

A job fails when no address is set, the printer is not reachable, or it does not take the job within
5 seconds. The job is rejected with the reason (for example
`printer 192.168.1.50:9100 is not reachable (ECONNREFUSED)`); `output` logs it and lists it under
the deliveries on `/admin/output`. Orders and payments go on as usual; nothing is printed again later.

## Server

| Request                               | Answer                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `POST /api/escpos-printer/test/:name` | 204, 404 `escpos-printer.unknown`, 409 `escpos-printer.noAddress`, 502 `escpos-printer.failed` |

Admins only. The printers are the global setting `printers` of `escpos-printer` (a list of
`{ name, host, port, paperWidth, language }`, up to 20), checked against the configSchema in
`module.json`; they can also be preset in the module's config block in `mcrs.config.json`:

```json
{
  "printers": [
    { "name": "bar", "host": "192.168.1.50" },
    { "name": "kitchen", "host": "192.168.1.51" }
  ]
}
```

The settings of earlier versions (one printer: `host`, `port`, `paperWidth`, `language`) still work
as long as there is no `printers` list: they are one printer named `printer`, which is the target
name its rules already use. The settings page shows it that way and saves it as a list.

The module provides `output.targets@1` (the list of printers, read anew for every job), so a printer
added on the settings page prints at once, without a restart.
