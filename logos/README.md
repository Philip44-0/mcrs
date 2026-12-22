# Logos of MCRS

Vector files: sharp at every size, no font needed.

| File              | Shape | Name "MCRS"     | For                                    |
| ----------------- | ----- | --------------- | -------------------------------------- |
| `logo-square.svg` | 1:1   | below the mark  | any square place; the installed app    |
| `logo-mark.svg`   | 1:1   | none            | square places without the name         |
| `logo.svg`        | wide  | beside the mark | wide places; white name on dark pages  |
| `favicon.svg`     | 1:1   | none            | the browser tab (same drawing as mark) |

The app serves its own copies from `apps/client/public`. They have to stay the same files:
`npm run test:tools` checks it, so change both.
